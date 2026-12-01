'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { spawn } = require('child_process');
const { childEnv } = require('./helpers/child-env');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { DEFAULT_PATH, beginCall, publicStatus } = require('../lib/paid-call-counter');

const ROOT = path.join(__dirname, '..');
const TINY_JPEG_B64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAn/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCwAA8A/9k=';

function freePort() {
  return new Promise((resolve, reject) => {
    const s = http.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close((err) => (err ? reject(err) : resolve(port)));
    });
    s.on('error', reject);
  });
}

async function waitHealth(port, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (r.ok) return r.json();
    } catch (_) {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error('health timeout');
}

function snapshotProdCounter() {
  try {
    return fs.readFileSync(DEFAULT_PATH, 'utf8');
  } catch (_) {
    return null;
  }
}

test('PHOTO_ONE_SHOT + Timeweb mock: ровно один HTTP; рабочий счётчик не трогается', async () => {
  const before = snapshotProdCounter();
  const gatewayPort = await freePort();
  const appPort = await freePort();
  const counterFile = path.join(
    os.tmpdir(),
    'vishfind-oneshot-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json'
  );
  fs.writeFileSync(
    counterFile,
    JSON.stringify({ stage: 'oneshot-test', used: 0, limit: 2 }, null, 2),
    'utf8'
  );

  let hits = 0;
  const gateway = http.createServer((req, res) => {
    hits += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: 'not-json-{{{' } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      })
    );
  });
  await new Promise((r) => gateway.listen(gatewayPort, '127.0.0.1', r));

  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: childEnv({
      PORT: String(appPort),
      HOST: '127.0.0.1',
      AI_ENABLED: 'true',
      AI_VISION_ENABLED: 'true',
      AI_INTENT_ENABLED: 'false',
      PHOTO_PROVIDER: 'timeweb',
      PHOTO_PIPELINE: 'schema',
      PHOTO_ONE_SHOT: 'true',
      PHOTO_TIMEOUT_SEC: '3',
      PHOTO_TOTAL_BUDGET_SEC: '8',
      TIMEWEB_AI_URL: `http://127.0.0.1:${gatewayPort}/v1`,
      TIMEWEB_AI_API_KEY: 'test-key-not-real',
      TIMEWEB_AI_MODEL: 'dashscope/qwen3.5-flash',
      PAID_CALL_STAGE: 'oneshot-test',
      PAID_CALL_LIMIT: '2',
      PAID_CALL_PATH: counterFile,
      WEB_SEARCH_ENABLED: 'false',
      OLLAMA_WEB_FETCH: 'false',
      RATE_LIMIT_MAX: '200',
    }),
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  try {
    const health = await waitHealth(appPort);
    assert.equal(health.photo_provider, 'timeweb');
    assert.equal(health.photo_one_shot, true);

    const r = await fetch(`http://127.0.0.1:${appPort}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '', image: TINY_JPEG_B64 }),
    });
    const data = await r.json();
    assert.equal(r.status, 502);
    assert.equal(data.photo_used, false);
    assert.equal(hits, 1, 'один HTTP к провайдеру, без retry');
    assert.match(String(data.detail || data.error || ''), /JSON|формат/i);

    const after = snapshotProdCounter();
    assert.equal(after, before, 'data/paid-call-stage.json не должен меняться тестами');
    const testState = JSON.parse(fs.readFileSync(counterFile, 'utf8'));
    assert.equal(testState.stage, 'oneshot-test');
    assert.equal(testState.used, 1);
  } finally {
    child.kill();
    gateway.close();
    try {
      fs.unlinkSync(counterFile);
    } catch (_) {
      /* ignore */
    }
  }
});

test('исчерпанный лимит: блок до HTTP Timeweb + ясный текст; текст-поиск работает', async () => {
  const before = snapshotProdCounter();
  const gatewayPort = await freePort();
  const appPort = await freePort();
  const counterFile = path.join(
    os.tmpdir(),
    'vishfind-limit-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json'
  );
  fs.writeFileSync(
    counterFile,
    JSON.stringify({ stage: 'limit-test', used: 2, limit: 2 }, null, 2),
    'utf8'
  );

  let hits = 0;
  const gateway = http.createServer((req, res) => {
    hits += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: '{"garment_type":"куртка"}' } }] }));
  });
  await new Promise((r) => gateway.listen(gatewayPort, '127.0.0.1', r));

  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: childEnv({
      PORT: String(appPort),
      HOST: '127.0.0.1',
      AI_ENABLED: 'true',
      AI_VISION_ENABLED: 'true',
      AI_INTENT_ENABLED: 'false',
      PHOTO_PROVIDER: 'timeweb',
      PHOTO_PIPELINE: 'schema',
      PHOTO_ONE_SHOT: 'true',
      PHOTO_TIMEOUT_SEC: '3',
      PHOTO_TOTAL_BUDGET_SEC: '8',
      TIMEWEB_AI_URL: `http://127.0.0.1:${gatewayPort}/v1`,
      TIMEWEB_AI_API_KEY: 'test-key-not-real',
      TIMEWEB_AI_MODEL: 'dashscope/qwen3.5-flash',
      PAID_CALL_STAGE: 'limit-test',
      PAID_CALL_LIMIT: '2',
      PAID_CALL_PATH: counterFile,
      WEB_SEARCH_ENABLED: 'false',
      OLLAMA_WEB_FETCH: 'false',
      RATE_LIMIT_MAX: '200',
      TAKPRODAM_ENABLED: 'false',
    }),
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  try {
    await waitHealth(appPort);

    const photo = await fetch(`http://127.0.0.1:${appPort}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '', image: TINY_JPEG_B64 }),
    });
    const photoData = await photo.json();
    assert.equal(photo.status, 502);
    assert.equal(photoData.photo_used, false);
    assert.equal(hits, 0, 'HTTP к Timeweb не должен уходить при исчерпанном лимите');
    assert.equal(photoData.photo_diag && photoData.photo_diag.code, 'PAID_CALL_LIMIT');
    assert.match(String(photoData.error || ''), /платн/i);
    assert.match(String(photoData.error || ''), /отключен|исчерп/i);
    assert.doesNotMatch(String(photoData.error || ''), /распозна|предмет на фото|одежд/i);

    const text = await fetch(`http://127.0.0.1:${appPort}/api/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'куртка чёрная' }),
    });
    const textData = await text.json();
    assert.equal(text.status, 200);
    assert.equal(textData.photo_used, false);
    assert.ok(textData.parsed && textData.parsed.search_phrase);
    assert.ok(Array.isArray(textData.sources));
    assert.equal(hits, 0);

    assert.equal(snapshotProdCounter(), before, 'рабочий файл счётчика не изменён');
  } finally {
    child.kill();
    gateway.close();
    try {
      fs.unlinkSync(counterFile);
    } catch (_) {
      /* ignore */
    }
  }
});

test('юнит: beginCall с PAID_CALL_PATH не пишет в DEFAULT_PATH', () => {
  const before = snapshotProdCounter();
  const tmp = path.join(
    os.tmpdir(),
    'vishfind-unit-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '.json'
  );
  fs.writeFileSync(tmp, JSON.stringify({ stage: 'unit-iso', used: 0, limit: 2 }), 'utf8');
  const env = {
    PAID_CALL_STAGE: 'unit-iso',
    PAID_CALL_LIMIT: '2',
    PAID_CALL_PATH: tmp,
  };
  beginCall(env);
  assert.equal(publicStatus(env).used, 1);
  assert.equal(snapshotProdCounter(), before);
  try {
    fs.unlinkSync(tmp);
  } catch (_) {
    /* ignore */
  }
});
