import './styles.css';
import { AICoinLedger } from './ai/aiEconomy.ts';
import { FixtureLLMService } from './ai/fixtureLlm.ts';
import { OfflineSpeechClient } from './ai/speechClient.ts';
import {
  createPrototypeConfig,
  getCampaignLevelConfig,
  getDoctrineLine,
  getUnlockedCampaignLevel,
  saveUnlockedCampaignLevel,
} from './engine/campaigns.ts';
import {
  ARMOR_CATALOG,
  BUILDING_CATALOG,
  CHASSIS_CATALOG,
  computeBlueprintStats,
  MODULE_CATALOG,
  WEAPON_CATALOG,
} from './engine/catalog.ts';
import { RuleCommanderAI } from './engine/enemyAi.ts';
import { MAP_HEIGHT, MAP_WIDTH } from './engine/map.ts';
import {
  cancelPendingProposal,
  cancelScaffold,
  confirmPendingProposal,
  createGameState,
  getValidationContextForFaction,
  orderBuilding,
  orderHarvester,
  proposeBlueprint,
  setScaffoldBuilders,
  stepSimulation,
} from './engine/simulation.ts';
import type {
  ArmorId,
  ChassisId,
  GameMode,
  GameState,
  Lang,
  ModuleId,
  PadZone,
  WeaponId,
} from './engine/types.ts';
import { t } from './i18n/translations.ts';
import {
  renderBattlefield,
  renderBlueprintPreview,
  renderMinimap,
} from './render/battlefieldRenderer.ts';
import { createDefaultCamera, screenToWorld } from './render/iso.ts';

class GameApp {
  public lang: Lang = 'ru';
  public selectedMode: GameMode = 'prototype_flat';
  public selectedLevel = 1;
  public state: GameState;
  public cam = createDefaultCamera();
  public ledger = new AICoinLedger(250, 80);
  public llm = new FixtureLLMService();
  public speech = new OfflineSpeechClient();
  public ruleAi = new RuleCommanderAI();

  private battleCanvas: HTMLCanvasElement;
  private battleCtx: CanvasRenderingContext2D;
  private minimapCanvas: HTMLCanvasElement;
  private minimapCtx: CanvasRenderingContext2D;
  private previewCanvas: HTMLCanvasElement;
  private previewCtx: CanvasRenderingContext2D;

  private lastFrameTime = performance.now();
  private simAccumulator = 0;
  private uiRefreshTimer = 0;
  private matchStartedOnce = false;
  private gameoverShown = false;
  private keysDown = new Set<string>();
  private isDraggingMap = false;
  private dragStart = { x: 0, y: 0, camX: 0, camY: 0 };

  constructor() {
    this.battleCanvas = document.getElementById('battle-canvas') as HTMLCanvasElement;
    this.battleCtx = this.battleCanvas.getContext('2d')!;
    this.minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.previewCanvas = document.getElementById('preview-canvas') as HTMLCanvasElement;
    this.previewCtx = this.previewCanvas.getContext('2d')!;

    this.state = createGameState(createPrototypeConfig());
    this.state.paused = true;

    this.initSegBars();
    this.bindEvents();
    this.handleResize();
    this.applyTranslations();
    this.renderLevelCards();
    this.refreshHud(true);

    // Check URL query params for quick start in tests/dev
    const params = new URLSearchParams(window.location.search);
    const auto = params.get('autostart');
    const qLang = params.get('lang');
    if (qLang === 'ru' || qLang === 'en' || qLang === 'it') {
      this.setLanguage(qLang);
    }
    if (auto === 'prototype') {
      this.selectedMode = 'prototype_flat';
      this.startNewMatch();
    } else if (auto === 'campaign') {
      this.selectedMode = 'campaign';
      this.selectedLevel = Math.max(1, Number(params.get('level') || '1'));
      this.startNewMatch();
    } else if (auto === 'aivsai') {
      this.selectedMode = 'ai_vs_ai';
      this.selectedLevel = Math.max(1, Number(params.get('level') || '1'));
      this.startNewMatch();
    }

    requestAnimationFrame((ts) => this.frameLoop(ts));
  }

  private initSegBars(): void {
    for (const id of ['bar-armor', 'bar-power', 'bar-speed']) {
      const el = document.getElementById(id)!;
      el.innerHTML = '';
      for (let i = 0; i < 10; i++) {
        const cell = document.createElement('div');
        cell.className = 'seg-cell';
        el.appendChild(cell);
      }
    }
  }

  private handleResize(): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.battleCanvas.width = Math.floor(w * dpr);
    this.battleCanvas.height = Math.floor(h * dpr);
    this.battleCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.handleResize());
    window.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      this.keysDown.add(e.key.toLowerCase());
    });
    window.addEventListener('keyup', (e) => {
      this.keysDown.delete(e.key.toLowerCase());
    });

    // Map drag & wheel zoom
    this.battleCanvas.addEventListener('mousedown', (e) => {
      this.isDraggingMap = true;
      this.dragStart = {
        x: e.clientX,
        y: e.clientY,
        camX: this.cam.centerX,
        camY: this.cam.centerY,
      };
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.isDraggingMap) return;
      const w0 = screenToWorld(
        this.dragStart.x,
        this.dragStart.y,
        { ...this.cam, centerX: this.dragStart.camX, centerY: this.dragStart.camY },
        window.innerWidth,
        window.innerHeight
      );
      const w1 = screenToWorld(
        e.clientX,
        e.clientY,
        { ...this.cam, centerX: this.dragStart.camX, centerY: this.dragStart.camY },
        window.innerWidth,
        window.innerHeight
      );
      this.cam.centerX = Math.max(4, Math.min(MAP_WIDTH - 4, this.dragStart.camX - (w1.wx - w0.wx)));
      this.cam.centerY = Math.max(4, Math.min(MAP_HEIGHT - 4, this.dragStart.camY - (w1.wy - w0.wy)));
    });
    window.addEventListener('mouseup', () => {
      this.isDraggingMap = false;
    });
    this.battleCanvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const factor = e.deltaY > 0 ? 0.9 : 1.1;
        this.cam.zoom = Math.max(11, Math.min(38, this.cam.zoom * factor));
      },
      { passive: false }
    );

    // Minimap pan
    const panFromMinimap = (e: MouseEvent) => {
      const rect = this.minimapCanvas.getBoundingClientRect();
      const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      this.cam.centerX = rx * MAP_WIDTH;
      this.cam.centerY = ry * MAP_HEIGHT;
    };
    let miniDown = false;
    this.minimapCanvas.addEventListener('mousedown', (e) => {
      miniDown = true;
      panFromMinimap(e);
    });
    window.addEventListener('mousemove', (e) => {
      if (miniDown) panFromMinimap(e);
    });
    window.addEventListener('mouseup', () => {
      miniDown = false;
    });

    // Top bar speed, pause, language, menu
    document.getElementById('btn-pause')!.addEventListener('click', () => {
      this.state.paused = !this.state.paused;
      document.getElementById('btn-pause')!.classList.toggle('active', this.state.paused);
    });

    document.querySelectorAll('.speed-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const spd = Number((btn as HTMLElement).dataset.speed || '1') as 1 | 2 | 4;
        this.state.speedMultiplier = spd;
        this.state.paused = false;
        document.getElementById('btn-pause')!.classList.remove('active');
        document.querySelectorAll('.speed-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
      });
    });

    document.querySelectorAll('.lang-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const l = (btn as HTMLElement).dataset.lang as Lang;
        this.setLanguage(l);
      });
    });

    document.getElementById('btn-ai-coins')!.addEventListener('click', () => {
      this.switchTab('economy');
    });

    document.getElementById('btn-open-menu')!.addEventListener('click', () => {
      this.state.paused = true;
      this.renderLevelCards();
      document.getElementById('menu-modal')!.classList.remove('hidden');
      if (this.matchStartedOnce) {
        document.getElementById('btn-resume-match')!.classList.remove('hidden');
      }
    });

    // Menu modal buttons
    document.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedMode = (btn as HTMLElement).dataset.mode as GameMode;
        document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        this.renderLevelCards();
      });
    });

    document.getElementById('btn-start-match')!.addEventListener('click', () => {
      this.startNewMatch();
    });

    document.getElementById('btn-resume-match')!.addEventListener('click', () => {
      document.getElementById('menu-modal')!.classList.add('hidden');
      this.state.paused = false;
    });

    // Gameover modal buttons
    document.getElementById('btn-next-level')!.addEventListener('click', () => {
      document.getElementById('gameover-modal')!.classList.add('hidden');
      if (this.selectedMode === 'prototype_flat') {
        this.selectedMode = 'campaign';
        this.selectedLevel = 1;
      } else {
        this.selectedLevel++;
      }
      this.startNewMatch();
    });

    document.getElementById('btn-replay-level')!.addEventListener('click', () => {
      document.getElementById('gameover-modal')!.classList.add('hidden');
      this.startNewMatch();
    });

    document.getElementById('btn-back-menu')!.addEventListener('click', () => {
      document.getElementById('gameover-modal')!.classList.add('hidden');
      this.renderLevelCards();
      document.getElementById('menu-modal')!.classList.remove('hidden');
    });

    // Voice & Text Command Submission
    const cmdInput = document.getElementById('cmd-input') as HTMLInputElement;
    const submitTextCommand = () => {
      const val = cmdInput.value.trim() || cmdInput.placeholder;
      if (!val) return;
      this.executePlayerCommand(val);
      cmdInput.value = '';
    };
    document.getElementById('btn-send-cmd')!.addEventListener('click', submitTextCommand);
    cmdInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitTextCommand();
    });

    document.getElementById('btn-mic')!.addEventListener('click', () => {
      this.handleVoiceButton();
    });

    // Proposal Confirm / Cancel
    document.getElementById('btn-confirm-proposal')!.addEventListener('click', () => {
      confirmPendingProposal(this.state, 'player');
      this.setAgentReply(
        this.lang === 'en'
          ? 'Confirmed! Factory will roll out the new robot model in the next batch.'
          : this.lang === 'it'
            ? 'Confermato! La fabbrica produrrà il nuovo modello nel prossimo lotto.'
            : 'Подтверждено! Новая конструкция пойдёт в следующую партию на конвейере завода.'
      );
      this.refreshHud(true);
    });
    document.getElementById('btn-cancel-proposal')!.addEventListener('click', () => {
      cancelPendingProposal(this.state, 'player');
      this.refreshHud(true);
    });

    // Console Tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = (btn as HTMLElement).dataset.tab!;
        this.switchTab(tab);
      });
    });

    // 4 Modular Part Cards (cycle slot & validate through engine proposal!)
    document.querySelectorAll('.part-card').forEach((card) => {
      card.addEventListener('click', () => {
        const slot = (card as HTMLElement).dataset.slot as 'armor' | 'weapon' | 'chassis' | 'module';
        this.cyclePartSlot(slot);
      });
    });

    // Quick preset chips
    document.querySelectorAll('.chip-btn').forEach((chip) => {
      chip.addEventListener('click', () => {
        const code = (chip as HTMLElement).dataset.cmd!;
        this.runQuickChip(code);
      });
    });

    // Base Build & Economy controls
    document.getElementById('sel-batch-size')!.addEventListener('change', (e) => {
      this.state.factions.player.batchSize = Number((e.target as HTMLSelectElement).value) || 3;
      this.refreshHud(true);
    });

    document.getElementById('btn-order-harvester')!.addEventListener('click', () => {
      orderHarvester(this.state, 'player');
      this.refreshHud(true);
    });

    document.getElementById('inp-crystal-reserve')!.addEventListener('change', (e) => {
      this.state.factions.player.crystalReserve = Math.max(
        0,
        Number((e.target as HTMLInputElement).value) || 0
      );
    });

    document.getElementById('inp-ai-limit')!.addEventListener('change', (e) => {
      this.ledger.setMatchLimit(Number((e.target as HTMLInputElement).value) || 0);
      this.refreshHud(true);
    });

    document.getElementById('btn-topup-coins')!.addEventListener('click', () => {
      this.ledger.topUpTestCoins(100);
      this.refreshHud(true);
    });

    document.getElementById('btn-toggle-tts')!.addEventListener('click', () => {
      this.speech.ttsEnabled = !this.speech.ttsEnabled;
      this.applyTranslations();
    });
  }

  public setLanguage(lang: Lang): void {
    this.lang = lang;
    document.documentElement.lang = lang;
    document.querySelectorAll('.lang-btn').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.lang === lang);
    });
    this.applyTranslations();
    this.renderLevelCards();
    this.refreshHud(true);
  }

  private switchTab(tab: string): void {
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', (b as HTMLElement).dataset.tab === tab);
    });
    for (const name of ['construct', 'build', 'tactics', 'economy']) {
      document.getElementById(`tab-${name}`)!.classList.toggle('hidden', name !== tab);
    }
    this.refreshHud(true);
  }

  public startNewMatch(): void {
    const cfg =
      this.selectedMode === 'prototype_flat'
        ? createPrototypeConfig()
        : getCampaignLevelConfig(this.selectedLevel, this.selectedMode);

    this.state = createGameState(cfg);
    this.state.paused = false;
    this.matchStartedOnce = true;
    this.gameoverShown = false;
    this.ledger.resetForNewMatch();
    this.llm.clearCache();
    this.ruleAi.reset();
    this.cam = createDefaultCamera();

    document.getElementById('menu-modal')!.classList.add('hidden');
    document.getElementById('gameover-modal')!.classList.add('hidden');
    (document.getElementById('sel-batch-size') as HTMLSelectElement).value = String(
      this.state.factions.player.batchSize
    );
    (document.getElementById('inp-crystal-reserve') as HTMLInputElement).value = String(
      this.state.factions.player.crystalReserve
    );

    this.refreshHud(true);
  }

  public executePlayerCommand(instruction: string, autoConfirm = false): void {
    const res = this.llm.dispatchPlayerInstruction({
      state: this.state,
      faction: 'player',
      instruction,
      lang: this.lang,
      ledger: this.ledger,
      autoConfirmBlueprint: autoConfirm,
    });

    const roleTag =
      res.agentRole === 'production_constructor'
        ? t(this.lang, 'agentConstructor')
        : t(this.lang, 'agentTactician');
    document.getElementById('agent-role-badge')!.textContent = roleTag;

    const metaBadge = res.cached
      ? ' [CACHE 0]'
      : res.chargedCoins > 0
        ? ` [-${res.chargedCoins} AI]`
        : '';
    this.setAgentReply(`${res.replyText}${metaBadge}`);

    if (res.ok && !res.cached) {
      this.speech.speakReply(res.replyText, this.lang, this.ledger).catch(() => {});
    }
    this.refreshHud(true);
  }

  public async handleVoiceButton(): Promise<string> {
    const micBtn = document.getElementById('btn-mic')!;
    const portrait = document.getElementById('agent-portrait')!;
    const waveSpans = Array.from(document.querySelectorAll('#voice-wave span')) as HTMLElement[];

    if (this.speech.isRecording()) {
      this.speech.stopRecordingEarly();
      return '';
    }

    micBtn.classList.add('recording');
    portrait.classList.add('listening');
    this.setAgentReply(t(this.lang, 'micListening'));

    try {
      const wavBlob = await this.speech.recordVoiceClip(3100, (rms) => {
        waveSpans.forEach((sp, idx) => {
          const factor = 0.5 + Math.sin(idx * 1.1 + performance.now() * 0.015) * 0.5;
          const h = Math.round(5 + rms * 22 * factor);
          sp.style.height = `${Math.min(24, h)}px`;
        });
      });

      const asr = await this.speech.transcribeBlob(wavBlob, this.lang, this.ledger);
      if (!asr.ok || !asr.text) {
        this.setAgentReply(
          asr.error === 'AI_LIMIT_EXHAUSTED'
            ? t(this.lang, 'aiLimitReached')
            : `ASR: ${asr.error || 'Не удалось распознать речь'}`
        );
        this.refreshHud(true);
        return '';
      }

      const cmdInput = document.getElementById('cmd-input') as HTMLInputElement;
      cmdInput.value = asr.text;
      this.executePlayerCommand(asr.text);
      return asr.text;
    } catch (err) {
      this.setAgentReply(`Mic error: ${String(err)}`);
      return '';
    } finally {
      micBtn.classList.remove('recording');
      portrait.classList.remove('listening');
      waveSpans.forEach((sp, i) => {
        sp.style.height = i === 3 ? '19px' : i % 2 === 1 ? '13px' : '7px';
      });
    }
  }

  private cyclePartSlot(slot: 'armor' | 'weapon' | 'chassis' | 'module'): void {
    const base =
      this.state.factions.player.pendingProposal?.proposedBlueprint ??
      this.state.factions.player.currentBlueprint;
    const next = { ...base };

    if (slot === 'armor') {
      const list = Object.keys(ARMOR_CATALOG) as ArmorId[];
      next.armor = list[(list.indexOf(base.armor) + 1) % list.length];
    } else if (slot === 'weapon') {
      const list = Object.keys(WEAPON_CATALOG) as WeaponId[];
      next.weapon = list[(list.indexOf(base.weapon) + 1) % list.length];
    } else if (slot === 'chassis') {
      const list = Object.keys(CHASSIS_CATALOG) as ChassisId[];
      next.chassis = list[(list.indexOf(base.chassis) + 1) % list.length];
    } else {
      const modules = Object.keys(MODULE_CATALOG) as ModuleId[];
      const nextModIdx = (modules.indexOf(base.module) + 1) % modules.length;
      next.module = modules[nextModIdx];
      if (nextModIdx === 0) {
        next.drive = base.drive === 'standard_drive' ? 'turbo_drive' : 'standard_drive';
      }
    }

    const prop = proposeBlueprint(this.state, 'player', next, {
      instruction: `[Slot ${slot}]`,
      explanation: '',
    });
    if (!prop.validation.valid) {
      const codes = prop.validation.issues.map((i) => i.code).join(', ');
      this.setAgentReply(`Недопустимая комбинация (${codes}): скорректируйте шасси, привод или лабораторию.`);
    } else {
      this.setAgentReply(
        `Черновик обновлён: ${t(this.lang, 'chassis_' + next.chassis)}, ${t(this.lang, 'armor_' + next.armor)}, ${t(this.lang, 'weapon_' + next.weapon)}. Подтвердите выпуск партии.`
      );
    }
    this.refreshHud(true);
  }

  private runQuickChip(code: string): void {
    const phrases: Record<string, Record<Lang, string>> = {
      preset_heavy_cannon: {
        ru: 'Усиль переднюю броню и поставь дальнобойную пушку. Скоростью можно пожертвовать, но не увеличивай стоимость больше чем на четверть',
        en: 'Reinforce front armor and mount long-range cannon, do not increase cost by more than a quarter',
        it: 'Rinforza corazza frontale e monta cannone a lunga gittata entro un quarto del costo',
      },
      preset_fast_raider: {
        ru: 'Лёгкое шасси, быстрый рейдер с радаром',
        en: 'Fast light raider with radar',
        it: 'Telaio leggero incursore veloce',
      },
      preset_laser: {
        ru: 'Поставь фокус-лазер и радиатор охлаждения',
        en: 'Mount laser and cryo heatsink',
        it: 'Monta laser e radiatore di raffreddamento',
      },
      preset_artillery: {
        ru: 'Поставь навесную артиллерию с радаром',
        en: 'Mount siege artillery with radar',
        it: 'Monta artiglieria a mortaio con radar',
      },
      preset_conflict: {
        ru: 'Поставь максимум тяжёлой брони, сделай машину быстрее и дешевле',
        en: 'Mount max heavy armor, make it faster and cheaper',
        it: 'Massima corazza pesante, più veloce ed economico',
      },
      tactic_push: {
        ru: 'Наступай стенкой',
        en: 'Advance in wall formation',
        it: 'Avanza in formazione a muro',
      },
      tactic_kite: {
        ru: 'Дальнобойная атака, держи дистанцию',
        en: 'Long-range attack, keep distance',
        it: 'Attacco a distanza',
      },
      tactic_defend: {
        ru: 'Держи позицию и защищай добытчиков',
        en: 'Hold position and guard harvesters',
        it: 'Tieni posizione e proteggi raccoglitori',
      },
      tactic_flank: {
        ru: 'Рейд в обход по северному проходу по добытчикам',
        en: 'Flank raid via north lane on harvesters',
        it: 'Incursione sul fianco nord',
      },
      tactic_retreat: {
        ru: 'Отступай на ремонт к доку',
        en: 'Retreat for repairs',
        it: 'Ritirata e ripara',
      },
    };
    const text = phrases[code]?.[this.lang];
    if (text) {
      (document.getElementById('cmd-input') as HTMLInputElement).value = text;
      this.executePlayerCommand(text);
    }
  }

  private setAgentReply(msg: string): void {
    document.getElementById('agent-reply')!.textContent = msg;
  }

  private applyTranslations(): void {
    const l = this.lang;
    document.getElementById('modal-title')!.textContent = t(l, 'gameTitle');
    document.getElementById('modal-subtitle')!.textContent = t(l, 'gameSubtitle');
    document.getElementById('btn-mode-proto')!.textContent = t(l, 'modePrototype');
    document.getElementById('btn-mode-campaign')!.textContent = t(l, 'modeCampaign');
    document.getElementById('btn-mode-aivsai')!.textContent = t(l, 'modeAiVsAi');
    document.getElementById('btn-start-match')!.textContent = t(l, 'startMatch');
    document.getElementById('btn-resume-match')!.textContent = t(l, 'resumeMatch');
    document.getElementById('lbl-menu')!.textContent = t(l, 'menuButton');

    document.getElementById('lbl-stat-armor')!.textContent = t(l, 'statArmor');
    document.getElementById('lbl-stat-power')!.textContent = t(l, 'statPower');
    document.getElementById('lbl-stat-speed')!.textContent = t(l, 'statSpeed');
    (document.getElementById('cmd-input') as HTMLInputElement).placeholder = t(
      l,
      'inputPlaceholder'
    );
    document.getElementById('btn-send-cmd')!.textContent = t(l, 'sendCmd');
    document.getElementById('btn-cancel-proposal')!.textContent = t(l, 'cancelProposal');

    document.getElementById('tab-btn-construct')!.textContent = t(l, 'tabConstruct');
    document.getElementById('tab-btn-build')!.textContent = t(l, 'tabBuild');
    document.getElementById('tab-btn-tactics')!.textContent = t(l, 'tabTactics');
    document.getElementById('tab-btn-economy')!.textContent = t(l, 'tabAiEconomy');

    document.getElementById('chip-heavy-cannon')!.textContent = t(l, 'quick_heavy_cannon');
    document.getElementById('chip-fast-raider')!.textContent = t(l, 'quick_fast_raider');
    document.getElementById('chip-laser')!.textContent = t(l, 'quick_laser_cooler');
    document.getElementById('chip-artillery')!.textContent = t(l, 'quick_artillery');
    document.getElementById('chip-conflict')!.textContent = t(l, 'quick_conflict_demo');

    document.getElementById('chip-tactic-push')!.textContent = t(l, 'quick_tactic_push');
    document.getElementById('chip-tactic-kite')!.textContent = t(l, 'quick_tactic_kite');
    document.getElementById('chip-tactic-defend')!.textContent = t(l, 'quick_tactic_defend');

    document.getElementById('btn-order-harvester')!.textContent = t(l, 'orderHarvester');
    document.getElementById('lbl-match-limit')!.textContent = t(l, 'matchLimit') + ':';
    document.getElementById('btn-topup-coins')!.textContent = t(l, 'topUpTest');
    document.getElementById('btn-toggle-tts')!.textContent = t(
      l,
      this.speech.ttsEnabled ? 'ttsToggleOn' : 'ttsToggleOff'
    );
    document.getElementById('btn-next-level')!.textContent = t(l, 'nextLevel');
    document.getElementById('btn-replay-level')!.textContent = t(l, 'replayLevel');
    document.getElementById('btn-back-menu')!.textContent = t(l, 'menuButton');
  }

  private renderLevelCards(): void {
    const grid = document.getElementById('campaign-levels-grid')!;
    grid.innerHTML = '';

    if (this.selectedMode === 'prototype_flat') {
      const card = document.createElement('div');
      card.className = 'level-card selected';
      card.innerHTML = `<strong>${t(this.lang, 'lvl_0')}</strong>
        <small>${t(this.lang, 'protoCardDesc')}</small>`;
      grid.appendChild(card);
      return;
    }

    const unlocked = getUnlockedCampaignLevel();
    const maxDisplay = Math.max(8, unlocked + 1);
    for (let lvl = 1; lvl <= maxDisplay; lvl++) {
      const cfg = getCampaignLevelConfig(lvl, this.selectedMode);
      const isLocked = this.selectedMode === 'campaign' && lvl > unlocked;
      const btn = document.createElement('button');
      btn.className = `level-card ${this.selectedLevel === lvl ? 'selected' : ''}`;
      btn.disabled = isLocked;
      const titleKey = lvl <= 7 ? `lvl_${lvl}` : 'lvl_8';
      const title =
        lvl <= 7
          ? t(this.lang, titleKey)
          : `${t(this.lang, titleKey)} #${lvl - 7} (${t(this.lang, 'levelShort')} ${lvl})`;
      btn.innerHTML = `<strong>${isLocked ? '[LOCKED] ' : ''}${title}</strong>
        <small>${getDoctrineLine(cfg.enemyDoctrine, this.lang)} • ${t(this.lang, 'incomeEnemyLabel')} ×${cfg.enemyIncomeMultiplier}</small>`;
      btn.addEventListener('click', () => {
        this.selectedLevel = lvl;
        this.renderLevelCards();
      });
      grid.appendChild(btn);
    }
  }

  private frameLoop(now: number): void {
    const elapsed = Math.min(0.1, (now - this.lastFrameTime) / 1000);
    this.lastFrameTime = now;

    this.updateCameraKeyboard(elapsed);

    if (!this.state.paused && !this.state.winner) {
      this.simAccumulator += elapsed * this.state.speedMultiplier;
      const fixedDt = 0.05;
      let steps = 0;
      while (this.simAccumulator >= fixedDt && steps < 12) {
        stepSimulation(this.state, fixedDt);
        this.ruleAi.update(this.state, 'enemy');

        // In AI vs AI mode OR when player AI Coins are exhausted (Section 10), run RuleCommanderAI for player!
        if (this.state.config.mode === 'ai_vs_ai' || !this.ledger.canSpendMore()) {
          this.ruleAi.update(this.state, 'player');
        }
        this.simAccumulator -= fixedDt;
        steps++;
      }
    }

    // Render battlefield, minimap, and robot preview
    renderBattlefield(
      this.battleCtx,
      this.state,
      this.cam,
      window.innerWidth,
      window.innerHeight
    );
    renderMinimap(
      this.minimapCtx,
      this.state,
      this.cam,
      window.innerWidth,
      window.innerHeight
    );

    const pEcon = this.state.factions.player;
    const shownBp = pEcon.pendingProposal
      ? pEcon.pendingProposal.proposedBlueprint
      : pEcon.currentBlueprint;
    renderBlueprintPreview(
      this.previewCtx,
      shownBp,
      this.state.timeSec || now / 1000,
      Boolean(pEcon.pendingProposal)
    );

    this.uiRefreshTimer += elapsed;
    if (this.uiRefreshTimer >= 0.2) {
      this.uiRefreshTimer = 0;
      this.refreshHud(false);
    }

    if (this.state.winner && !this.gameoverShown) {
      this.showGameoverModal();
    }

    requestAnimationFrame((ts) => this.frameLoop(ts));
  }

  private updateCameraKeyboard(dt: number): void {
    const panSpeed = (34 / (this.cam.zoom / 18)) * dt;
    if (this.keysDown.has('w') || this.keysDown.has('arrowup')) {
      this.cam.centerY = Math.max(2, this.cam.centerY - panSpeed);
    }
    if (this.keysDown.has('s') || this.keysDown.has('arrowdown')) {
      this.cam.centerY = Math.min(MAP_HEIGHT - 2, this.cam.centerY + panSpeed);
    }
    if (this.keysDown.has('a') || this.keysDown.has('arrowleft')) {
      this.cam.centerX = Math.max(2, this.cam.centerX - panSpeed);
    }
    if (this.keysDown.has('d') || this.keysDown.has('arrowright')) {
      this.cam.centerX = Math.min(MAP_WIDTH - 2, this.cam.centerX + panSpeed);
    }
  }

  private updateSegBar(
    elId: string,
    deltaId: string,
    baseScore: number,
    nextScore?: number
  ): void {
    const container = document.getElementById(elId)!;
    const cells = container.children;
    const baseTen = Math.round(baseScore / 10);
    const nextTen = nextScore !== undefined ? Math.round(nextScore / 10) : baseTen;

    for (let i = 0; i < 10; i++) {
      const c = cells[i] as HTMLElement;
      c.className = 'seg-cell';
      if (i < Math.min(baseTen, nextTen)) {
        c.classList.add('filled');
      } else if (nextTen > baseTen && i < nextTen) {
        c.classList.add('preview-add');
      } else if (nextTen < baseTen && i < baseTen) {
        c.classList.add('preview-drop');
      }
    }

    const deltaEl = document.getElementById(deltaId)!;
    if (nextScore !== undefined && nextScore !== baseScore) {
      const diff = nextScore - baseScore;
      deltaEl.textContent = diff > 0 ? `+${diff}` : `${diff}`;
      deltaEl.className = `stat-delta ${diff > 0 ? 'pos' : 'neg'}`;
    } else {
      deltaEl.textContent = '';
    }
  }

  private refreshHud(forceRebuildLists: boolean): void {
    const econ = this.state.factions.player;
    const fmt = (n: number) => Math.floor(n).toLocaleString('ru-RU');

    document.getElementById('res-metal')!.textContent = fmt(econ.metal);
    document.getElementById('res-components')!.textContent = fmt(econ.components);
    document.getElementById('res-crystals')!.textContent = fmt(econ.crystals);
    document
      .getElementById('res-crystals-wrap')!
      .classList.toggle('hidden', !this.state.config.crystalsEnabled);

    const pwrEl = document.getElementById('res-power')!;
    pwrEl.textContent = `${econ.powerDemand}/${econ.powerSupply}`;
    document
      .getElementById('res-power-wrap')!
      .classList.toggle('brownout', econ.powerDemand > econ.powerSupply);

    const myUnits = this.state.units.filter((u) => u.faction === 'player').length;
    const myHarvs = this.state.harvesters.filter((h) => h.faction === 'player').length;
    document.getElementById('res-army')!.textContent = `${myUnits}/48 (+${myHarvs})`;

    // Level & AI Coins
    const lvlBadge = document.getElementById('badge-level')!;
    lvlBadge.textContent =
      this.state.config.level === 0
        ? t(this.lang, 'lvl_0')
        : `${t(this.lang, 'levelShort')} ${this.state.config.level}`;

    const snap = this.ledger.getSnapshot(this.state.timeSec);
    document.getElementById('val-ai-coins')!.textContent = `${snap.balance.toFixed(1)}`;

    // Alert banner
    const alertEl = document.getElementById('alert-banner')!;
    if (snap.exhausted) {
      alertEl.textContent = t(this.lang, 'aiLimitReached');
      alertEl.classList.remove('hidden');
    } else if (snap.lowBudgetWarning) {
      alertEl.textContent = t(this.lang, 'aiLowBalance');
      alertEl.classList.remove('hidden');
    } else if (econ.powerDemand > econ.powerSupply) {
      alertEl.textContent = `⚡ Перегрузка энергосети (${econ.powerDemand}/${econ.powerSupply} кВт): заводы работают на ${Math.round(econ.powerEfficiency * 100)}%! Постройте электростанцию.`;
      alertEl.classList.remove('hidden');
    } else {
      alertEl.classList.add('hidden');
    }

    // Preview stats & pending proposal
    const ctx = getValidationContextForFaction(this.state, 'player');
    const curStats = computeBlueprintStats(econ.currentBlueprint, ctx);
    const prop = econ.pendingProposal;
    const shownBp = prop ? prop.proposedBlueprint : econ.currentBlueprint;
    const shownStats = prop ? prop.nextStats : curStats;

    document.getElementById('preview-bp-name')!.textContent = prop
      ? `${shownBp.name} ${prop.isCompromise ? '• КОМПРОМИСС' : '• ПРОЕКТ'}`
      : `${shownBp.name} (×${econ.batchSize})`;

    this.updateSegBar(
      'bar-armor',
      'delta-armor',
      curStats.armorScore,
      prop ? shownStats.armorScore : undefined
    );
    this.updateSegBar(
      'bar-power',
      'delta-power',
      curStats.powerScore,
      prop ? shownStats.powerScore : undefined
    );
    this.updateSegBar(
      'bar-speed',
      'delta-speed',
      curStats.speedScore,
      prop ? shownStats.speedScore : undefined
    );

    // Engineering physical constraint pills
    const pwrWarn = shownStats.powerUsed > shownStats.powerCapacity ? 'warn' : '';
    const volWarn = shownStats.volumeUsed > shownStats.volumeCapacity ? 'warn' : '';
    const crysStr = shownStats.cost.crystals > 0 ? `+${shownStats.cost.crystals}Cr` : '';
    document.getElementById('tech-metrics')!.innerHTML = `
      <span class="metric-chip">${t(this.lang, 'statMass')}: ${shownStats.totalMass}t</span>
      <span class="metric-chip ${pwrWarn}">${t(this.lang, 'statEnergy')}: ${shownStats.powerUsed}/${shownStats.powerCapacity}</span>
      <span class="metric-chip ${volWarn}">${t(this.lang, 'statVolume')}: ${shownStats.volumeUsed}/${shownStats.volumeCapacity}</span>
      <span class="metric-chip">${t(this.lang, 'statCost')}: ${shownStats.cost.metal}M+${shownStats.cost.components}C${crysStr}</span>
      <span class="metric-chip">${t(this.lang, 'statBatchTime')}: ${(shownStats.buildTimeSec * (prop?.batchSize ?? econ.batchSize) * 0.78).toFixed(1)}s</span>
    `;

    const propActions = document.getElementById('proposal-actions')!;
    if (prop) {
      propActions.classList.remove('hidden');
      const confirmBtn = document.getElementById('btn-confirm-proposal') as HTMLButtonElement;
      confirmBtn.disabled = !prop.validation.valid;
      confirmBtn.textContent = prop.isCompromise
        ? t(this.lang, 'applyCompromise')
        : t(this.lang, 'confirmBatch');
    } else {
      propActions.classList.add('hidden');
    }

    // 4 Slot labels
    document.getElementById('slot-lbl-armor')!.textContent = t(
      this.lang,
      `armor_${shownBp.armor}`
    );
    document.getElementById('slot-lbl-weapon')!.textContent = t(
      this.lang,
      `weapon_${shownBp.weapon}`
    );
    document.getElementById('slot-lbl-chassis')!.textContent = t(
      this.lang,
      `chassis_${shownBp.chassis}`
    );
    document.getElementById('slot-lbl-module')!.textContent =
      shownBp.module === 'none'
        ? t(this.lang, `drive_${shownBp.drive}`)
        : t(this.lang, `module_${shownBp.module}`);

    // Tab 2: Buildings & Scaffolds
    document
      .getElementById('crystal-reserve-wrap')!
      .classList.toggle('hidden', !this.state.config.crystalsEnabled);

    if (forceRebuildLists || !document.getElementById('tab-build')!.classList.contains('hidden')) {
      this.renderBuildPane();
    }

    // Tab 3: Tactics summary + Fog Intel
    if (forceRebuildLists || !document.getElementById('tab-tactics')!.classList.contains('hidden')) {
      const tp = econ.tacticalPlan;
      const intel = this.state.intel.player;
      const intelStr =
        intel.lastContactSecAgo === null
          ? t(this.lang, 'intelNone')
          : `${t(this.lang, 'intelSpotted')}: ${intel.spottedEnemyCombatCount} (${intel.dominantEnemyChassis}/${intel.dominantEnemyWeapon}), ${intel.lastContactSecAgo}s.${
              intel.hasRadarIntel && intel.enemyFactoryBlueprint
                ? ` ${t(this.lang, 'intelRadar')}: ${intel.exactEnemyArmyCount} (${intel.enemyFactoryBlueprint.chassis}+${intel.enemyFactoryBlueprint.weapon}).`
                : ''
            }`;
      document.getElementById('tactics-summary')!.innerHTML = `
        <div><b>${t(this.lang, 'planLabel')}:</b> ${t(this.lang, 'posture_' + tp.posture)} • ${t(this.lang, 'formation_' + tp.formation)} • ${t(this.lang, 'range_' + tp.engagementRange)}</div>
        <div><b>${t(this.lang, 'targetsLabel')}:</b> ${t(this.lang, 'target_' + tp.targetPriority)} • <b>${t(this.lang, 'laneLabel')}:</b> ${t(this.lang, 'lane_' + tp.focusLane)} • <b>${t(this.lang, 'repairAtLabel')}:</b> ${Math.round(tp.retreatHpThreshold * 100)}%</div>
        <div style="color:#8cd8ee;margin-top:3px;">${intelStr}</div>
      `;
    }

    // Tab 4: Section 10 AI Economy Table
    if (forceRebuildLists || !document.getElementById('tab-economy')!.classList.contains('hidden')) {
      const sv = snap.services;
      document.getElementById('ai-telemetry-table')!.innerHTML = `
        <div><b>${t(this.lang, 'balanceLabel')}:</b> ${snap.balance.toFixed(2)} | <b>${t(this.lang, 'spentMatch')}:</b> ${snap.matchSpent.toFixed(2)} / ${snap.matchLimit.toFixed(0)}</div>
        <div>• Constructor LLM: ${sv.production_llm.calls} (cache ${sv.production_llm.cacheHits}), ${sv.production_llm.inputTokens}/${sv.production_llm.outputTokens} tok, ${sv.production_llm.lastLatencyMs}ms → <b>${sv.production_llm.coinsSpent.toFixed(2)}</b></div>
        <div>• Tactician LLM: ${sv.combat_llm.calls} (cache ${sv.combat_llm.cacheHits}), ${sv.combat_llm.inputTokens}/${sv.combat_llm.outputTokens} tok, ${sv.combat_llm.lastLatencyMs}ms → <b>${sv.combat_llm.coinsSpent.toFixed(2)}</b></div>
        <div>• Voice ASR (Vosk): ${sv.asr.calls}, ${sv.asr.audioSec.toFixed(1)}s, ${sv.asr.lastLatencyMs}ms → <b>${sv.asr.coinsSpent.toFixed(2)}</b></div>
        <div>• Voice TTS: ${sv.tts.calls}, ${sv.tts.audioSec.toFixed(1)}s, ${sv.tts.lastLatencyMs}ms → <b>${sv.tts.coinsSpent.toFixed(2)}</b></div>
      `;
    }
  }

  private renderBuildPane(): void {
    const bContainer = document.getElementById('building-buttons')!;
    bContainer.innerHTML = '';
    const econ = this.state.factions.player;
    const hasLab = this.state.buildings.some(
      (b) => b.faction === 'player' && !b.isScaffold && b.hp > 0 && b.type === 'laboratory'
    );

    for (const bType of this.state.config.unlockedBuildings) {
      const def = BUILDING_CATALOG[bType];
      const btn = document.createElement('button');
      btn.className = 'bldg-btn';
      btn.dataset.bldg = bType;
      const lockedByLab =
        bType === 'artillery_turret' && this.state.config.requireLabForTier2 && !hasLab;
      const affordable =
        econ.metal >= def.cost.metal &&
        econ.components >= def.cost.components &&
        econ.crystals >= def.cost.crystals;
      btn.disabled = !affordable || lockedByLab;
      const crTxt = def.cost.crystals > 0 ? ` ${def.cost.crystals}Cr` : '';
      btn.innerHTML = `<b>${t(this.lang, 'b_' + bType)}</b>
        <span class="bldg-cost">${def.cost.metal}M ${def.cost.components}C${crTxt}</span>`;
      btn.addEventListener('click', () => {
        const zone = (document.getElementById('sel-pad-zone') as HTMLSelectElement)
          .value as PadZone;
        const res = orderBuilding(this.state, 'player', bType, zone, 1);
        if (!res.ok) {
          this.setAgentReply(`Стройка отклонена: ${res.reason}`);
        }
        this.refreshHud(true);
      });
      bContainer.appendChild(btn);
    }

    // Active scaffolds list
    const scList = document.getElementById('scaffolds-list')!;
    const scaffolds = this.state.buildings.filter(
      (b) => b.faction === 'player' && b.isScaffold && b.hp > 0
    );
    scList.innerHTML = '';
    for (const sc of scaffolds) {
      const pct = Math.round((sc.buildProgress / Math.max(1, sc.buildTimeSec)) * 100);
      const row = document.createElement('div');
      row.className = 'scaffold-row';
      row.innerHTML = `
        <span>[${t(this.lang, 'b_' + sc.type)}]: <b>${pct}%</b> (${sc.assignedBuilderIds.length}/${sc.desiredBuilders} ${t(this.lang, 'buildersCount')})</span>
        <span>
          <button class="chip-btn btn-toggle-builders">${sc.desiredBuilders === 2 ? '2x' : '1x'}</button>
          <button class="chip-btn btn-cancel-sc">${t(this.lang, 'cancelScaffold')}</button>
        </span>
      `;
      row.querySelector('.btn-toggle-builders')!.addEventListener('click', () => {
        setScaffoldBuilders(this.state, 'player', sc.id, sc.desiredBuilders === 1 ? 2 : 1);
        this.refreshHud(true);
      });
      row.querySelector('.btn-cancel-sc')!.addEventListener('click', () => {
        cancelScaffold(this.state, 'player', sc.id);
        this.refreshHud(true);
      });
      scList.appendChild(row);
    }
  }

  private showGameoverModal(): void {
    this.gameoverShown = true;
    const win = this.state.winner === 'player';
    if (win && this.state.config.mode === 'campaign') {
      saveUnlockedCampaignLevel(this.state.config.level + 1);
    }

    document.getElementById('gameover-title')!.textContent = t(
      this.lang,
      win ? 'victoryTitle' : 'defeatTitle'
    );
    document.getElementById('gameover-sub')!.textContent = t(
      this.lang,
      win ? 'victorySub' : 'defeatSub'
    );

    const p = this.state.factions.player;
    const snap = this.ledger.getSnapshot(this.state.timeSec);
    document.getElementById('gameover-stats')!.innerHTML = `
      <div>Время матча: <b>${Math.round(this.state.timeSec)}с</b></div>
      <div>Добыто металла: <b>${Math.round(p.totalMetalGathered)}</b> • Выпущено машин: <b>${p.unitsProduced}</b> • Потеряно: <b>${p.unitsLost}</b></div>
      <div>Расход ИИ за матч: <b>${snap.matchSpent.toFixed(2)} 🪙</b></div>
    `;

    document.getElementById('btn-next-level')!.classList.toggle('hidden', !win);
    document.getElementById('gameover-modal')!.classList.remove('hidden');
  }
}

declare global {
  interface Window {
    __GAME__: GameApp;
  }
}

window.__GAME__ = new GameApp();
