'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  beginCall,
  publicStatus,
  writeState,
  syncFromEnv,
} = require('../lib/paid-call-counter');

function tmpFile() {
  return path.join(
    os.tmpdir(),
    'vishfind-paid-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json'
  );
}

test('счётчик: used растёт и переживает «рестарт» через тот же файл', () => {
  const file = tmpFile();
  const env = { PAID_CALL_STAGE: 'stage-a', PAID_CALL_LIMIT: '2' };
  const a = beginCall(env, file);
  assert.equal(a.used, 1);
  assert.equal(a.limit, 2);
  const b = beginCall(env, file);
  assert.equal(b.used, 2);
  const status = publicStatus(env, file);
  assert.equal(status.used, 2);
  assert.equal(status.remaining, 0);
  assert.throws(() => beginCall(env, file), (err) => err && err.code === 'PAID_CALL_LIMIT');
  // «Рестарт»: тот же файл, used не обнуляется.
  const again = publicStatus(env, file);
  assert.equal(again.used, 2);
  try {
    fs.unlinkSync(file);
  } catch (_) {
    /* ignore */
  }
});

test('счётчик: limit=0 → учёт выключен', () => {
  const file = tmpFile();
  writeState({ stage: '', used: 0, limit: 0 }, file);
  const s = syncFromEnv({ PAID_CALL_STAGE: '', PAID_CALL_LIMIT: '0' }, file);
  assert.equal(s.enabled, false);
  const c = beginCall({ PAID_CALL_STAGE: '', PAID_CALL_LIMIT: '0' }, file);
  assert.equal(c.enabled, false);
  assert.equal(c.used, 0);
  try {
    fs.unlinkSync(file);
  } catch (_) {
    /* ignore */
  }
});

test('счётчик: PAID_CALL_PATH изолирует от рабочего data/paid-call-stage.json', () => {
  const { DEFAULT_PATH } = require('../lib/paid-call-counter');
  let before = null;
  try {
    before = fs.readFileSync(DEFAULT_PATH, 'utf8');
  } catch (_) {
    before = null;
  }
  const file = tmpFile();
  const env = {
    PAID_CALL_STAGE: 'iso-path',
    PAID_CALL_LIMIT: '2',
    PAID_CALL_PATH: file,
  };
  beginCall(env);
  beginCall(env);
  assert.throws(() => beginCall(env), (err) => err && err.code === 'PAID_CALL_LIMIT');
  let after = null;
  try {
    after = fs.readFileSync(DEFAULT_PATH, 'utf8');
  } catch (_) {
    after = null;
  }
  assert.equal(after, before);
  const isolated = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(isolated.stage, 'iso-path');
  assert.equal(isolated.used, 2);
  try {
    fs.unlinkSync(file);
  } catch (_) {
    /* ignore */
  }
});
