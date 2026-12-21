import { test } from 'node:test';
import assert from 'node:assert/strict';
import { t, allKeys } from '../src/i18n.js';
import * as I from '../src/i18n.js';

test('every UI string exists in ru, en and it', () => {
  const keys = allKeys(I.STRINGS);
  assert.ok(keys.length > 100);
  for (const k of keys) {
    const arr = k.split('.').reduce((n, p) => n[p], I.STRINGS);
    assert.equal(arr.length, 3, `${k} must have 3 languages`);
    for (let i = 0; i < 3; i++) assert.ok(typeof arr[i] === 'string' && arr[i].length > 0, `${k} missing language ${i}`);
  }
});

test('parameter substitution and fallbacks', () => {
  assert.equal(t('level', 'en'), 'Level');
  assert.equal(t('nope', 'en'), 'nope');
});
