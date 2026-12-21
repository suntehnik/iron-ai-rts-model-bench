import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../public/engine.js';
import { interpret } from '../public/agent.js';

const transcripts = JSON.parse(readFileSync(0, 'utf8'));
assert.deepEqual(Object.keys(transcripts), ['WAV', 'WebM/Opus']);
for (const [format, transcript] of Object.entries(transcripts)) {
  assert.match(transcript, /броню/);
  assert.match(transcript, /пушку/);
  const game = new Game();
  const { action } = await interpret(game, transcript);
  assert.deepEqual(action, {
    type: 'design',
    parts: { armor: 'front', weapon: 'cannon' },
  });
  assert.equal(game.economy[0].design.weapon, 'pulse');
  assert.equal(game.economy[0].design.armor, 'light');
  assert.equal(game.execute(action).ok, true);
  assert.equal(game.economy[0].design.weapon, 'cannon');
  assert.equal(game.economy[0].design.armor, 'front');
  console.log(
    `${format} → handler → Vosk → fixed agent → validation → application: ${transcript}`,
  );
}
