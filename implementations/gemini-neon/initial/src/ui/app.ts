import { AgentOrchestrator } from '../agents/llm-client.ts';
import type { ValidatedCommanderResult, ValidatedEngineerResult } from '../agents/types.ts';
import { VoiceController } from '../agents/voice.ts';
import { getFlatPrototypeConfig, getLevelConfig, loadCampaignProgress, saveCampaignVictory } from '../engine/campaign.ts';
import {
  ARMOR_CATALOG,
  BUILDING_CATALOG,
  CHASSIS_CATALOG,
  DRIVE_CATALOG,
  MODULE_CATALOG,
  WEAPON_CATALOG,
} from '../engine/catalog.ts';
import { GameSimulation, MAX_WORKERS, WORKER_COST_METAL } from '../engine/simulation.ts';
import { t } from '../i18n/translations.ts';
import { MinimapRenderer } from '../render/minimap.ts';
import { renderAgentPortrait, renderRobotPreview } from '../render/preview.ts';
import { BattlefieldRenderer } from '../render/renderer.ts';
import type {
  ArmorId,
  BuildingType,
  ChassisId,
  ComputedBlueprintStats,
  DriveId,
  GameMode,
  Language,
  ModuleId,
  RobotBlueprint,
  WeaponId,
} from '../types/game.ts';

type AgentTab = 'engineer' | 'commander' | 'coins';

export class IronDirectiveApp {
  private root: HTMLElement;
  private lang: Language = 'ru';
  private sim: GameSimulation;
  private orchestrator: AgentOrchestrator;
  private voice: VoiceController;
  private renderer!: BattlefieldRenderer;
  private minimap!: MinimapRenderer;

  private showMenu = true;
  private menuMode: GameMode = 'campaign';
  private selectedCampaignLevel = 1;
  private campaignProgress = loadCampaignProgress();

  private activeTab: AgentTab = 'engineer';
  private lastEngineerResult: ValidatedEngineerResult | null = null;
  private lastCommanderResult: ValidatedCommanderResult | null = null;
  private agentMessage = '';
  private showPromptInspector = false;
  private victoryRecorded = false;

  private animFrameId = 0;
  private lastFrameMs = 0;
  private uiRefreshAccum = 0;

  // Camera drag state
  private isPanning = false;
  private panStartX = 0;
  private panStartY = 0;
  private minimapDragging = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.orchestrator = new AgentOrchestrator(this.lang, 500, 120);
    this.voice = new VoiceController();
    this.voice.probeBackend().then(() => {
      if (this.showMenu) this.refreshMenuOverlay();
      else this.renderAgentTabContent();
    }).catch(() => {});

    // Start with a live background skirmish behind the menu so it looks alive immediately
    this.sim = this.createSimulation('campaign', 1);
    this.sim.paused = true;

    this.mountDOM();
    this.bindCanvasEvents();
    this.refreshMenuOverlay();
    this.refreshHudDynamic(true);

    // Expose safe debug/testing hooks on window for automated Playwright verification
    (window as unknown as Record<string, unknown>).__IRON_DIRECTIVE__ = {
      getState: () => ({
        time: this.sim.time,
        winner: this.sim.winner,
        mode: this.sim.config.mode,
        level: this.sim.config.levelConfig.level,
        economy: this.sim.factions.player.economy,
        activeBlueprint: this.sim.factions.player.production.activeBlueprint,
        pendingBlueprint: this.sim.factions.player.production.pendingBlueprint,
        tactics: this.sim.factions.player.tactics,
        robots: this.sim.robots.length,
        playerRobots: this.sim.robots.filter((r) => r.faction === 'player').length,
        enemyRobots: this.sim.robots.filter((r) => r.faction === 'enemy').length,
        workers: this.sim.workers.filter((w) => w.faction === 'player').length,
        buildings: this.sim.buildings.map((b) => ({
          id: b.id,
          faction: b.faction,
          type: b.type,
          constructed: b.constructed,
          progress: b.buildProgress,
        })),
        ledger: this.orchestrator.ledger,
        asrBackend: this.voice.asrBackendAvailable,
      }),
      startMode: (mode: GameMode, level = 1) => this.startGame(mode, level),
      sendCommand: (role: 'engineer' | 'commander', text: string) =>
        this.submitAgentCommand(text, role),
      applyProposal: () => this.applyPendingProposal(),
      stepSeconds: (sec: number) => {
        const wasPaused = this.sim.paused;
        this.sim.paused = false;
        const steps = Math.ceil(sec / 0.05);
        for (let i = 0; i < steps; i++) this.sim.step(0.05);
        this.sim.paused = wasPaused;
        this.refreshHudDynamic(true);
      },
    };

    this.lastFrameMs = performance.now();
    this.loop(this.lastFrameMs);
  }

  private createSimulation(mode: GameMode, level: number): GameSimulation {
    const levelConfig =
      mode === 'skirmish_flat' || mode === 'test_stand'
        ? getFlatPrototypeConfig(4242)
        : getLevelConfig(level);
    return new GameSimulation({
      mode,
      levelConfig,
      seed: levelConfig.seed,
      playerUseRuleAi: mode === 'ai_vs_ai',
      enemyUseRuleAi: mode !== 'test_stand',
      handicapDisabled: mode === 'ai_vs_ai',
    });
  }

  private startGame(mode: GameMode, level = this.selectedCampaignLevel): void {
    this.showMenu = false;
    this.victoryRecorded = false;
    this.lastEngineerResult = null;
    this.lastCommanderResult = null;
    this.agentMessage = '';
    this.orchestrator.resetMatchSpend(120);
    this.sim = this.createSimulation(mode, level);
    this.sim.paused = false;
    this.renderer.placingBuildingType = null;
    this.renderer.resize();
    this.renderer.camera.fitWholeBattlefield();
    this.hideOverlays();
    this.refreshHudStatic();
    this.refreshHudDynamic(true);
  }

  private mountDOM(): void {
    this.root.innerHTML = `
      <div class="game-shell">
        <canvas id="battlefield-canvas"></canvas>

        <!-- TOP-LEFT RESOURCE BAR -->
        <div class="hud-panel top-left-bar" id="top-left-bar"></div>

        <!-- TOP-RIGHT CONTROLS -->
        <div class="hud-panel top-right-bar" id="top-right-bar"></div>

        <!-- BOTTOM-LEFT MINIMAP -->
        <div class="hud-panel minimap-wrap">
          <canvas id="minimap-canvas" width="210" height="126"></canvas>
          <div class="minimap-footer">
            <span id="minimap-level-label"></span>
            <span id="minimap-time-label">00:00</span>
          </div>
        </div>

        <!-- BOTTOM-CENTER PRODUCTION & CONSTRUCTION DOCK -->
        <div class="hud-panel production-dock" id="production-dock"></div>

        <!-- BOTTOM-RIGHT CONSTRUCTOR & GENAI AGENT PANEL -->
        <div class="agent-panel">
          <div class="hud-panel preview-card">
            <div class="preview-top">
              <canvas id="robot-preview-canvas" width="220" height="136"></canvas>
              <div class="stat-bars-col" id="stat-bars-col"></div>
            </div>
            <div class="constraint-strip" id="constraint-strip"></div>
            <div id="proposal-slot"></div>
          </div>

          <div class="hud-panel command-card">
            <div class="agent-tabs" id="agent-tabs"></div>
            <div id="agent-tab-content"></div>
          </div>
        </div>

        <!-- OVERLAY SLOT (START MENU / VICTORY / DEFEAT) -->
        <div id="overlay-slot"></div>
      </div>
    `;

    const bfCanvas = this.root.querySelector('#battlefield-canvas') as HTMLCanvasElement;
    const mmCanvas = this.root.querySelector('#minimap-canvas') as HTMLCanvasElement;
    this.renderer = new BattlefieldRenderer(bfCanvas);
    this.minimap = new MinimapRenderer(mmCanvas);
    this.renderer.resize();
    this.renderer.camera.fitWholeBattlefield();

    window.addEventListener('resize', () => {
      this.renderer.resize();
    });

    this.refreshHudStatic();
  }

  private bindCanvasEvents(): void {
    const bf = this.root.querySelector('#battlefield-canvas') as HTMLCanvasElement;
    const mm = this.root.querySelector('#minimap-canvas') as HTMLCanvasElement;

    bf.addEventListener('mousedown', (e) => {
      if (e.button === 0 && this.renderer.placingBuildingType) {
        const rect = bf.getBoundingClientRect();
        const pad = this.renderer.findPadAtScreen(this.sim, e.clientX - rect.left, e.clientY - rect.top);
        if (pad) {
          const res = this.sim.orderBuilding('player', this.renderer.placingBuildingType, pad.id);
          if (!res.ok) {
            this.agentMessage = `⚠ ${res.reason}`;
          }
          this.renderer.placingBuildingType = null;
          bf.classList.remove('placing');
          this.refreshHudDynamic(true);
          return;
        }
      }
      if (e.button === 2 && this.renderer.placingBuildingType) {
        this.renderer.placingBuildingType = null;
        bf.classList.remove('placing');
        this.refreshHudDynamic(true);
        return;
      }
      this.isPanning = true;
      this.panStartX = e.clientX;
      this.panStartY = e.clientY;
      bf.classList.add('panning');
    });

    window.addEventListener('mousemove', (e) => {
      if (this.isPanning) {
        const dx = e.clientX - this.panStartX;
        const dy = e.clientY - this.panStartY;
        this.panStartX = e.clientX;
        this.panStartY = e.clientY;
        this.renderer.camera.panByScreenDelta(dx, dy);
      } else if (this.renderer.placingBuildingType) {
        const rect = bf.getBoundingClientRect();
        const pad = this.renderer.findPadAtScreen(this.sim, e.clientX - rect.left, e.clientY - rect.top);
        this.renderer.hoveredPadId = pad ? pad.id : null;
      }
    });

    window.addEventListener('mouseup', () => {
      this.isPanning = false;
      this.minimapDragging = false;
      bf.classList.remove('panning');
    });

    bf.addEventListener('contextmenu', (e) => e.preventDefault());

    bf.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = bf.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.renderer.camera.zoomAt(factor, e.clientX - rect.left, e.clientY - rect.top);
      },
      { passive: false },
    );

    const panFromMinimap = (e: MouseEvent) => {
      const rect = mm.getBoundingClientRect();
      const world = this.minimap.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      this.renderer.camera.centerOn(world.x, world.y);
    };

    mm.addEventListener('mousedown', (e) => {
      this.minimapDragging = true;
      panFromMinimap(e);
    });
    mm.addEventListener('mousemove', (e) => {
      if (this.minimapDragging) panFromMinimap(e);
    });
  }

  private setLanguage(lang: Language): void {
    this.lang = lang;
    this.orchestrator.setLanguage(lang);
    this.refreshHudStatic();
    this.refreshHudDynamic(true);
    if (this.showMenu) this.refreshMenuOverlay();
    if (this.sim.winner) this.showEndgameOverlay();
  }

  private refreshHudStatic(): void {
    this.renderTopRightBar();
    this.renderAgentTabs();
    this.renderAgentTabContent();
  }

  private renderTopRightBar(): void {
    const el = this.root.querySelector('#top-right-bar')!;
    const ledger = this.orchestrator.ledger;
    el.innerHTML = `
      <button class="hud-btn ${this.lang === 'ru' ? 'active' : ''}" data-lang="ru">RU</button>
      <button class="hud-btn ${this.lang === 'en' ? 'active' : ''}" data-lang="en">EN</button>
      <button class="hud-btn ${this.lang === 'it' ? 'active' : ''}" data-lang="it">IT</button>
      <button class="hud-btn" id="btn-speed">${this.sim.speedMultiplier}×</button>
      <button class="hud-btn ${this.sim.paused ? 'active' : ''}" id="btn-pause">${this.sim.paused ? t(this.lang, 'resume') : t(this.lang, 'pause')}</button>
      <button class="hud-btn ${this.voice.ttsEnabled ? 'active' : ''}" id="btn-tts" title="TTS">🔊</button>
      <div class="coin-badge" id="btn-coins-badge" title="${t(this.lang, 'aiCoinsTab')}">
        🪙 <span id="top-coin-val">${ledger.balance.toFixed(1)}</span>
      </div>
      <button class="hud-btn" id="btn-menu">${t(this.lang, 'backToMenu')}</button>
    `;

    el.querySelectorAll('[data-lang]').forEach((btn) => {
      btn.addEventListener('click', () => this.setLanguage(btn.getAttribute('data-lang') as Language));
    });
    el.querySelector('#btn-speed')?.addEventListener('click', () => {
      this.sim.speedMultiplier = this.sim.speedMultiplier === 1 ? 2 : this.sim.speedMultiplier === 2 ? 3 : 1;
      this.renderTopRightBar();
    });
    el.querySelector('#btn-pause')?.addEventListener('click', () => {
      this.sim.paused = !this.sim.paused;
      this.renderTopRightBar();
    });
    el.querySelector('#btn-tts')?.addEventListener('click', () => {
      this.voice.ttsEnabled = !this.voice.ttsEnabled;
      this.renderTopRightBar();
    });
    el.querySelector('#btn-coins-badge')?.addEventListener('click', () => {
      this.activeTab = 'coins';
      this.renderAgentTabs();
      this.renderAgentTabContent();
    });
    el.querySelector('#btn-menu')?.addEventListener('click', () => {
      this.sim.paused = true;
      this.showMenu = true;
      this.refreshMenuOverlay();
    });
  }

  private renderAgentTabs(): void {
    const el = this.root.querySelector('#agent-tabs')!;
    el.innerHTML = `
      <button class="agent-tab ${this.activeTab === 'engineer' ? 'active' : ''}" data-tab="engineer">🔧 ${t(this.lang, 'engineerTab')}</button>
      <button class="agent-tab ${this.activeTab === 'commander' ? 'active' : ''}" data-tab="commander">⚔ ${t(this.lang, 'commanderTab')}</button>
      <button class="agent-tab ${this.activeTab === 'coins' ? 'active' : ''}" data-tab="coins">🪙 ${t(this.lang, 'aiCoinsTab')}</button>
    `;
    el.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = btn.getAttribute('data-tab') as AgentTab;
        this.renderAgentTabs();
        this.renderAgentTabContent();
      });
    });
  }

  private renderAgentTabContent(): void {
    const container = this.root.querySelector('#agent-tab-content')!;

    if (this.activeTab === 'coins') {
      const l = this.orchestrator.ledger;
      const lastPrompt =
        this.lastEngineerResult?.promptText || this.lastCommanderResult?.promptText || '';
      const lastTokens =
        this.lastEngineerResult?.promptTokens || this.lastCommanderResult?.promptTokens || 0;
      const lastJson =
        this.lastEngineerResult?.rawJson || this.lastCommanderResult?.rawJson || '';

      const row = (label: string, key: 'commander' | 'engineer' | 'asr' | 'tts') => {
        const s = l.services[key];
        const avgMs = s.calls > 0 ? Math.round(s.totalLatencyMs / s.calls) : 0;
        const metric =
          key === 'asr' || key === 'tts'
            ? `${s.audioSeconds.toFixed(1)}s`
            : `${s.tokensIn}/${s.tokensOut}`;
        return `<tr>
          <td>${label}</td>
          <td>${s.calls}${s.cachedHits ? ` (${s.cachedHits}c)` : ''}</td>
          <td>${metric}</td>
          <td>${avgMs}ms</td>
          <td>${s.coinsSpent.toFixed(2)}</td>
        </tr>`;
      };

      container.innerHTML = `
        <div class="telemetry-box">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span>${t(this.lang, 'aiCoinsBalance')}: <b style="color:var(--amber)">${l.balance.toFixed(1)}</b></span>
            <span>${t(this.lang, 'aiMatchSpent')}: <b>${l.matchSpent.toFixed(2)} / ${l.matchLimit}</b></span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="color:var(--text-muted)">${t(this.lang, 'aiMatchLimit')}:</span>
            <input type="range" id="coin-limit-slider" min="10" max="250" step="10" value="${l.matchLimit}" style="flex:1" />
          </div>
          ${
            l.fallbackActive
              ? `<div class="banner-warn">${t(this.lang, 'aiFallbackWarning')}</div>`
              : l.matchSpent > l.matchLimit * 0.85
                ? `<div class="banner-warn">${t(this.lang, 'aiLowWarning')}</div>`
                : ''
          }
          <table class="telemetry-table">
            <thead>
              <tr><th>Service</th><th>Calls</th><th>Tok/Sec</th><th>Lat</th><th>🪙</th></tr>
            </thead>
            <tbody>
              ${row(t(this.lang, 'serviceEngineer'), 'engineer')}
              ${row(t(this.lang, 'serviceCommander'), 'commander')}
              ${row(t(this.lang, 'serviceAsr'), 'asr')}
              ${row(t(this.lang, 'serviceTts'), 'tts')}
            </tbody>
          </table>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <span style="color:var(--text-muted);font-size:10px;">${t(this.lang, 'llmModeFixture')}</span>
            <button class="hud-btn" id="btn-toggle-prompt">${t(this.lang, 'inspectPrompt', { tokens: lastTokens })}</button>
          </div>
          ${
            this.showPromptInspector
              ? `<div class="prompt-pre">${escapeHtml(lastPrompt || '(Send an agent command to inspect compact <4096-tok context)')}\n\n--- JSON ---\n${escapeHtml(lastJson)}</div>`
              : ''
          }
        </div>
      `;

      container.querySelector('#coin-limit-slider')?.addEventListener('input', (e) => {
        const val = Number((e.target as HTMLInputElement).value);
        this.orchestrator.setMatchLimit(val);
        this.renderAgentTabContent();
      });
      container.querySelector('#btn-toggle-prompt')?.addEventListener('click', () => {
        this.showPromptInspector = !this.showPromptInspector;
        this.renderAgentTabContent();
      });
      return;
    }

    const isEngineer = this.activeTab === 'engineer';
    const quickKeys = isEngineer
      ? ['quick.1', 'quick.2', 'quick.3', 'quick.4']
      : ['quick.t1', 'quick.t2', 'quick.t3', 'quick.t4'];

    const bp = this.sim.factions.player.production.activeBlueprint;
    const tacos = this.sim.factions.player.tactics;
    const intel = this.sim.factions.player.intel;

    const reconLine = intel.radarActive
      ? t(this.lang, 'radarExact', {
          count: intel.exactEnemyCount ?? 0,
          model: intel.exactEnemyFactoryModel ?? '-',
        })
      : intel.lastContactTime === null
        ? t(this.lang, 'noContact')
        : `${t(this.lang, 'lastContact', { sec: Math.round(this.sim.time - intel.lastContactTime) })} • ${intel.spottedRobots} (H:${intel.spottedHeavy} M:${intel.spottedMedium} L:${intel.spottedLight})`;

    const replyText =
      this.agentMessage ||
      (isEngineer
        ? this.lastEngineerResult?.summaryText || t(this.lang, 'quick.1')
        : this.lastCommanderResult?.summaryText || `${t(this.lang, 'tacticsTitle')}: ${t(this.lang, `stance.${tacos.stance}`)}`);

    const partSelectorsHtml = isEngineer
      ? `
        <div class="part-slots-row">
          <select class="part-select" id="sel-chassis" title="Chassis">
            ${(Object.keys(CHASSIS_CATALOG) as ChassisId[])
              .map((id) => `<option value="${id}" ${bp.chassis === id ? 'selected' : ''}>${t(this.lang, `chassis.${id}`)}</option>`)
              .join('')}
          </select>
          <select class="part-select" id="sel-armor" title="Armor">
            ${(Object.keys(ARMOR_CATALOG) as ArmorId[])
              .map((id) => `<option value="${id}" ${bp.armor === id ? 'selected' : ''}>${t(this.lang, `armor.${id}`)}</option>`)
              .join('')}
          </select>
          <select class="part-select" id="sel-weapon" title="Weapon">
            ${(Object.keys(WEAPON_CATALOG) as WeaponId[])
              .map((id) => `<option value="${id}" ${bp.weapon === id ? 'selected' : ''}>${t(this.lang, `weapon.${id}`)}</option>`)
              .join('')}
          </select>
          <select class="part-select" id="sel-drive-mod" title="Drive & Module">
            ${(Object.keys(DRIVE_CATALOG) as DriveId[])
              .map((id) => `<option value="d:${id}" ${bp.drive === id ? 'selected' : ''}>⚙ ${t(this.lang, `drive.${id}`)}</option>`)
              .join('')}
            ${(Object.keys(MODULE_CATALOG) as ModuleId[])
              .map((id) => `<option value="m:${id}" ${bp.module === id ? 'selected' : ''}>✦ ${t(this.lang, `module.${id}`)}</option>`)
              .join('')}
          </select>
        </div>
      `
      : `
        <div style="display:flex;flex-direction:column;gap:4px;font-size:11px;">
          <div style="display:flex;justify-content:space-between;color:var(--cyan);">
            <span><b>${t(this.lang, 'tacticsTitle')}:</b> ${t(this.lang, `stance.${tacos.stance}`)}</span>
            <span>Retreat &lt;${Math.round(tacos.retreatHpRatio * 100)}%</span>
          </div>
          <div style="color:var(--text-muted);" id="recon-summary-line">📡 ${reconLine}</div>
        </div>
      `;

    container.innerHTML = `
      <div class="agent-body">
        <canvas id="agent-portrait-canvas" width="96" height="96"></canvas>
        <div class="agent-controls">
          <div class="voice-input-row">
            <button class="mic-btn ${this.voice.isRecording ? 'recording' : ''}" id="btn-mic" title="${this.voice.asrBackendAvailable ? t(this.lang, 'voiceReady') : t(this.lang, 'voiceFallback')}">🎤</button>
            <div class="waveform-bars" id="waveform-bars">
              <div class="waveform-bar" style="height:6px"></div>
              <div class="waveform-bar" style="height:12px"></div>
              <div class="waveform-bar" style="height:8px"></div>
              <div class="waveform-bar" style="height:14px"></div>
              <div class="waveform-bar" style="height:7px"></div>
            </div>
            <input class="cmd-input" id="agent-cmd-input" type="text" placeholder="${t(this.lang, 'micHint')}" />
            <button class="hud-btn primary" id="btn-send-cmd">${t(this.lang, 'sendCmd')}</button>
          </div>
          <div class="agent-reply" id="agent-reply-box">${escapeHtml(replyText)}</div>
        </div>
      </div>
      <div class="quick-chips">
        ${quickKeys
          .map(
            (k) =>
              `<button class="quick-chip" data-quick="${escapeHtml(t(this.lang, k))}">${escapeHtml(t(this.lang, k))}</button>`,
          )
          .join('')}
      </div>
      ${partSelectorsHtml}
    `;

    const inputEl = container.querySelector('#agent-cmd-input') as HTMLInputElement;
    const send = () => {
      const text = inputEl.value.trim();
      if (!text) return;
      inputEl.value = '';
      this.submitAgentCommand(text, isEngineer ? 'engineer' : 'commander');
    };
    container.querySelector('#btn-send-cmd')?.addEventListener('click', send);
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') send();
    });

    container.querySelector('#btn-mic')?.addEventListener('click', () => {
      this.handleMicToggle(isEngineer ? 'engineer' : 'commander');
    });

    container.querySelectorAll('[data-quick]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const cmd = chip.getAttribute('data-quick') || '';
        this.submitAgentCommand(cmd, isEngineer ? 'engineer' : 'commander');
      });
    });

    if (isEngineer) {
      const proposeManual = (patch: Partial<RobotBlueprint>) => {
        const cur = this.sim.factions.player.production.pendingBlueprint ?? this.sim.factions.player.production.activeBlueprint;
        const next: RobotBlueprint = { ...cur, ...patch, id: `bp-man-${this.sim.tickCount + 1}` };
        const stats = this.sim.evaluateBlueprint('player', next);
        if (stats.valid) {
          this.sim.factions.player.production.pendingBlueprint = next;
          this.agentMessage = `${next.name}: ${stats.cost.metal}M / ${stats.cost.components}C (${stats.buildTime}s)`;
        } else {
          this.agentMessage = `⚠ ${stats.errors.join(', ')}`;
        }
        this.refreshHudDynamic(true);
      };

      container.querySelector('#sel-chassis')?.addEventListener('change', (e) => {
        proposeManual({ chassis: (e.target as HTMLSelectElement).value as ChassisId });
      });
      container.querySelector('#sel-armor')?.addEventListener('change', (e) => {
        proposeManual({ armor: (e.target as HTMLSelectElement).value as ArmorId });
      });
      container.querySelector('#sel-weapon')?.addEventListener('change', (e) => {
        proposeManual({ weapon: (e.target as HTMLSelectElement).value as WeaponId });
      });
      container.querySelector('#sel-drive-mod')?.addEventListener('change', (e) => {
        const v = (e.target as HTMLSelectElement).value;
        if (v.startsWith('d:')) proposeManual({ drive: v.slice(2) as DriveId });
        else if (v.startsWith('m:')) proposeManual({ module: v.slice(2) as ModuleId });
      });
    }
  }

  private async handleMicToggle(role: 'engineer' | 'commander'): Promise<void> {
    const micBtn = this.root.querySelector('#btn-mic');
    if (this.voice.isRecording) {
      const res = await this.voice.stopAndTranscribe(this.lang);
      micBtn?.classList.remove('recording');
      if (res && res.text) {
        this.orchestrator.recordAudioService('asr', res.audioSeconds, res.latencyMs, false);
        const inputEl = this.root.querySelector('#agent-cmd-input') as HTMLInputElement | null;
        if (inputEl) inputEl.value = res.text;
        await this.submitAgentCommand(res.text, role);
      } else {
        this.agentMessage = '🎤 Audio captured (no speech detected — try typing or quick command).';
        this.renderAgentTabContent();
      }
      return;
    }

    // Try real microphone recording -> offline Vosk backend first
    if (this.voice.asrBackendAvailable) {
      const started = await this.voice.startRecording();
      if (started) {
        micBtn?.classList.add('recording');
        this.agentMessage = `🎤 ${t(this.lang, 'micListen')}`;
        const replyBox = this.root.querySelector('#agent-reply-box');
        if (replyBox) replyBox.textContent = this.agentMessage;
        return;
      }
    }

    // Fallback to browser Web Speech API
    micBtn?.classList.add('recording');
    const wsRes = await this.voice.listenWebSpeech(this.lang);
    micBtn?.classList.remove('recording');
    if (wsRes && wsRes.text) {
      this.orchestrator.recordAudioService('asr', wsRes.audioSeconds, wsRes.latencyMs, false);
      await this.submitAgentCommand(wsRes.text, role);
    } else {
      this.agentMessage =
        this.lang === 'ru'
          ? 'Микрофон недоступен — введите команду текстом или выберите быструю команду.'
          : 'Microphone unavailable — enter a text command or click a quick directive.';
      this.renderAgentTabContent();
    }
  }

  async submitAgentCommand(text: string, role: 'engineer' | 'commander'): Promise<void> {
    try {
      if (role === 'engineer') {
        const res = await this.orchestrator.handleEngineerInstruction(this.sim, 'player', text);
        this.lastEngineerResult = res;
        this.agentMessage = res.summaryText;
        const tts = await this.voice.speak(res.summaryText, this.lang);
        if (tts.ok) this.orchestrator.recordAudioService('tts', tts.seconds, tts.latencyMs, false);
      } else {
        const res = await this.orchestrator.handleCommanderInstruction(this.sim, 'player', text);
        this.lastCommanderResult = res;
        this.agentMessage = res.summaryText;
        const tts = await this.voice.speak(res.summaryText, this.lang);
        if (tts.ok) this.orchestrator.recordAudioService('tts', tts.seconds, tts.latencyMs, false);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'AI_COIN_LIMIT_REACHED') {
        this.agentMessage = t(this.lang, 'aiFallbackWarning');
        // Enable built-in rule AI fallback for player when coins run out (Section 10!)
        this.sim.config.playerUseRuleAi = true;
      } else {
        this.agentMessage = `⚠ ${msg}`;
      }
    }
    this.refreshHudDynamic(true);
    this.renderAgentTabContent();
  }

  private applyPendingProposal(): void {
    const pending = this.sim.factions.player.production.pendingBlueprint;
    if (!pending) return;
    const res = this.sim.applyBlueprint('player', pending);
    if (res.ok) {
      this.agentMessage =
        this.lang === 'ru'
          ? `Принято! ${pending.name} пойдёт в следующую партию.`
          : this.lang === 'it'
            ? `Applicato! ${pending.name} andrà nel prossimo lotto.`
            : `Applied! ${pending.name} queued for the next factory batch.`;
    }
    this.refreshHudDynamic(true);
    this.renderAgentTabContent();
  }

  private cancelPendingProposal(): void {
    this.sim.factions.player.production.pendingBlueprint = null;
    this.refreshHudDynamic(true);
  }

  private refreshHudDynamic(forceDock = false): void {
    const econ = this.sim.factions.player.economy;
    const playerRobots = this.sim.robots.filter((r) => r.faction === 'player').length;
    const playerWorkers = this.sim.workers.filter((w) => w.faction === 'player').length;
    const lv = this.sim.config.levelConfig;

    // 1) Top-left resource bar (matching mockup.png!)
    const topLeft = this.root.querySelector('#top-left-bar')!;
    const powerLow = econ.powerEfficiency < 0.99;
    topLeft.innerHTML = `
      <span class="level-pill">${
        lv.level === 0
          ? this.sim.config.mode === 'test_stand'
            ? 'TEST'
            : 'ARENA'
          : `${t(this.lang, 'levelShort')} ${lv.level}`
      }</span>
      <div class="res-item" title="${t(this.lang, 'metal')}">
        <span class="res-icon">🧱</span>
        <span>${Math.floor(econ.metal).toLocaleString()}</span>
        <span class="res-sub">+${econ.metalIncomePerSec}/s</span>
      </div>
      <div class="res-item" title="${t(this.lang, 'components')}">
        <span class="res-icon">⚙</span>
        <span>${Math.floor(econ.components).toLocaleString()}</span>
      </div>
      <div class="res-item ${powerLow ? 'res-warn' : ''}" title="${t(this.lang, 'power')}">
        <span class="res-icon" style="color:var(--amber)">⚡</span>
        <span>${econ.powerProduced - econ.powerDemand >= 0 ? '+' : ''}${econ.powerProduced - econ.powerDemand}</span>
        <span class="res-sub">(${econ.powerDemand}/${econ.powerProduced})</span>
      </div>
      ${
        lv.crystalsEnabled
          ? `<div class="res-item" title="${t(this.lang, 'crystals')}">
              <span class="res-icon" style="color:#66f3ff">◆</span>
              <span style="color:#7cf7ff">${Math.floor(econ.crystals)}</span>
            </div>`
          : ''
      }
      <div class="res-item" title="${t(this.lang, 'army')}">
        <span class="res-icon">🤖</span>
        <span>${playerRobots}/${econ.unitCap}</span>
        <span class="res-sub">(${playerWorkers}W)</span>
      </div>
    `;

    const coinTop = this.root.querySelector('#top-coin-val');
    if (coinTop) coinTop.textContent = this.orchestrator.ledger.balance.toFixed(1);

    // Minimap labels
    const mmLv = this.root.querySelector('#minimap-level-label');
    const mmTime = this.root.querySelector('#minimap-time-label');
    if (mmLv) {
      mmLv.textContent =
        lv.level === 0
          ? t(this.lang, 'playFlatPrototype')
          : `${t(this.lang, 'levelShort')} ${lv.level}: ${lv.level <= 7 ? t(this.lang, `level.${lv.level}.name`) : t(this.lang, 'level.endless.name')}`;
    }
    if (mmTime) {
      const m = Math.floor(this.sim.time / 60);
      const s = Math.floor(this.sim.time % 60);
      mmTime.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    // 2) Robot Preview & Segmented Stat Bars (matching mockup.png!)
    const activeBp = this.sim.factions.player.production.activeBlueprint;
    const pendingBp = this.sim.factions.player.production.pendingBlueprint;
    const displayBp = pendingBp ?? activeBp;
    const activeStats = this.sim.evaluateBlueprint('player', activeBp);
    const displayStats = this.sim.evaluateBlueprint('player', displayBp);

    const barsCol = this.root.querySelector('#stat-bars-col')!;
    barsCol.innerHTML = `
      <div class="model-title-row">
        <span class="model-name">${escapeHtml(displayBp.name)}</span>
        <span style="font-size:10px;color:${pendingBp ? 'var(--amber)' : 'var(--text-muted)'}">
          ${pendingBp ? '★ NEW' : t(this.lang, 'activeDesign')}
        </span>
      </div>
      ${renderSegmentedBar(t(this.lang, 'armorBar'), activeStats.armorRating, pendingBp ? displayStats.armorRating : null)}
      ${renderSegmentedBar(t(this.lang, 'powerBar'), activeStats.firepowerRating, pendingBp ? displayStats.firepowerRating : null)}
      ${renderSegmentedBar(t(this.lang, 'speedBar'), activeStats.speedRating, pendingBp ? displayStats.speedRating : null)}
    `;

    // Constraints strip
    const cStrip = this.root.querySelector('#constraint-strip')!;
    cStrip.innerHTML = `
      <span class="constraint-pill">${t(this.lang, 'cost')}: <b>${displayStats.cost.metal}M ${displayStats.cost.components}C${displayStats.cost.crystals ? ` ${displayStats.cost.crystals}◆` : ''}</b></span>
      <span class="constraint-pill">${t(this.lang, 'buildTime')}: <b>${displayStats.buildTime}s</b></span>
      <span class="constraint-pill ${displayStats.powerUsed > displayStats.powerCap ? 'err' : ''}">${t(this.lang, 'reactor')}: ${displayStats.powerUsed}/${displayStats.powerCap}</span>
      <span class="constraint-pill ${displayStats.volumeUsed > displayStats.volumeCap ? 'err' : ''}">${t(this.lang, 'volume')}: ${displayStats.volumeUsed}/${displayStats.volumeCap}</span>
      <span class="constraint-pill ${displayStats.overheatRatio > 1.08 ? 'warn' : ''}">${t(this.lang, 'range')}: ${displayStats.range}</span>
      <span class="constraint-pill">${t(this.lang, 'mass')}: ${displayStats.mass}t</span>
    `;

    // Pending proposal confirmation bar (Section 5!)
    const propSlot = this.root.querySelector('#proposal-slot')!;
    if (pendingBp) {
      const costDiff = displayStats.costScore - activeStats.costScore;
      const pct = Math.round((costDiff / Math.max(1, activeStats.costScore)) * 100);
      const compNote = this.lastEngineerResult?.action.compromiseNote;
      propSlot.innerHTML = `
        <div class="proposal-bar">
          <div style="display:flex;justify-content:space-between;">
            <b style="color:var(--cyan)">${t(this.lang, 'proposalTitle')}</b>
            <span>${pct >= 0 ? `+${pct}%` : `${pct}%`} ${t(this.lang, 'cost')} • ${displayStats.buildTime}s</span>
          </div>
          ${compNote ? `<div style="color:var(--amber);font-size:10.5px;"><b>${t(this.lang, 'compromiseLabel')}</b> ${escapeHtml(compNote)}</div>` : ''}
          <div class="proposal-actions">
            <button class="hud-btn primary" id="btn-apply-bp" style="flex:1">✓ ${t(this.lang, 'applyBlueprint')}</button>
            <button class="hud-btn" id="btn-cancel-bp">✕ ${t(this.lang, 'cancelProposal')}</button>
          </div>
        </div>
      `;
      propSlot.querySelector('#btn-apply-bp')?.addEventListener('click', () => this.applyPendingProposal());
      propSlot.querySelector('#btn-cancel-bp')?.addEventListener('click', () => this.cancelPendingProposal());
    } else {
      propSlot.innerHTML = '';
    }

    // 3) Production & Construction Dock
    if (forceDock) {
      this.renderProductionDock();
    } else {
      // Lightweight live updates for build button affordability, worker hire button, batch status & construction progress
      const dock = this.root.querySelector('#production-dock');
      if (dock) {
        dock.querySelectorAll<HTMLButtonElement>('[data-build]').forEach((btn) => {
          const type = btn.getAttribute('data-build') as BuildingType;
          const spec = BUILDING_CATALOG[type];
          btn.disabled = !this.sim.canAfford('player', spec.cost);
        });
        const hireBtn = dock.querySelector('#btn-hire-worker') as HTMLButtonElement | null;
        if (hireBtn) {
          hireBtn.disabled = playerWorkers >= MAX_WORKERS || econ.metal < WORKER_COST_METAL;
        }
        const sites = this.sim.buildings.filter((b) => b.faction === 'player' && !b.constructed);
        const existingChips = dock.querySelectorAll('.construction-chip').length;
        if (sites.length > 0 || existingChips > 0) {
          this.renderProductionDock();
        }
      }
    }
  }

  private renderProductionDock(): void {
    const dock = this.root.querySelector('#production-dock')!;
    const econ = this.sim.factions.player.economy;
    const prod = this.sim.factions.player.production;
    const lv = this.sim.config.levelConfig;
    const workers = this.sim.workers.filter((w) => w.faction === 'player').length;
    const unlocked: BuildingType[] =
      this.sim.config.mode === 'campaign'
        ? lv.unlockedPlayerBuildings
        : [
            'power_plant',
            'factory',
            'turret',
            'repair_dock',
            'forward_dropoff',
            ...(lv.crystalsEnabled ? (['radar_tower', 'lab', 'artillery_turret'] as BuildingType[]) : []),
          ];

    const activeSites = this.sim.buildings.filter((b) => b.faction === 'player' && !b.constructed);
    const factories = this.sim.buildings.filter((b) => b.faction === 'player' && b.type === 'factory' && b.constructed);
    const mainFact = factories[0];
    const batchStatus = mainFact && mainFact.batchRemaining > 0
      ? `${mainFact.batchTotal - mainFact.batchRemaining + 1}/${mainFact.batchTotal} (${Math.round(mainFact.produceProgress * 100)}%)`
      : 'Idle';

    dock.innerHTML = `
      <div class="dock-row" style="justify-content:space-between;">
        <div class="dock-row">
          <span style="font-size:11px;color:var(--text-muted)">🏭 ${t(this.lang, 'batchLabel')}:</span>
          <button class="hud-btn" id="btn-batch-dec">-</button>
          <b style="font-family:var(--font-num);font-size:13px;">${prod.batchSize}</b>
          <button class="hud-btn" id="btn-batch-inc">+</button>
          <span style="font-size:11px;color:var(--cyan)">${batchStatus}</span>
        </div>
        <div class="dock-row">
          <button class="hud-btn" id="btn-hire-worker" ${workers >= MAX_WORKERS || econ.metal < WORKER_COST_METAL ? 'disabled' : ''}>
            ${t(this.lang, 'hireWorker')} (${workers}/${MAX_WORKERS})
          </button>
          ${
            lv.crystalsEnabled
              ? `<span style="font-size:11px;color:#7cf7ff">◆ ${t(this.lang, 'crystalReserve')}: ${econ.crystalReserve}</span>
                 <input type="range" id="crystal-res-slider" min="0" max="240" step="20" value="${econ.crystalReserve}" style="width:72px" />`
              : ''
          }
        </div>
      </div>

      <div class="dock-row">
        ${unlocked
          .map((type) => {
            const spec = BUILDING_CATALOG[type];
            const afford = this.sim.canAfford('player', spec.cost);
            const placing = this.renderer.placingBuildingType === type;
            return `<button class="build-btn ${placing ? 'placing' : ''}" data-build="${type}" ${!afford ? 'disabled' : ''}>
              <span>${t(this.lang, `building.${type}`)}</span>
              <span class="build-cost">${spec.cost.metal}M${spec.cost.components ? ` ${spec.cost.components}C` : ''}${spec.cost.crystals ? ` ${spec.cost.crystals}◆` : ''}</span>
            </button>`;
          })
          .join('')}
      </div>

      <div class="dock-row" id="construction-sites-row">
        ${
          activeSites.length > 0
            ? activeSites
                .map(
                  (s) => `<div class="construction-chip">
                    <span>🚧 ${t(this.lang, `building.${s.type}`)} <b>${Math.round(s.buildProgress * 100)}%</b> (${s.assignedWorkerIds.length}W)</span>
                    ${s.assignedWorkerIds.length < 2 ? `<button class="hud-btn" data-boost="${s.id}">${t(this.lang, 'boostBuild')}</button>` : ''}
                    <button class="hud-btn danger" data-cancel="${s.id}">${t(this.lang, 'cancelBuild')}</button>
                  </div>`,
                )
                .join('')
            : ''
        }
      </div>
    `;

    dock.querySelector('#btn-batch-dec')?.addEventListener('click', () => {
      this.sim.setBatchSize('player', prod.batchSize - 1);
      this.renderProductionDock();
    });
    dock.querySelector('#btn-batch-inc')?.addEventListener('click', () => {
      this.sim.setBatchSize('player', prod.batchSize + 1);
      this.renderProductionDock();
    });
    dock.querySelector('#btn-hire-worker')?.addEventListener('click', () => {
      this.sim.hireWorker('player');
      this.refreshHudDynamic(true);
    });
    dock.querySelector('#crystal-res-slider')?.addEventListener('change', (e) => {
      this.sim.setCrystalReserve('player', Number((e.target as HTMLInputElement).value));
      this.renderProductionDock();
    });

    const bf = this.root.querySelector('#battlefield-canvas') as HTMLCanvasElement;
    dock.querySelectorAll('[data-build]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const type = btn.getAttribute('data-build') as BuildingType;
        if (this.renderer.placingBuildingType === type) {
          // Second click auto-places on best pad immediately!
          this.sim.orderBuilding('player', type, type === 'forward_dropoff' ? 'forward' : 'base');
          this.renderer.placingBuildingType = null;
          bf.classList.remove('placing');
        } else {
          this.renderer.placingBuildingType = type;
          bf.classList.add('placing');
        }
        this.renderProductionDock();
      });
    });

    dock.querySelectorAll('[data-cancel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sim.cancelBuilding('player', btn.getAttribute('data-cancel')!);
        this.refreshHudDynamic(true);
      });
    });
    dock.querySelectorAll('[data-boost]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sim.assignSecondWorker('player', btn.getAttribute('data-boost')!);
        this.renderProductionDock();
      });
    });
  }

  private refreshMenuOverlay(): void {
    const slot = this.root.querySelector('#overlay-slot')!;
    this.campaignProgress = loadCampaignProgress();
    const maxLevelShown = Math.max(8, this.campaignProgress.highestUnlockedLevel);

    const levelsHtml = Array.from({ length: maxLevelShown }, (_, idx) => {
      const lv = idx + 1;
      const unlocked =
        this.menuMode === 'ai_vs_ai' || lv <= this.campaignProgress.highestUnlockedLevel;
      const cleared = this.campaignProgress.completedLevels.includes(lv);
      const nameKey = lv <= 7 ? `level.${lv}.name` : 'level.endless.name';
      const descKey = lv <= 7 ? `level.${lv}.desc` : 'level.endless.desc';
      return `
        <div class="level-card ${!unlocked ? 'locked' : ''} ${this.selectedCampaignLevel === lv ? 'selected' : ''}" data-level="${lv}">
          <div class="level-num">
            <span>${t(this.lang, 'levelShort')} ${lv}</span>
            <span>${cleared ? '✓' : unlocked ? '' : '🔒'}</span>
          </div>
          <div style="font-size:12px;font-weight:700;">${t(this.lang, nameKey)}</div>
          <div class="level-desc">${t(this.lang, descKey)}</div>
        </div>
      `;
    }).join('');

    slot.innerHTML = `
      <div class="overlay-backdrop">
        <div class="hud-panel modal-card">
          <div class="modal-header">
            <div>
              <h1 class="brand-title">${t(this.lang, 'appTitle')}</h1>
              <p class="brand-sub">${t(this.lang, 'appSubtitle')}</p>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="hud-btn ${this.lang === 'ru' ? 'active' : ''}" data-mlang="ru">RU</button>
              <button class="hud-btn ${this.lang === 'en' ? 'active' : ''}" data-mlang="en">EN</button>
              <button class="hud-btn ${this.lang === 'it' ? 'active' : ''}" data-mlang="it">IT</button>
            </div>
          </div>

          <div class="mode-buttons">
            <button class="mode-card-btn ${this.menuMode === 'campaign' ? 'selected' : ''}" data-mode="campaign">
              <span>🗺 ${t(this.lang, 'playCampaign')}</span>
              <span style="font-size:11px;color:var(--text-muted);font-weight:400;">L1–L7 + Endless</span>
            </button>
            <button class="mode-card-btn ${this.menuMode === 'skirmish_flat' ? 'selected' : ''}" data-mode="skirmish_flat">
              <span>⚔ ${t(this.lang, 'playFlatPrototype')}</span>
              <span style="font-size:11px;color:var(--text-muted);font-weight:400;">Section 8 MVP</span>
            </button>
            <button class="mode-card-btn ${this.menuMode === 'test_stand' ? 'selected' : ''}" data-mode="test_stand">
              <span>🔧 ${t(this.lang, 'playTestStand')}</span>
              <span style="font-size:11px;color:var(--text-muted);font-weight:400;">Blueprint Lab</span>
            </button>
            <button class="mode-card-btn ${this.menuMode === 'ai_vs_ai' ? 'selected' : ''}" data-mode="ai_vs_ai">
              <span>🤖 ${t(this.lang, 'playAiVsAi')}</span>
              <span style="font-size:11px;color:var(--text-muted);font-weight:400;">Full Vision</span>
            </button>
          </div>

          ${
            this.menuMode === 'campaign' || this.menuMode === 'ai_vs_ai'
              ? `<div>
                  <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px;">${t(this.lang, 'selectLevel')}</div>
                  <div class="level-grid">${levelsHtml}</div>
                </div>`
              : ''
          }

          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:11.5px;color:var(--text-muted);">
              ${this.voice.asrBackendAvailable ? `🎤 ${t(this.lang, 'voiceReady')}` : `⌨ ${t(this.lang, 'voiceFallback')}`} • ${t(this.lang, 'llmModeFixture')}
            </span>
            <button class="hud-btn primary" id="btn-start-match" style="padding:10px 26px;font-size:14px;">
              ▶ ${t(this.lang, 'startMatch')}
            </button>
          </div>
        </div>
      </div>
    `;

    slot.querySelectorAll('[data-mlang]').forEach((btn) => {
      btn.addEventListener('click', () => this.setLanguage(btn.getAttribute('data-mlang') as Language));
    });
    slot.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.menuMode = btn.getAttribute('data-mode') as GameMode;
        this.refreshMenuOverlay();
      });
    });
    slot.querySelectorAll('[data-level]').forEach((card) => {
      card.addEventListener('click', () => {
        if (card.classList.contains('locked')) return;
        this.selectedCampaignLevel = Number(card.getAttribute('data-level'));
        this.refreshMenuOverlay();
      });
    });
    slot.querySelector('#btn-start-match')?.addEventListener('click', () => {
      this.startGame(this.menuMode, this.selectedCampaignLevel);
    });
  }

  private showEndgameOverlay(): void {
    const slot = this.root.querySelector('#overlay-slot')!;
    const won = this.sim.winner === 'player';
    const st = this.sim.factions.player.stats;
    const isCampaign = this.sim.config.mode === 'campaign';
    const curLv = this.sim.config.levelConfig.level;

    slot.innerHTML = `
      <div class="overlay-backdrop">
        <div class="hud-panel modal-card" style="width:min(540px, 92vw);text-align:center;">
          <h1 class="brand-title" style="color:${won ? 'var(--green)' : 'var(--red)'}">
            ${won ? t(this.lang, 'victoryTitle') : t(this.lang, 'defeatTitle')}
          </h1>
          <p class="brand-sub">${won ? t(this.lang, 'victoryDesc') : t(this.lang, 'defeatDesc')}</p>

          <div class="endgame-stats">
            <div class="stat-box">
              <div class="stat-box-val">${Math.round(this.sim.time)}s</div>
              <div class="stat-box-lbl">Time</div>
            </div>
            <div class="stat-box">
              <div class="stat-box-val">${st.robotsBuilt} / ${st.enemyDestroyed}</div>
              <div class="stat-box-lbl">Built / Destroyed</div>
            </div>
            <div class="stat-box">
              <div class="stat-box-val">${this.orchestrator.ledger.matchSpent.toFixed(1)} 🪙</div>
              <div class="stat-box-lbl">${t(this.lang, 'aiMatchSpent')}</div>
            </div>
          </div>

          <div style="display:flex;justify-content:center;gap:10px;margin-top:6px;">
            ${
              won && isCampaign
                ? `<button class="hud-btn primary" id="btn-next-level">▶ ${t(this.lang, 'nextLevel')} (${curLv + 1})</button>`
                : ''
            }
            <button class="hud-btn ${!won ? 'primary' : ''}" id="btn-retry-level">↻ ${t(this.lang, 'retryLevel')}</button>
            <button class="hud-btn" id="btn-end-menu">${t(this.lang, 'backToMenu')}</button>
          </div>
        </div>
      </div>
    `;

    slot.querySelector('#btn-next-level')?.addEventListener('click', () => {
      this.selectedCampaignLevel = curLv + 1;
      this.startGame('campaign', curLv + 1);
    });
    slot.querySelector('#btn-retry-level')?.addEventListener('click', () => {
      this.startGame(this.sim.config.mode, curLv);
    });
    slot.querySelector('#btn-end-menu')?.addEventListener('click', () => {
      this.showMenu = true;
      this.refreshMenuOverlay();
    });
  }

  private hideOverlays(): void {
    const slot = this.root.querySelector('#overlay-slot')!;
    slot.innerHTML = '';
  }

  private loop = (nowMs: number): void => {
    const dt = Math.min(0.1, (nowMs - this.lastFrameMs) / 1000);
    this.lastFrameMs = nowMs;

    this.sim.step(dt);

    // Save campaign victory progress once
    if (this.sim.winner && !this.victoryRecorded && !this.showMenu) {
      this.victoryRecorded = true;
      if (this.sim.winner === 'player' && this.sim.config.mode === 'campaign') {
        this.campaignProgress = saveCampaignVictory(this.sim.config.levelConfig.level);
      }
      this.showEndgameOverlay();
    }

    // Render battlefield & minimap
    this.renderer.render(this.sim);
    this.minimap.render(this.sim, this.renderer.camera);

    // Render robot preview & agent portrait canvases
    const previewCanvas = this.root.querySelector('#robot-preview-canvas') as HTMLCanvasElement | null;
    if (previewCanvas) {
      const displayBp =
        this.sim.factions.player.production.pendingBlueprint ??
        this.sim.factions.player.production.activeBlueprint;
      renderRobotPreview(previewCanvas, displayBp, nowMs / 1000);
    }

    const portraitCanvas = this.root.querySelector('#agent-portrait-canvas') as HTMLCanvasElement | null;
    if (portraitCanvas) {
      renderAgentPortrait(
        portraitCanvas,
        this.activeTab === 'commander' ? 'commander' : 'engineer',
        this.voice.isRecording,
        nowMs / 1000,
      );
    }

    // Animate waveform bars
    const waveBars = this.root.querySelectorAll('.waveform-bar');
    if (waveBars.length > 0) {
      waveBars.forEach((bar, i) => {
        const lvl = this.voice.isRecording
          ? 5 + Math.max(2, this.voice.waveformLevel * 18) * (0.6 + 0.4 * Math.sin(nowMs * 0.02 + i))
          : 4 + Math.abs(Math.sin(nowMs * 0.003 + i * 0.9)) * 7;
        (bar as HTMLElement).style.height = `${Math.round(lvl)}px`;
      });
    }

    // Periodic HUD refresh (4 Hz)
    this.uiRefreshAccum += dt;
    if (this.uiRefreshAccum >= 0.25) {
      this.uiRefreshAccum = 0;
      this.refreshHudDynamic(false);
    }

    this.animFrameId = requestAnimationFrame(this.loop);
  };
}

function renderSegmentedBar(
  label: string,
  baseRating: number,
  proposedRating: number | null,
): string {
  const totalSegs = 8;
  const baseFilled = Math.max(1, Math.round((baseRating / 100) * totalSegs));
  const propFilled =
    proposedRating !== null ? Math.max(1, Math.round((proposedRating / 100) * totalSegs)) : baseFilled;

  let cells = '';
  for (let i = 1; i <= totalSegs; i++) {
    let cls = 'seg-cell';
    if (proposedRating !== null) {
      if (i <= Math.min(baseFilled, propFilled)) cls += ' filled';
      else if (i <= propFilled && propFilled > baseFilled) cls += ' delta-up';
      else if (i <= baseFilled && propFilled < baseFilled) cls += ' delta-down';
    } else if (i <= baseFilled) {
      cls += ' filled';
    }
    cells += `<div class="${cls}"></div>`;
  }

  const diffTxt =
    proposedRating !== null && proposedRating !== baseRating
      ? `<span style="color:${proposedRating > baseRating ? 'var(--green)' : 'var(--red)'}">${proposedRating > baseRating ? '+' : ''}${proposedRating - baseRating}</span>`
      : `<span>${baseRating}</span>`;

  return `
    <div class="stat-row">
      <div class="stat-label-line"><span>${label}</span>${diffTxt}</div>
      <div class="seg-bar">${cells}</div>
    </div>
  `;
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
