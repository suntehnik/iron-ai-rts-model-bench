import type { RobotBlueprint } from '../types/game.ts';
import { drawRobotModel, INK } from './sprites.ts';

/**
 * Renders the live modular robot preview in the bottom-right Constructor HUD card
 * matching /inputs/mockup.png!
 */
export function renderRobotPreview(
  canvas: HTMLCanvasElement,
  bp: RobotBlueprint,
  time = 0,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Subtle radial glow behind model
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.58, 8, w * 0.5, h * 0.58, w * 0.48);
  grad.addColorStop(0, 'rgba(62, 214, 232, 0.25)');
  grad.addColorStop(1, 'rgba(20, 31, 43, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Turntable ellipse
  ctx.strokeStyle = 'rgba(74, 232, 255, 0.32)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.72, w * 0.34, h * 0.14, 0, 0, Math.PI * 2);
  ctx.stroke();

  const scale = bp.chassis === 'heavy' ? 1.85 : bp.chassis === 'medium' ? 2.15 : 2.35;
  drawRobotModel(ctx, bp, 'player', w * 0.48, h * 0.72, scale, -0.18, time * 1.4, {
    time,
  });
}

/**
 * Renders the friendly cartoon Robot Engineer / Commander Agent portrait with headset
 * inspired directly by /inputs/mockup.png!
 */
export function renderAgentPortrait(
  canvas: HTMLCanvasElement,
  role: 'engineer' | 'commander',
  listening = false,
  time = 0,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Subtle background glow
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.52, 6, w * 0.5, h * 0.52, w * 0.55);
  grad.addColorStop(0, role === 'engineer' ? 'rgba(42, 216, 224, 0.28)' : 'rgba(245, 184, 46, 0.28)');
  grad.addColorStop(1, 'rgba(18, 27, 36, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const bob = Math.sin(time * (listening ? 6 : 2.2)) * 1.8;
  ctx.save();
  ctx.translate(w * 0.5, h * 0.56 + bob);

  // Shoulders / Torso
  ctx.fillStyle = '#e5eef2';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.roundRect(-24, 14, 48, 28, 12);
  ctx.fill();
  ctx.stroke();

  // Chest badge
  ctx.fillStyle = role === 'engineer' ? '#19a9a7' : '#eb621d';
  ctx.beginPath();
  ctx.roundRect(-13, 21, 26, 13, 4);
  ctx.fill();
  ctx.stroke();

  // Headset band over head
  ctx.strokeStyle = role === 'engineer' ? '#f5b82e' : '#ff7b29';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, -10, 26, Math.PI * 1.05, Math.PI * 1.95);
  ctx.stroke();

  // Ear cups
  ctx.fillStyle = '#f5b82e';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.roundRect(-30, -16, 8, 18, 4);
  ctx.roundRect(22, -16, 8, 18, 4);
  ctx.fill();
  ctx.stroke();

  // Robot Head
  ctx.fillStyle = '#eef5f8';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.roundRect(-23, -29, 46, 38, 13);
  ctx.fill();
  ctx.stroke();

  // Dark glossy face visor
  ctx.fillStyle = '#14202b';
  ctx.beginPath();
  ctx.roundRect(-18, -22, 36, 23, 8);
  ctx.fill();

  // Expressive glowing cyan eyes (blink occasionally!)
  const blink = Math.sin(time * 0.9) > 0.97;
  ctx.fillStyle = listening ? '#66ffba' : '#4ae8ff';
  if (blink) {
    ctx.fillRect(-12, -12, 9, 2.5);
    ctx.fillRect(3, -12, 9, 2.5);
  } else {
    ctx.beginPath();
    ctx.roundRect(-12, -16, 9, 10, 3);
    ctx.roundRect(3, -16, 9, 10, 3);
    ctx.fill();
  }

  // Headset mic boom
  ctx.strokeStyle = '#9db2bf';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-26, -3);
  ctx.quadraticCurveTo(-18, 8, -6, 6);
  ctx.stroke();
  ctx.fillStyle = listening ? '#66ffba' : '#4ae8ff';
  ctx.beginPath();
  ctx.arc(-5, 6, 3, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}
