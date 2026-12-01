'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const preselect = require('../lib/ai/preselect');
const rerank = require('../lib/ai/rerank');
const budget = require('../lib/ai/budget');
const cacheMod = require('../lib/ai/cache');
const provider = require('../lib/ai/provider');

function mkRows(n) {
  const rows = [];
  for (let i = 1; i <= n; i++) {
    const shop = i <= 80 ? 'MegaShop' : i <= 120 ? 'ShopB' : 'ShopC';
    rows.push({
      id: 'id-' + i,
      product_id: i,
      title: 'Куртка зимняя ' + i,
      marketplace: shop,
      store_title: shop,
      price: 1000 + i,
      currency: 'RUB',
      category_title: 'Куртки',
      product_attrs: {
        attrs: {
          price: { id: 'price', value: 1000 + i, source: 'price', confidence: 'explicit' },
          currency: { id: 'currency', value: 'RUB', source: 'price', confidence: 'explicit' },
          season: {
            id: 'season',
            value: i % 2 ? 'winter' : 'midseason',
            source: 'title',
            confidence: 'inferred',
          },
          warmth: {
            id: 'warmth',
            value: i % 3 ? 'high' : 'mid',
            source: 'title',
            confidence: 'inferred',
          },
        },
      },
    });
  }
  return rows;
}

function parseWireFromUser(content) {
  const s = String(content || '');
  const jsonPart = s.split('\nJSON:')[0];
  return JSON.parse(jsonPart);
}

describe('ai preselect + rerank (mock)', () => {
  let tmp;
  let cache;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-rerank-'));
    cache = cacheMod.createCache({ maxEntries: 50 });
    budget._resetLockForTests();
  });

  afterEach(() => {
    try {
      fs.rmSync(tmp, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  });

  it('по умолчанию в ИИ уходит 20 кандидатов (из pool 150)', async () => {
    const rows = mkRows(150);
    const { pool } = preselect.buildPreselectPool(rows, {
      categoryHint: 'jacket',
      poolSize: 150,
    });
    assert.ok(pool.length <= 150);
    assert.ok(pool.length >= 20);

    let seen = 0;
    let wireIds = [];
    const chatFn = async (messages, opts) => {
      assert.equal(opts.temperature, 0);
      assert.equal(opts.enableThinking, false);
      assert.ok(opts.max_tokens <= 512);
      const user = messages.find((m) => m.role === 'user');
      const payload = parseWireFromUser(user.content);
      seen = payload.cands.length;
      wireIds = payload.cands.map((c) => c.id);
      return {
        content: JSON.stringify({ order: wireIds.slice().reverse() }),
        usage: { prompt_tokens: 200, completion_tokens: 40, total_tokens: 240, cached_tokens: 0 },
        enable_thinking: false,
        model: 'mock',
      };
    };

    const res = await rerank.rerankCandidates({
      query: 'тёплая куртка неоднозначный выбор',
      scoredPool: pool,
      ambiguous: true,
      env: {
        AI_ENABLED: 'true',
        AI_RERANK_ENABLED: 'true',
        AI_DAILY_TOKEN_LIMIT: '10000',
      },
      chatFn,
      cache,
      budgetPath: path.join(tmp, 'b.json'),
      journalPath: path.join(tmp, 'j.jsonl'),
    });
    assert.equal(seen, 20);
    assert.equal(res.ai_top, 20);
    assert.equal(wireIds[0], 'c01');
    assert.equal(wireIds[19], 'c20');
    assert.ok(res.ordered_ids.length <= 20);
    assert.equal(res.source, 'ai');
  });

  it('максимум 30 кандидатов при aiTop=30', async () => {
    const rows = mkRows(150);
    const { pool } = preselect.buildPreselectPool(rows, {
      categoryHint: 'jacket',
      poolSize: 150,
    });
    let seen = 0;
    const chatFn = async (messages) => {
      const payload = parseWireFromUser(messages.find((m) => m.role === 'user').content);
      seen = payload.cands.length;
      return {
        content: JSON.stringify({ order: payload.cands.map((c) => c.id) }),
        usage: { prompt_tokens: 300, completion_tokens: 50, total_tokens: 350, cached_tokens: 0 },
        model: 'mock',
        enable_thinking: false,
      };
    };
    const res = await rerank.rerankCandidates({
      query: 'сложный выбор',
      scoredPool: pool,
      ambiguous: true,
      aiTop: 30,
      env: {
        AI_ENABLED: 'true',
        AI_RERANK_ENABLED: 'true',
        AI_DAILY_TOKEN_LIMIT: '10000',
      },
      chatFn,
      cache,
      budgetPath: path.join(tmp, 'b30.json'),
      journalPath: path.join(tmp, 'j30.jsonl'),
    });
    assert.equal(seen, 30);
    assert.equal(res.ai_top, 30);
  });

  it('полный порядок по временным id → реальные id', () => {
    const sliced = mkRows(5).map((r) => preselect.scoreRow(r, { categoryHint: 'jacket' }));
    const { wire, toReal, shopByTemp } = rerank.buildTempMapping(sliced, {});
    const raw = { order: wire.map((w) => w.id).slice().reverse() };
    const out = rerank.sanitizeRerankResult(raw, wire.map((w) => w.id), {
      toReal,
      shopByTemp,
      maxPerShop: 5,
    });
    assert.equal(out.ordered_ids[0], sliced[4].id);
    assert.equal(out.ordered_ids.length, 5);
  });

  it('короткий валидный JSON order', async () => {
    const rows = mkRows(20);
    const { pool } = preselect.buildPreselectPool(rows, { categoryHint: 'jacket', poolSize: 20 });
    const res = await rerank.rerankCandidates({
      query: 'сложный',
      scoredPool: pool,
      ambiguous: true,
      maxPerShop: 20,
      env: {
        AI_ENABLED: 'true',
        AI_RERANK_ENABLED: 'true',
        AI_DAILY_TOKEN_LIMIT: '10000',
      },
      chatFn: async () => ({
        content: '{"order":["c03","c01","c02"]}',
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
        model: 'mock',
      }),
      cache,
      budgetPath: path.join(tmp, 'short.json'),
      journalPath: path.join(tmp, 'short-j.jsonl'),
    });
    assert.equal(res.source, 'ai');
    assert.ok(res.ordered_ids.length >= 3);
    assert.equal(res.order_temp[0], 'c03');
  });

  it('неверный JSON → fallback rules', async () => {
    const rows = mkRows(20);
    const { pool } = preselect.buildPreselectPool(rows, { categoryHint: 'jacket', poolSize: 20 });
    const res = await rerank.rerankCandidates({
      query: 'сложный',
      scoredPool: pool,
      ambiguous: true,
      env: {
        AI_ENABLED: 'true',
        AI_RERANK_ENABLED: 'true',
        AI_DAILY_TOKEN_LIMIT: '10000',
      },
      chatFn: async () => ({
        content: 'not-json{{{',
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        model: 'mock',
      }),
      cache,
      budgetPath: path.join(tmp, 'bad.json'),
      journalPath: path.join(tmp, 'bad-j.jsonl'),
    });
    assert.equal(res.source, 'rules_bad_json');
    assert.deepEqual(res.ordered_ids, pool.slice(0, 20).map((p) => p.id));
  });

  it('неизвестный временный ID отклоняется', () => {
    const allow = ['c01', 'c02'];
    const out = rerank.sanitizeRerankResult(
      { order: ['c01', 'c99', 'hack'] },
      allow,
      {
        toReal: { c01: 'real-1', c02: 'real-2' },
        shopByTemp: { c01: 's1', c02: 's2' },
        maxPerShop: 2,
      }
    );
    assert.ok(out.rejected.includes('c99'));
    assert.ok(out.rejected.includes('hack'));
    assert.ok(!out.ordered_ids.includes('hack'));
    assert.equal(out.ordered_ids[0], 'real-1');
  });

  it('дубликаты временных ID не повторяются', () => {
    const out = rerank.sanitizeRerankResult(
      { order: ['c01', 'c01', 'c02'] },
      ['c01', 'c02'],
      {
        toReal: { c01: 'a', c02: 'b' },
        shopByTemp: { c01: 's1', c02: 's2' },
        maxPerShop: 2,
      }
    );
    assert.equal(out.ordered_ids.filter((id) => id === 'a').length, 1);
    assert.ok(out.rejected.includes('c01'));
  });

  it('модель не может вернуть чужие ID; exclude и shop limit', () => {
    const allow = ['c01', 'c02', 'c03', 'c04'];
    const out = rerank.sanitizeRerankResult(
      { order: ['c01', 'c99', 'c02', 'c03', 'c04'] },
      allow,
      {
        maxPerShop: 2,
        shopByTemp: { c01: 's1', c02: 's1', c03: 's1', c04: 's2' },
        toReal: { c01: 'a', c02: 'b', c03: 'c', c04: 'd' },
        excludeIds: ['b'],
      }
    );
    assert.ok(!out.ordered_ids.includes('b'));
    assert.ok(out.rejected.includes('c99'));
    const s1 = out.ordered_ids.filter((id) => id === 'a' || id === 'c');
    assert.ok(s1.length <= 2);
  });

  it('unknown не становится confirmed в compact/wire', () => {
    const scored = preselect.scoreRow(
      {
        id: 'x1',
        title: 'Куртка',
        marketplace: 'S',
        price: 10,
        currency: 'RUB',
        product_attrs: {
          attrs: {
            price: { value: 10, source: 'price', confidence: 'explicit' },
            currency: { value: 'RUB', source: 'price', confidence: 'explicit' },
            material: { value: null, source: 'title', confidence: 'unknown' },
          },
        },
      },
      { categoryHint: 'jacket' }
    );
    const c = preselect.toCompactCandidate(scored);
    assert.equal(c.attrs.material == null, true);
    const w = preselect.toRerankWireCandidate(scored, 'c01', {});
    assert.equal(w.a.material == null, true);
    assert.ok(!('title' in w));
    assert.ok(!('url' in w));
  });

  it('wire без лишних полей, attrs ≤5', () => {
    const scored = preselect.scoreRow(mkRows(1)[0], { categoryHint: 'jacket' });
    scored.known_attrs = {
      season: { value: 'winter', confidence: 'inferred', source: 'title' },
      warmth: { value: 'high', confidence: 'inferred', source: 'title' },
      water: { value: true, confidence: 'inferred', source: 'title' },
      hood: { value: true, confidence: 'inferred', source: 'title' },
      fill: { value: 'down', confidence: 'inferred', source: 'title' },
      color: { value: 'black', confidence: 'inferred', source: 'title' },
      price: { value: 1, confidence: 'explicit', source: 'price' },
    };
    const w = preselect.toRerankWireCandidate(scored, 'c01', {
      preferredAttrKeys: ['warmth', 'season'],
      maxAttrs: 5,
    });
    assert.equal(Object.keys(w.a).length <= 5, true);
    assert.equal(w.id, 'c01');
    assert.ok(w.shop);
    assert.ok(w.price != null);
  });

  it('выключенный Rerank → rules order', async () => {
    const rows = mkRows(40);
    const { pool } = preselect.buildPreselectPool(rows, { categoryHint: 'jacket', poolSize: 40 });
    let calls = 0;
    const res = await rerank.rerankCandidates({
      query: 'куртка',
      scoredPool: pool,
      ambiguous: true,
      env: { AI_ENABLED: 'true', AI_RERANK_ENABLED: 'false', AI_DAILY_TOKEN_LIMIT: '10000' },
      chatFn: async () => {
        calls += 1;
        throw new Error('should not call');
      },
      cache,
    });
    assert.equal(calls, 0);
    assert.equal(res.source, 'rules');
    assert.equal(res.skipped, 'rerank_disabled');
  });

  it('AI_ENABLED=false блокирует rerank даже при AI_RERANK_ENABLED', () => {
    assert.equal(
      provider.isAiRerankEnabled({ AI_ENABLED: 'false', AI_RERANK_ENABLED: 'true' }),
      false
    );
    assert.equal(
      provider.isAiRerankEnabled({ AI_ENABLED: 'true', AI_RERANK_ENABLED: 'true' }),
      true
    );
    assert.equal(
      provider.isAiVisionEnabled({ AI_ENABLED: 'true', AI_RERANK_ENABLED: 'true' }),
      false
    );
  });

  it('кэш: одинаковый набор — hit; смена attrs — miss', async () => {
    const rows = mkRows(30);
    const { pool } = preselect.buildPreselectPool(rows, { categoryHint: 'jacket', poolSize: 30 });
    const env = {
      AI_ENABLED: 'true',
      AI_RERANK_ENABLED: 'true',
      AI_DAILY_TOKEN_LIMIT: '10000',
    };
    let calls = 0;
    const chatFn = async (messages) => {
      calls += 1;
      const payload = parseWireFromUser(messages.find((m) => m.role === 'user').content);
      return {
        content: JSON.stringify({ order: payload.cands.map((c) => c.id) }),
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cached_tokens: 0 },
        model: 'mock',
        enable_thinking: false,
      };
    };
    const a = await rerank.rerankCandidates({
      query: 'сложный выбор куртки',
      scoredPool: pool,
      ambiguous: true,
      env,
      chatFn,
      cache,
      budgetPath: path.join(tmp, 'b.json'),
      journalPath: path.join(tmp, 'j.jsonl'),
    });
    const b = await rerank.rerankCandidates({
      query: 'сложный выбор куртки',
      scoredPool: pool,
      ambiguous: true,
      env,
      chatFn,
      cache,
      budgetPath: path.join(tmp, 'b.json'),
      journalPath: path.join(tmp, 'j.jsonl'),
    });
    assert.equal(calls, 1);
    assert.equal(a.source, 'ai');
    assert.equal(b.source, 'ai_cache');

    const pool2 = pool.map((p, i) =>
      i === 0
        ? {
            ...p,
            known_attrs: {
              ...p.known_attrs,
              season: { value: 'summer', source: 'title', confidence: 'inferred' },
            },
          }
        : p
    );
    await rerank.rerankCandidates({
      query: 'сложный выбор куртки',
      scoredPool: pool2,
      ambiguous: true,
      env,
      chatFn,
      cache,
      budgetPath: path.join(tmp, 'b.json'),
      journalPath: path.join(tmp, 'j.jsonl'),
    });
    assert.equal(calls, 2);
  });

  it('ошибка API не ломает выдачу + освобождает резерв', async () => {
    const rows = mkRows(20);
    const { pool } = preselect.buildPreselectPool(rows, { categoryHint: 'jacket', poolSize: 20 });
    const statePath = path.join(tmp, 'err-b.json');
    const env = {
      AI_ENABLED: 'true',
      AI_RERANK_ENABLED: 'true',
      AI_DAILY_TOKEN_LIMIT: '10000',
    };
    const res = await rerank.rerankCandidates({
      query: 'сложный',
      scoredPool: pool,
      ambiguous: true,
      env,
      chatFn: async () => {
        throw new Error('timeout');
      },
      cache,
      budgetPath: statePath,
      journalPath: path.join(tmp, 'j.jsonl'),
    });
    assert.ok(res.ordered_ids.length > 0);
    assert.match(String(res.source), /rules/);
    const st = budget.readState(statePath, env);
    assert.equal(st.used_tokens, 0);
  });

  it('бюджет ограничивает вызовы', async () => {
    const rows = mkRows(20);
    const { pool } = preselect.buildPreselectPool(rows, { categoryHint: 'jacket', poolSize: 20 });
    const env = {
      AI_ENABLED: 'true',
      AI_RERANK_ENABLED: 'true',
      AI_DAILY_TOKEN_LIMIT: '20',
    };
    const statePath = path.join(tmp, 'tiny.json');
    budget.recordUsage(
      { total_tokens: 20 },
      { purpose: 'intent' },
      env,
      statePath,
      path.join(tmp, 'j.jsonl')
    );
    let calls = 0;
    const res = await rerank.rerankCandidates({
      query: 'сложный',
      scoredPool: pool,
      ambiguous: true,
      env,
      chatFn: async () => {
        calls += 1;
        return { content: '{}', usage: { total_tokens: 1 } };
      },
      cache: cacheMod.createCache(),
      budgetPath: statePath,
      journalPath: path.join(tmp, 'j2.jsonl'),
    });
    assert.equal(calls, 0);
    assert.ok(res.skipped);
  });

  it('reserve: settle сверяет резерв с фактическим usage', () => {
    const env = { AI_DAILY_TOKEN_LIMIT: '1000' };
    const statePath = path.join(tmp, 'settle.json');
    const resv = budget.reserveTokens(400, env, statePath);
    assert.equal(resv.ok, true);
    assert.equal(resv.reserved, 400);
    assert.equal(budget.readState(statePath, env).used_tokens, 400);
    budget.settleTokens(
      400,
      { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      { purpose: 'rerank' },
      env,
      statePath,
      path.join(tmp, 'settle-j.jsonl')
    );
    assert.equal(budget.readState(statePath, env).used_tokens, 120);
  });

  it('параллельно: лимит 10000, два запроса по 7000 — оба не уходят провайдеру', async () => {
    const rows = mkRows(20);
    const { pool } = preselect.buildPreselectPool(rows, { categoryHint: 'jacket', poolSize: 20 });
    const env = {
      AI_ENABLED: 'true',
      AI_RERANK_ENABLED: 'true',
      AI_DAILY_TOKEN_LIMIT: '10000',
    };
    const statePath = path.join(tmp, 'par.json');
    let providerCalls = 0;

    // Форсируем оценку резерва через огромный system... нельзя.
    // Вместо этого: заранее резервируем так, что каждый вызов видит need≈7000 через
    // mock chatFn, который НЕ должен вызываться чаще одного раза — используем
    // прямой reserve в двух withLock-задачах, имитируя два параллельных rerank.
    const results = await Promise.all([
      budget.withLock(async () => {
        const r = budget.reserveTokens(7000, env, statePath);
        if (!r.ok) return { ok: false, reason: r.reason, went: false };
        providerCalls += 1;
        budget.settleTokens(
          7000,
          { total_tokens: 7000 },
          { purpose: 't1' },
          env,
          statePath,
          path.join(tmp, 'par-j.jsonl')
        );
        return { ok: true, went: true };
      }),
      budget.withLock(async () => {
        const r = budget.reserveTokens(7000, env, statePath);
        if (!r.ok) return { ok: false, reason: r.reason, went: false };
        providerCalls += 1;
        budget.settleTokens(
          7000,
          { total_tokens: 7000 },
          { purpose: 't2' },
          env,
          statePath,
          path.join(tmp, 'par-j.jsonl')
        );
        return { ok: true, went: true };
      }),
    ]);

    const went = results.filter((r) => r.went).length;
    assert.equal(went, 1);
    assert.equal(providerCalls, 1);
    assert.ok(results.some((r) => r.reason === 'insufficient_reserve'));

    // Через rerankCandidates: estimate принудительно 7000; лимит 10000.
    budget._resetLockForTests();
    const statePath2 = path.join(tmp, 'par2.json');
    let chatCalls = 0;
    const chatFn = async (messages) => {
      chatCalls += 1;
      const payload = parseWireFromUser(messages.find((m) => m.role === 'user').content);
      return {
        content: JSON.stringify({ order: payload.cands.map((c) => c.id) }),
        usage: { total_tokens: 7000, prompt_tokens: 6900, completion_tokens: 100 },
        model: 'mock',
      };
    };
    const origEstimate = budget.estimateCallBudget;
    budget.estimateCallBudget = () => 7000;
    try {
      const [r1, r2] = await Promise.all([
        rerank.rerankCandidates({
          query: 'сложный A',
          scoredPool: pool,
          ambiguous: true,
          env,
          chatFn,
          cache: cacheMod.createCache(),
          budgetPath: statePath2,
          journalPath: path.join(tmp, 'par2-j.jsonl'),
        }),
        rerank.rerankCandidates({
          query: 'сложный B',
          scoredPool: pool,
          ambiguous: true,
          env,
          chatFn,
          cache: cacheMod.createCache(),
          budgetPath: statePath2,
          journalPath: path.join(tmp, 'par2-j.jsonl'),
        }),
      ]);
      const aiOk = [r1, r2].filter((r) => r.source === 'ai').length;
      const blocked = [r1, r2].filter((r) => String(r.source).includes('budget')).length;
      assert.equal(aiOk, 1);
      assert.equal(blocked, 1);
      assert.equal(chatCalls, 1);
    } finally {
      budget.estimateCallBudget = origEstimate;
    }
  });

  it('простой запрос не зовёт rerank', async () => {
    const rows = mkRows(20);
    const { pool } = preselect.buildPreselectPool(rows, { categoryHint: 'jacket', poolSize: 20 });
    let calls = 0;
    const res = await rerank.rerankCandidates({
      query: 'куртка',
      scoredPool: pool,
      simple: true,
      env: {
        AI_ENABLED: 'true',
        AI_RERANK_ENABLED: 'true',
        AI_DAILY_TOKEN_LIMIT: '10000',
      },
      chatFn: async () => {
        calls += 1;
        throw new Error('no');
      },
      cache,
    });
    assert.equal(calls, 0);
    assert.equal(res.skipped, 'simple_query');
  });

  it('отдельный max_tokens для Rerank (не общий Intent)', () => {
    assert.equal(
      rerank.resolveRerankMaxTokens({ AI_RERANK_MAX_COMPLETION_TOKENS: '96' }),
      96
    );
    assert.equal(
      rerank.resolveRerankMaxTokens({
        AI_MAX_COMPLETION_TOKENS: '400',
        AI_RERANK_MAX_COMPLETION_TOKENS: '80',
      }),
      80
    );
    assert.equal(rerank.resolveRerankMaxTokens({}), rerank.DEFAULT_RERANK_MAX_TOKENS);
  });

  it('price_low не забивает need-критерии в preselect score', () => {
    const cheap = preselect.scoreRow(
      {
        id: 'cheap',
        title: 'Легкая куртка Demix',
        marketplace: 'S',
        price: 1000,
        currency: 'RUB',
        product_attrs: {
          attrs: {
            price: { value: 1000, source: 'price', confidence: 'explicit' },
            currency: { value: 'RUB', source: 'price', confidence: 'explicit' },
            season: { value: 'midseason', source: 'title', confidence: 'inferred' },
            insulation: { value: 'none', source: 'title', confidence: 'inferred' },
          },
        },
      },
      { categoryHint: 'jacket', criterionIds: ['warmest', 'price_low'] }
    );
    const warm = preselect.scoreRow(
      {
        id: 'warm',
        title: 'Пуховик зимний',
        marketplace: 'S',
        price: 8000,
        currency: 'RUB',
        product_attrs: {
          attrs: {
            price: { value: 8000, source: 'price', confidence: 'explicit' },
            currency: { value: 'RUB', source: 'price', confidence: 'explicit' },
            season: { value: 'winter', source: 'title', confidence: 'inferred' },
            insulation: { value: 'down', source: 'title', confidence: 'inferred' },
          },
        },
      },
      { categoryHint: 'jacket', criterionIds: ['warmest', 'price_low'] }
    );
    assert.ok(warm.score > cheap.score, 'тёплый дороже должен быть выше дешёвого без тепла');
    assert.ok(warm.hits >= 1);
  });

  it('hard warmest: score≤0 не проходит; джинсы-gate отсекает леггинсы', () => {
    const bridge = require('../lib/ai/preselect-bridge');
    const cold = {
      id: 'c',
      title: 'Легкая куртка',
      price: 1000,
      currency: 'RUB',
      product_attrs: {
        attrs: {
          season: { value: 'midseason', source: 'title', confidence: 'inferred' },
          insulation: { value: 'none', source: 'title', confidence: 'inferred' },
          price: { value: 1000, source: 'price', confidence: 'explicit' },
          currency: { value: 'RUB', source: 'price', confidence: 'explicit' },
        },
      },
    };
    assert.equal(bridge.passesHardCriteria(cold, ['warmest'], 'jacket'), false);
    assert.equal(bridge.passesQueryTitleGate({ title: 'Леггинсы спортивные' }, 'Джинсы с эластичностью'), false);
    assert.equal(bridge.passesQueryTitleGate({ title: 'Джинсы прямого кроя' }, 'Джинсы с эластичностью'), true);
  });

  it('reserve factor ≥1.25 страхует занижение chars/4', () => {
    const msgs = [{ content: 'abcd'.repeat(100) }]; // 400 chars → 100 tok @ /4
    const base = budget.estimatePromptTokens(msgs);
    assert.equal(base, 100);
    const need = budget.estimateCallBudget(msgs, 96, {});
    assert.equal(need, Math.ceil(100 * 1.25) + 96);
  });

  it('diversify: в pool 20 не один магазин при наличии альтернатив', () => {
    const rows = mkRows(150);
    const { pool } = preselect.buildPreselectPool(rows, {
      categoryHint: 'jacket',
      poolSize: 40,
      criterionIds: ['warmest', 'price_low'],
      maxPerShopInPool: 5,
    });
    const shops = new Set(pool.map((p) => p.shop));
    assert.ok(shops.size >= 2, 'ожидаются ≥2 магазина в diversified pool');
  });
});
