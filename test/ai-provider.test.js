'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeBaseUrl,
  resolveModel,
  createClient,
  chat,
  isAiEnabled,
  isAiIntentEnabled,
  isAiVisionEnabled,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
} = require('../lib/ai/provider');

describe('lib/ai/provider', () => {
  it('normalizeBaseUrl strips chat/completions', () => {
    assert.equal(
      normalizeBaseUrl('https://api.timeweb.ai/v1/chat/completions'),
      'https://api.timeweb.ai/v1'
    );
    assert.equal(normalizeBaseUrl(''), DEFAULT_BASE_URL);
  });

  it('defaults model to dashscope/qwen3.5-flash', () => {
    const prev = process.env.AI_MODEL;
    const prevTw = process.env.TIMEWEB_AI_MODEL;
    delete process.env.AI_MODEL;
    delete process.env.TIMEWEB_AI_MODEL;
    try {
      assert.equal(resolveModel(), DEFAULT_MODEL);
      assert.equal(DEFAULT_MODEL, 'dashscope/qwen3.5-flash');
    } finally {
      if (prev !== undefined) process.env.AI_MODEL = prev;
      else delete process.env.AI_MODEL;
      if (prevTw !== undefined) process.env.TIMEWEB_AI_MODEL = prevTw;
      else delete process.env.TIMEWEB_AI_MODEL;
    }
  });

  it('isAiEnabled: false блокирует; true разрешает; default false', () => {
    assert.equal(isAiEnabled({ AI_ENABLED: 'false' }), false);
    assert.equal(isAiEnabled({ AI_ENABLED: 'true' }), true);
    assert.equal(isAiEnabled({ NODE_ENV: 'production' }), false);
    assert.equal(isAiEnabled({ NODE_ENV: 'development' }), false);
    assert.equal(isAiEnabled({}), false);
  });

  it('текстовый intent не включает Vision', () => {
    const env = { AI_ENABLED: 'true', AI_INTENT_ENABLED: 'true' };
    assert.equal(isAiIntentEnabled(env), true);
    assert.equal(isAiVisionEnabled(env), false);
    assert.equal(isAiVisionEnabled({ AI_ENABLED: 'true', AI_VISION_ENABLED: 'true' }), true);
    assert.equal(isAiIntentEnabled({ AI_ENABLED: 'false', AI_INTENT_ENABLED: 'true' }), false);
  });

  it('createClient requires AI_API_KEY', () => {
    const prevA = process.env.AI_API_KEY;
    const prevT = process.env.TIMEWEB_AI_API_KEY;
    const prevEn = process.env.AI_ENABLED;
    delete process.env.AI_API_KEY;
    delete process.env.TIMEWEB_AI_API_KEY;
    process.env.AI_ENABLED = 'true';
    try {
      assert.throws(() => createClient({}), (e) => e && e.code === 'AI_NO_KEY');
      const c = createClient({ apiKey: 'test-not-real' });
      assert.ok(c);
      assert.ok(String(c.baseURL || '').replace(/\/$/, '') === DEFAULT_BASE_URL);
    } finally {
      if (prevA !== undefined) process.env.AI_API_KEY = prevA;
      else delete process.env.AI_API_KEY;
      if (prevT !== undefined) process.env.TIMEWEB_AI_API_KEY = prevT;
      else delete process.env.TIMEWEB_AI_API_KEY;
      if (prevEn !== undefined) process.env.AI_ENABLED = prevEn;
      else delete process.env.AI_ENABLED;
    }
  });

  it('AI_ENABLED=false: createClient и chat не вызывают fetch', async () => {
    let fetchCalls = 0;
    const fetchImpl = async () => {
      fetchCalls += 1;
      return new Response('{}', { status: 200 });
    };
    assert.throws(
      () => createClient({ apiKey: 'x', fetchImpl, aiEnabled: false }),
      (e) => e && e.code === 'AI_DISABLED'
    );
    await assert.rejects(
      () =>
        chat([{ role: 'user', content: 'hi' }], {
          apiKey: 'x',
          fetchImpl,
          aiEnabled: false,
        }),
      (e) => e && e.code === 'AI_DISABLED'
    );
    assert.equal(fetchCalls, 0, 'fetch must not be called when AI_ENABLED=false');
  });

  it('chat default enableThinking=false передаёт enable_thinking:false', async () => {
    let body = null;
    const fetchImpl = async (_url, init) => {
      body = JSON.parse(String(init && init.body || '{}'));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'ok' } }],
          usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };
    const res = await chat([{ role: 'user', content: 'ping' }], {
      apiKey: 'test-not-real',
      fetchImpl,
      aiEnabled: true,
      max_tokens: 400,
    });
    assert.equal(body.enable_thinking, false);
    assert.equal(res.enable_thinking, false);
    assert.equal(res.usage.total_tokens, 4);
  });

  it('chat enableThinking=true передаёт enable_thinking:true', async () => {
    let body = null;
    const fetchImpl = async (_url, init) => {
      body = JSON.parse(String(init && init.body || '{}'));
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'ok' } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };
    const res = await chat([{ role: 'user', content: 'ping' }], {
      apiKey: 'test-not-real',
      fetchImpl,
      aiEnabled: true,
      enableThinking: true,
      max_tokens: 400,
    });
    assert.equal(body.enable_thinking, true);
    assert.equal(res.enable_thinking, true);
  });
});
