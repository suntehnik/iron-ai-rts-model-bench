// The engineer: an original little robot with headset, drawn on a canvas. It blinks, and its
// mouth moves while the agent speaks.

export function drawPortrait(canvas: HTMLCanvasElement, time: number, state: 'idle' | 'listening' | 'thinking' | 'talking', who: 'engineer' | 'commander') {
  const g = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  g.setTransform(w / 100, 0, 0, h / 110, 0, 0);
  g.clearRect(0, 0, 100, 110);
  const bob = Math.sin(time * 2) * 1.2;
  const trim = who === 'engineer' ? '#1f8f94' : '#3f6fd1';
  g.lineJoin = 'round';
  g.lineWidth = 2;
  g.strokeStyle = '#201a18';
  const rr = (x: number, y: number, rw: number, rh: number, r: number, fill: string) => {
    g.fillStyle = fill;
    g.beginPath();
    g.roundRect(x, y, rw, rh, r);
    g.fill();
    g.stroke();
  };
  // body
  rr(20, 76 + bob * 0.4, 56, 30, 12, '#eee8da');
  rr(36, 82 + bob * 0.4, 24, 18, 4, trim);
  g.fillStyle = '#f4b13b';
  g.beginPath();
  g.arc(48, 91 + bob * 0.4, 4, 0, 7);
  g.fill();
  rr(6, 80 + bob, 18, 25, 8, trim);
  // raised finger
  if (state === 'talking' || state === 'idle') {
    rr(76, 70 + bob, 16, 30, 8, trim);
    rr(80, 56 + bob, 7, 18, 3.5, '#eee8da');
    rr(78, 70 + bob, 14, 12, 5, '#eee8da');
  } else rr(76, 80 + bob, 18, 25, 8, trim);
  // neck and head
  rr(40, 68 + bob, 18, 12, 3, '#5a616c');
  rr(14, 14 + bob, 70, 58, 24, '#f1ecdf');
  rr(20, 14 + bob, 58, 12, 8, trim);
  rr(23, 30 + bob, 52, 34, 14, '#171c28');
  // eyes
  const blink = time % 4.2 > 4.05;
  g.fillStyle = state === 'thinking' ? '#ffd45e' : '#6ff1ff';
  g.shadowColor = g.fillStyle;
  g.shadowBlur = 8;
  for (const [i, x] of [38, 60].entries()) {
    const look = state === 'thinking' ? Math.sin(time * 5 + i) * 3 : 0;
    g.beginPath();
    g.ellipse(x + look, 43 + bob, 5.5, blink ? 0.8 : state === 'listening' ? 7.5 : 6.5, 0, 0, 7);
    g.fill();
  }
  const open = state === 'talking' ? 2 + Math.abs(Math.sin(time * 14)) * 4 : 1.6;
  g.beginPath();
  g.ellipse(49, 56 + bob, 7, open, 0, 0, Math.PI * (state === 'talking' ? 2 : 1));
  g.fill();
  g.shadowBlur = 0;
  // headset
  g.strokeStyle = '#2b2f39';
  g.lineWidth = 4;
  g.beginPath();
  g.arc(49, 38 + bob, 39, Math.PI * 1.12, Math.PI * 1.88);
  g.stroke();
  g.strokeStyle = '#201a18';
  g.lineWidth = 2;
  rr(7, 32 + bob, 13, 22, 6, '#f4b13b');
  rr(78, 32 + bob, 13, 22, 6, '#f4b13b');
  g.strokeStyle = '#2b2f39';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(13, 52 + bob);
  g.quadraticCurveTo(14, 68 + bob, 34, 66 + bob);
  g.stroke();
  g.fillStyle = '#2b2f39';
  g.beginPath();
  g.arc(35, 66 + bob, 3.5, 0, 7);
  g.fill();
}
