import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Game } from '../public/engine.js';
import { interpret } from '../public/agent.js';

const transcript = JSON.parse(readFileSync(0, 'utf8'));
assert.match(transcript, /броню/);
assert.match(transcript, /пушку/);
const game = new Game();
const { action } = await interpret(game, transcript);
assert.deepEqual(action, {
  type: 'design',
  parts: { armor: 'front', weapon: 'cannon' },
});
assert.equal(game.economy[0].design.weapon, 'pulse');
assert.equal(game.execute(action).ok, true);
assert.equal(game.economy[0].design.weapon, 'cannon');
console.log('Vosk → fixed agent → validation → application: ' + transcript);
