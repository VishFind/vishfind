'use strict';

/**
 * AI INTENT INTEGRATION — mock-only.
 * Платных/живых вызовов модели нет. Проверяет цепочку
 * parseQuery → resolveIntent → need-match и гейты флагов/бюджета/кэша.
 */

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { parseQuery } = require('../lib/parse-query');
const needMatch = require('../lib/need-match');
const intent = require('../lib/ai/intent');
const budget = require('../lib/ai/budget');
const cacheMod = require('../lib/ai/cache');
const provider = require('../lib/ai/provider');

function tmpBudget() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-intent-'));
  return {
    dir,
    statePath: path.join(dir, 'budget.json'),
    journalPath: path.join(dir, 'journal.jsonl'),
    cleanup() {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch (_) {
        /* ignore */
      }
    },
  };
}

function mockChat(payload, usage) {
  let calls = 0;
  const chatFn = async () => {
    calls += 1;
    const body = typeof payload === 'function' ? payload(calls) : payload;
    if (body && body.__error) {
      const e = new Error(body.__error.message || 'provider fail');
      e.code = body.__error.code || 'PROVIDER';
      throw e;
    }
    return {
      content: typeof body === 'string' ? body : JSON.stringify(body),
      usage: usage || {
        prompt_tokens: 20,
        completion_tokens: 10,
        total_tokens: 30,
        cached_tokens: 0,
      },
      enable_thinking: false,
      model: 'mock-model',
    };
  };
  chatFn.calls = () => calls;
  return chatFn;
}

const AI_ON = {
  AI_ENABLED: 'true',
  AI_INTENT_ENABLED: 'true',
  AI_VISION_ENABLED: 'false',
  AI_DAILY_TOKEN_LIMIT: '10000',
};

describe('AI intent integration (mock)', () => {
  let tmp;
  let cache;

  beforeEach(() => {
    tmp = tmpBudget();
    cache = cacheMod.createCache({ maxEntries: 50, ttlMs: 60_000 });
    budget._resetLockForTests();
  });

  afterEach(() => {
    tmp.cleanup();
  });

  it('простой запрос — ИИ не вызывается', async () => {
    const chatFn = mockChat({
      category_id: 'jacket',
      criterion_ids: ['warmest'],
      unsupported: false,
      reason: 'should not run',
    });
    const parsed = parseQuery('куртка', { movies: [], brands: [] });
    const res = await intent.resolveIntent('куртка', {
      parsed,
      useAi: true,
      env: AI_ON,
      chatFn,
      cache,
      budgetPath: tmp.statePath,
      journalPath: tmp.journalPath,
    });
    assert.equal(res.source, 'explicit_text');
    assert.equal(res.category_id, 'jacket');
    assert.equal(chatFn.calls(), 0);
  });

  it('сложный запрос — resolveIntent получает mock', async () => {
    const chatFn = mockChat({
      category_id: 'jacket',
      criterion_ids: ['warmest', 'price_low'],
      unsupported: false,
      reason: 'подарок на зиму',
    });
    const res = await intent.resolveIntent('что-то тёплое на зиму в подарок маме', {
      useAi: true,
      env: AI_ON,
      chatFn,
      cache,
      budgetPath: tmp.statePath,
      journalPath: tmp.journalPath,
      model: 'mock-model',
    });
    assert.equal(res.source, 'ai');
    assert.equal(res.category_id, 'jacket');
    assert.deepEqual(res.criterion_ids, ['warmest', 'price_low']);
    assert.equal(chatFn.calls(), 1);
    assert.ok(res.criteria.every((c) => c.origin === 'ai'));
  });

  it('явный бюджет сохраняется (AI не меняет parsed)', async () => {
    const parsed = parseQuery('куртка до 5000', { movies: [], brands: [] });
    const budgetMax = parsed.budget_max != null ? parsed.budget_max : parsed.budget;
    assert.ok(budgetMax != null && budgetMax <= 5000);

    const chatFn = mockChat({
      category_id: 'bag_accessory',
      criterion_ids: ['price_low'],
      unsupported: false,
      reason: 'ignore budget',
    });
    // Явная категория → AI не вызывается; бюджет всё равно не трогаем.
    await intent.resolveIntent('куртка до 5000', {
      parsed,
      useAi: true,
      env: AI_ON,
      chatFn,
      cache,
    });
    const after = parsed.budget_max != null ? parsed.budget_max : parsed.budget;
    assert.equal(after, budgetMax);
    assert.equal(chatFn.calls(), 0);

    // Сложный запрос с уже разобранным бюджетом в parsed — AI не должен мутировать объект.
    const ambiguous = {
      ...parsed,
      category: null,
      categories: [],
      search_phrase: 'что-то недорогое',
    };
    const before = { ...ambiguous };
    await intent.resolveIntent('что-то недорогое удобное', {
      parsed: ambiguous,
      useAi: true,
      env: AI_ON,
      chatFn,
      cache: cacheMod.createCache(),
      budgetPath: tmp.statePath,
      journalPath: tmp.journalPath,
      model: 'mock-model',
    });
    assert.equal(ambiguous.budget_max, before.budget_max);
    assert.equal(ambiguous.budget, before.budget);
  });

  it('manual > AI', async () => {
    const chatFn = mockChat({
      category_id: 'jacket',
      criterion_ids: ['warmest'],
      unsupported: false,
      reason: 'ai',
    });
    const res = await intent.resolveIntent('что угодно сложное', {
      manual: { category_id: 'shoes', criterion_ids: ['shoes_warm'], reason: 'hand' },
      useAi: true,
      env: AI_ON,
      chatFn,
      cache,
    });
    // Полный manual (category+criteria) блокирует AI; overlay поверх rules.
    assert.ok(/manual/.test(String(res.source)));
    assert.equal(res.category_id, 'shoes');
    assert.ok(res.criterion_ids.includes('shoes_warm'));
    assert.ok(res.criteria.some((c) => c.id === 'shoes_warm' && c.origin === 'manual'));
    assert.equal(chatFn.calls(), 0);
  });

  it('частичный manual не сбрасывает остальной разбор', async () => {
    const chatFn = mockChat({
      category_id: 'jacket',
      criterion_ids: ['warmest', 'price_low'],
      unsupported: false,
      reason: 'ai',
    });
    const tmp = tmpBudget();
    try {
      const res = await intent.resolveIntent('подарок минималисту без ярких вещей осенью', {
        manual: { criterion_ids: ['water_protect_jacket'], reason: 'user toggled one' },
        useAi: true,
        env: AI_ON,
        chatFn,
        cache: cacheMod.createCache({ max: 32 }),
        budgetPath: tmp.statePath,
        journalPath: tmp.journalPath,
      });
      assert.ok(res.criterion_ids.includes('water_protect_jacket'));
      assert.ok(
        res.criteria.some((c) => c.id === 'water_protect_jacket' && c.origin === 'manual')
      );
      assert.ok(res.criterion_ids.length >= 2, String(res.criterion_ids));
      assert.ok(chatFn.calls() >= 1, 'частичный manual не должен блокировать AI');
    } finally {
      tmp.cleanup();
    }
  });

  it('AI_DAILY_TOKEN_LIMIT=0 блокирует платный AI', async () => {
    const chatFn = mockChat({
      category_id: 'jacket',
      criterion_ids: ['warmest'],
      unsupported: false,
      reason: 'ai',
    });
    const res = await intent.resolveIntent('подарок минималисту без яркого', {
      useAi: true,
      env: { ...AI_ON, AI_DAILY_TOKEN_LIMIT: '0' },
      chatFn,
      cache: cacheMod.createCache({ max: 32 }),
    });
    assert.equal(chatFn.calls(), 0);
    assert.ok(/rules|budget|manual/.test(String(res.source)));
  });

  it('unsupported отклоняется', async () => {
    const chatFn = mockChat({
      category_id: null,
      criterion_ids: [],
      unsupported: true,
      reason: 'запрос вне каталога',
    });
    const res = await intent.resolveIntent('билеты на самолёт в марте', {
      useAi: true,
      env: AI_ON,
      chatFn,
      cache,
      budgetPath: tmp.statePath,
      journalPath: tmp.journalPath,
      model: 'mock-model',
    });
    assert.equal(res.unsupported, true);
    assert.equal(res.source, 'ai');
    const ranking = intent.intentToRanking(res);
    assert.equal(ranking.unsupported, true);
    assert.equal(ranking.criteria.length, 0);
  });

  it('unknown attr не становится confirmed', async () => {
    const raw = intent.sanitizeAiIntent({
      category_id: 'jacket',
      criterion_ids: ['not_a_real_criterion', 'also_fake'],
      unsupported: false,
      reason: 'x',
      confirmed: true,
      must: ['warmest'],
      hard: true,
    });
    assert.equal(raw.unsupported, true);
    assert.equal(raw.criterion_ids.length, 0);
    assert.equal(raw.soft_only, true);
    assert.ok(raw.criteria.every((c) => c.origin === 'ai'));
    assert.equal(Object.prototype.hasOwnProperty.call(raw, 'confirmed'), false);
  });

  it('bad JSON → fallback rules', async () => {
    const chatFn = mockChat('NOT JSON {{{');
    const res = await intent.resolveIntent('что-то подходящее на каждый день', {
      useAi: true,
      env: AI_ON,
      chatFn,
      cache,
      budgetPath: tmp.statePath,
      journalPath: tmp.journalPath,
      model: 'mock-model',
    });
    assert.match(res.source, /rules/);
    assert.equal(res.source, 'rules_bad_json');
    assert.equal(chatFn.calls(), 1);
  });

  it('provider error/timeout → поиск жив (need-match на rules)', async () => {
    const chatFn = mockChat({ __error: { message: 'timeout', code: 'ETIMEDOUT' } });
    const { intent: intentRes, ranking } = await intent.resolveIntentForSearch(
      'что-то удобное на выход',
      {
        useAi: true,
        env: AI_ON,
        chatFn,
        cache,
        budgetPath: tmp.statePath,
        journalPath: tmp.journalPath,
        model: 'mock-model',
      }
    );
    assert.match(intentRes.source, /rules/);
    assert.ok(ranking);
    const catalog = { items: [], fetched_at: new Date().toISOString(), marketplaces: {} };
    const parsed = parseQuery('куртка', { movies: [], brands: [] });
    const matched = needMatch.matchNeeds(catalog, parsed, {
      max: 5,
      raw_query: 'куртка',
      ranking,
    });
    assert.ok(matched);
    assert.ok(Array.isArray(matched.items));
    assert.equal(matched.items.length, 0);
  });

  it('повтор → cache hit', async () => {
    const chatFn = mockChat({
      category_id: 'bag_accessory',
      criterion_ids: ['natural_share_high'],
      unsupported: false,
      reason: 'ai',
    });
    const opts = {
      useAi: true,
      env: AI_ON,
      chatFn,
      cache,
      budgetPath: tmp.statePath,
      journalPath: tmp.journalPath,
      model: 'mock-model',
    };
    const a = await intent.resolveIntent('что-то удобное на каждый день', opts);
    const b = await intent.resolveIntent('Что-то  удобное   на каждый день', opts);
    assert.equal(a.source, 'ai');
    assert.equal(b.source, 'ai_cache');
    assert.equal(b.cached, true);
    assert.equal(chatFn.calls(), 1);
    assert.equal(cache.stats().hits, 1);
  });

  it('дневной лимит → AI off (fallback rules)', async () => {
    const env = { ...AI_ON, AI_DAILY_TOKEN_LIMIT: '30' };
    budget.recordUsage(
      { total_tokens: 30, prompt_tokens: 20, completion_tokens: 10 },
      { purpose: 'seed' },
      env,
      tmp.statePath,
      tmp.journalPath
    );
    const chatFn = mockChat({
      category_id: 'jacket',
      criterion_ids: ['warmest'],
      unsupported: false,
      reason: 'should not',
    });
    const res = await intent.resolveIntent('что-то тёплое и стильное', {
      useAi: true,
      env,
      chatFn,
      cache,
      budgetPath: tmp.statePath,
      journalPath: tmp.journalPath,
      model: 'mock-model',
    });
    assert.equal(res.source, 'rules_budget');
    assert.equal(chatFn.calls(), 0);
    // Персистентность: после «рестарта» (новый read) лимит всё ещё исчерпан
    const gate = budget.canSpend(env, tmp.statePath);
    assert.equal(gate.ok, false);
  });

  it('parallel не обходят budget', async () => {
    // Reserve = estimate*factor+max_out; фиксируем estimate, чтобы один вызов влезал, второй — нет.
    const env = {
      ...AI_ON,
      AI_DAILY_TOKEN_LIMIT: '100',
      AI_INTENT_MAX_COMPLETION_TOKENS: '20',
      AI_BUDGET_RESERVE_FACTOR: '1',
    };
    const origEstimate = budget.estimateCallBudget;
    budget.estimateCallBudget = () => 70;
    try {
      const chatFn = mockChat(
        {
          category_id: 'jacket',
          criterion_ids: ['warmest'],
          unsupported: false,
          reason: 'ai',
        },
        { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70, cached_tokens: 0 }
      );
      const q = 'что-то необычное для прогулок вечером';
      const mk = (c) =>
        intent.resolveIntent(q, {
          useAi: true,
          env,
          chatFn,
          cache: c,
          budgetPath: tmp.statePath,
          journalPath: tmp.journalPath,
          model: 'mock-model',
          max_tokens: 20,
        });
      const [a, b] = await Promise.all([
        mk(cacheMod.createCache()),
        mk(cacheMod.createCache()),
      ]);
      const sources = [a.source, b.source].sort();
      assert.ok(sources.includes('ai'), 'один вызов AI');
      assert.ok(
        sources.includes('rules_budget') || sources.some((s) => String(s).includes('budget')),
        'второй упирается в budget'
      );
      assert.equal(chatFn.calls(), 1);
      const st = budget.readState(tmp.statePath, env);
      assert.equal(st.used_tokens, 70);
    } finally {
      budget.estimateCallBudget = origEstimate;
    }
  });

  it('AI_ENABLED=false блокирует все платные (даже с AI_INTENT_ENABLED)', async () => {
    const chatFn = mockChat({
      category_id: 'jacket',
      criterion_ids: ['warmest'],
      unsupported: false,
      reason: 'no',
    });
    const res = await intent.resolveIntent('что-то удобное', {
      useAi: true,
      env: { AI_ENABLED: 'false', AI_INTENT_ENABLED: 'true', AI_VISION_ENABLED: 'true' },
      chatFn,
      cache,
      fetchImpl: async () => {
        throw new Error('fetch must not run');
      },
    });
    assert.match(res.source, /rules/);
    assert.equal(chatFn.calls(), 0);
    assert.equal(provider.isAiEnabled({ AI_ENABLED: 'false' }), false);
    assert.equal(
      provider.isAiIntentEnabled({ AI_ENABLED: 'false', AI_INTENT_ENABLED: 'true' }),
      false
    );
  });

  it('текстовый AI ≠ Vision', () => {
    const textOnly = { AI_ENABLED: 'true', AI_INTENT_ENABLED: 'true', AI_VISION_ENABLED: 'false' };
    assert.equal(provider.isAiIntentEnabled(textOnly), true);
    assert.equal(provider.isAiVisionEnabled(textOnly), false);

    const visionOnly = {
      AI_ENABLED: 'true',
      AI_INTENT_ENABLED: 'false',
      AI_VISION_ENABLED: 'true',
    };
    assert.equal(provider.isAiIntentEnabled(visionOnly), false);
    assert.equal(provider.isAiVisionEnabled(visionOnly), true);

    const bothOff = { AI_ENABLED: 'true' };
    assert.equal(provider.isAiIntentEnabled(bothOff), false);
    assert.equal(provider.isAiVisionEnabled(bothOff), false);
  });

  it('resolveIntentForSearch → need-match без второго механизма', async () => {
    const parsed = parseQuery('куртка', { movies: [], brands: [] });
    const { intent: intentRes, ranking } = await intent.resolveIntentForSearch('куртка', {
      parsed,
      useAi: true,
      env: AI_ON,
      chatFn: mockChat({ category_id: 'shoes', criterion_ids: ['shoes_warm'], unsupported: false, reason: 'no' }),
      cache,
    });
    assert.equal(intentRes.source, 'explicit_text');
    assert.equal(ranking.source, 'explicit_text');
    assert.ok(ranking.criteria.every((c) => c.origin === 'explicit'));

    const catalog = { items: [], fetched_at: new Date().toISOString(), marketplaces: {} };
    const matched = needMatch.matchNeeds(catalog, parsed, {
      ranking,
      raw_query: 'куртка',
      max: 5,
    });
    assert.equal(matched.ranking.source, 'explicit_text');
  });

  it('дневной бюджет переживает запись в файл (атомарно)', () => {
    const env = { AI_DAILY_TOKEN_LIMIT: '100' };
    budget.recordUsage(
      { total_tokens: 40 },
      { purpose: 't' },
      env,
      tmp.statePath,
      tmp.journalPath
    );
    const st = JSON.parse(fs.readFileSync(tmp.statePath, 'utf8'));
    assert.equal(st.used_tokens, 40);
    assert.equal(st.limit, 100);
    assert.ok(st.day);
    const status = budget.publicStatus(env, tmp.statePath);
    assert.equal(status.persistent, true);
    assert.equal(status.storage, 'file');
    assert.equal(status.used_tokens, 40);
  });
});

describe('AI flags defaults', () => {
  it('isAiEnabled default false без явного true', () => {
    assert.equal(provider.isAiEnabled({}), false);
    assert.equal(provider.isAiEnabled({ NODE_ENV: 'development' }), false);
    assert.equal(provider.isAiEnabled({ NODE_ENV: 'production' }), false);
    assert.equal(provider.isAiEnabled({ AI_ENABLED: 'true' }), true);
  });
});
