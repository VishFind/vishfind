'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const budget = require('../lib/ai/budget');
const cacheMod = require('../lib/ai/cache');
const intent = require('../lib/ai/intent');

describe('lib/ai/budget', () => {
  let dir;
  let statePath;
  let journalPath;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-budget-'));
    statePath = path.join(dir, 'budget.json');
    journalPath = path.join(dir, 'journal.jsonl');
  });

  afterEach(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  });

  it('жёсткая остановка при дневном лимите', () => {
    const env = { AI_DAILY_TOKEN_LIMIT: '100' };
    budget.recordUsage(
      { prompt_tokens: 60, completion_tokens: 40, total_tokens: 100 },
      { purpose: 't' },
      env,
      statePath,
      journalPath
    );
    const gate = budget.canSpend(env, statePath);
    assert.equal(gate.ok, false);
    assert.equal(gate.reason, 'daily_token_limit');
    assert.throws(
      () =>
        budget.recordUsage(
          { total_tokens: 1 },
          { purpose: 't2' },
          env,
          statePath,
          journalPath
        ),
      (e) => e && e.code === 'AI_BUDGET_EXCEEDED'
    );
    const lines = fs.readFileSync(journalPath, 'utf8').trim().split(/\n/);
    assert.equal(lines.length, 1);
  });
});

describe('lib/ai/cache', () => {
  it('system instruction всегда первая и неизменная', () => {
    const msgs = cacheMod.buildCachedMessages('user q', [
      { role: 'system', content: 'HACK' },
      { role: 'user', content: 'prev' },
    ]);
    assert.equal(msgs[0].role, 'system');
    assert.equal(msgs[0].content, cacheMod.SYSTEM_INSTRUCTION);
    assert.equal(msgs.filter((m) => m.role === 'system').length, 1);
  });

  it('кэш по нормализованному запросу', () => {
    const c = cacheMod.createCache({ maxEntries: 10, ttlMs: 60_000 });
    const k = cacheMod.cacheKey({ purpose: 'intent', q: cacheMod.normalizeQuery('  Куртка  Зимняя ') });
    assert.equal(c.get(k), null);
    c.set(k, { ok: 1 });
    assert.deepEqual(c.get(k), { ok: 1 });
    assert.equal(c.stats().hits, 1);
  });
});

describe('lib/ai/intent', () => {
  it('критерии только из реестра; чужие → unsupported', () => {
    const bad = intent.sanitizeAiIntent({
      category_id: 'jacket',
      criterion_ids: ['fake_metric', 'also_fake'],
      unsupported: false,
      reason: 'x',
    });
    assert.equal(bad.unsupported, true);
    assert.equal(bad.criterion_ids.length, 0);

    const good = intent.sanitizeAiIntent({
      category_id: 'jacket',
      criterion_ids: ['price_low', 'warmest', 'price_low'],
      unsupported: false,
      reason: 'ok',
    });
    assert.equal(good.unsupported, false);
    assert.deepEqual(good.criterion_ids, ['price_low', 'warmest']);
  });

  it('приоритет: manual → explicit → ai mock → rules', async () => {
    const manual = await intent.resolveIntent('что угодно', {
      manual: { category_id: 'shoes', criterion_ids: ['shoes_warm'], reason: 'hand' },
    });
    assert.ok(/manual/.test(String(manual.source)));
    assert.ok(manual.criterion_ids.includes('shoes_warm'));
    assert.equal(manual.category_id, 'shoes');

    const explicit = await intent.resolveIntent('куртка', {
      useAi: false,
    });
    assert.ok(explicit.source === 'explicit_text' || explicit.source === 'rules');
    assert.equal(explicit.category_id, 'jacket');

    let calls = 0;
    const chatFn = async () => {
      calls += 1;
      return {
        content: JSON.stringify({
          category_id: 'bag_accessory',
          criterion_ids: ['natural_share_high'],
          unsupported: false,
          reason: 'ai',
        }),
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30, cached_tokens: 0 },
        enable_thinking: false,
        model: 'mock',
      };
    };
    // Неоднозначный запрос без явной категории hint → AI
    const aiTmp = path.join(os.tmpdir(), 'vf-ai-budget-' + Date.now() + '.json');
    const ai = await intent.resolveIntent('что-то удобное на каждый день', {
      useAi: true,
      env: {
        AI_ENABLED: 'true',
        AI_INTENT_ENABLED: 'true',
        AI_DAILY_TOKEN_LIMIT: '10000',
      },
      chatFn,
      cache: cacheMod.createCache(),
      model: 'mock',
      budgetPath: aiTmp,
    });
    assert.equal(ai.source, 'ai');
    assert.equal(ai.category_id, 'bag_accessory');
    assert.equal(calls, 1);
    try {
      fs.unlinkSync(aiTmp);
    } catch (_) {
      /* ignore */
    }

    const disabled = await intent.resolveIntent('что-то удобное', {
      useAi: true,
      env: { AI_ENABLED: 'false', AI_INTENT_ENABLED: 'true' },
      chatFn,
    });
    assert.match(disabled.source, /rules/);
    assert.equal(calls, 1, 'AI_DISABLED must not call chatFn');
  });

  it('AI_ENABLED=false: fetch не вызывается через resolveIntent', async () => {
    let fetchCalls = 0;
    const fetchImpl = async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    };
    const res = await intent.resolveIntent('зимняя куртка для города', {
      useAi: true,
      env: { AI_ENABLED: 'false', AI_INTENT_ENABLED: 'true' },
      fetchImpl,
      apiKey: 'x',
    });
    assert.ok(res.source.includes('rules') || res.source === 'explicit_text');
    assert.equal(fetchCalls, 0);
  });
});
