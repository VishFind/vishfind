'use strict';

/**
 * Клиент Timeweb AI Proxy (OpenAI-compatible).
 * Справка панели: baseURL https://api.timeweb.ai/v1, model dashscope/qwen3.5-flash.
 * Ключ только из env — не логировать и не коммитить.
 *
 * AI_ENABLED=false → ноль сетевых вызовов (createClient/chat бросают AI_DISABLED).
 * enable_thinking: у Qwen3.5 hybrid default ON; в Node SDK — top-level (доки Alibaba Model Studio).
 * У нас default enableThinking=false (экономия токенов/latency).
 */

const OpenAI = require('openai');

const DEFAULT_BASE_URL = 'https://api.timeweb.ai/v1';
const DEFAULT_MODEL = 'dashscope/qwen3.5-flash';

/**
 * Глобальный гейт. Default false (нужен явный AI_ENABLED=true).
 * @param {NodeJS.ProcessEnv|{AI_ENABLED?: string, NODE_ENV?: string}} [env]
 * @returns {boolean}
 */
function isAiEnabled(env) {
  const e = env || process.env;
  return String(e.AI_ENABLED == null ? '' : e.AI_ENABLED).toLowerCase() === 'true';
}

/**
 * Текстовый intent. Требует AI_ENABLED и AI_INTENT_ENABLED.
 * Включение текста само по себе не активирует Vision.
 */
function isAiIntentEnabled(env) {
  const e = env || process.env;
  if (!isAiEnabled(e)) return false;
  return String(e.AI_INTENT_ENABLED == null ? '' : e.AI_INTENT_ENABLED).toLowerCase() === 'true';
}

/**
 * Vision/фото. Требует AI_ENABLED и AI_VISION_ENABLED.
 */
function isAiVisionEnabled(env) {
  const e = env || process.env;
  if (!isAiEnabled(e)) return false;
  return String(e.AI_VISION_ENABLED == null ? '' : e.AI_VISION_ENABLED).toLowerCase() === 'true';
}

/**
 * Финальный AI-rerank. Требует AI_ENABLED и AI_RERANK_ENABLED.
 * Не включает Vision / Intent сам по себе.
 */
function isAiRerankEnabled(env) {
  const e = env || process.env;
  if (!isAiEnabled(e)) return false;
  return String(e.AI_RERANK_ENABLED == null ? '' : e.AI_RERANK_ENABLED).toLowerCase() === 'true';
}

function assertAiEnabled(env) {
  if (isAiEnabled(env)) return;
  const err = new Error('AI выключен (AI_ENABLED=false)');
  err.code = 'AI_DISABLED';
  err.name = 'ConfigError';
  throw err;
}

/**
 * @param {string} [url]
 * @returns {string}
 */
function normalizeBaseUrl(url) {
  let u = String(url || '')
    .trim()
    .replace(/\/+$/, '');
  if (!u) return DEFAULT_BASE_URL;
  u = u.replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
  return u || DEFAULT_BASE_URL;
}

/**
 * Предпочтительно AI_API_KEY; TIMEWEB_AI_API_KEY — совместимость с фото-путём.
 * @returns {string}
 */
function resolveApiKey() {
  return String(process.env.AI_API_KEY || process.env.TIMEWEB_AI_API_KEY || '').trim();
}

/**
 * @returns {string}
 */
function resolveBaseUrl() {
  return normalizeBaseUrl(
    process.env.AI_BASE_URL || process.env.TIMEWEB_AI_URL || DEFAULT_BASE_URL
  );
}

/**
 * @returns {string}
 */
function resolveModel() {
  return (
    String(process.env.AI_MODEL || process.env.TIMEWEB_AI_MODEL || DEFAULT_MODEL).trim() ||
    DEFAULT_MODEL
  );
}

/**
 * @param {{
 *   apiKey?: string,
 *   baseURL?: string,
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 *   aiEnabled?: boolean,
 *   env?: NodeJS.ProcessEnv,
 * }} [opts]
 * @returns {import('openai').default}
 */
function createClient(opts = {}) {
  const enabled =
    opts.aiEnabled != null ? !!opts.aiEnabled : isAiEnabled(opts.env || process.env);
  if (!enabled) {
    const err = new Error('AI выключен (AI_ENABLED=false)');
    err.code = 'AI_DISABLED';
    err.name = 'ConfigError';
    throw err;
  }

  const apiKey = String(opts.apiKey || resolveApiKey()).trim();
  if (!apiKey) {
    const e = new Error('AI_API_KEY не задан');
    e.code = 'AI_NO_KEY';
    e.name = 'ConfigError';
    throw e;
  }

  const clientOpts = {
    apiKey,
    baseURL: normalizeBaseUrl(opts.baseURL || resolveBaseUrl()),
    maxRetries: 0,
  };

  if (opts.timeoutMs != null) {
    clientOpts.timeout = Math.max(1000, Number(opts.timeoutMs) || 30000);
  }
  if (typeof opts.fetchImpl === 'function') {
    clientOpts.fetch = opts.fetchImpl;
  }

  return new OpenAI(clientOpts);
}

/**
 * @param {object} usage
 * @returns {{ prompt_tokens: number, completion_tokens: number, total_tokens: number, cached_tokens: number }}
 */
function normalizeUsage(usage) {
  const u = usage && typeof usage === 'object' ? usage : {};
  const prompt = Number(u.prompt_tokens) || 0;
  const completion = Number(u.completion_tokens) || 0;
  const total = Number(u.total_tokens) || prompt + completion;
  const cached =
    Number(
      (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) ||
        u.cached_tokens ||
        0
    ) || 0;
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: total,
    cached_tokens: cached,
  };
}

/**
 * Текстовый chat.completions.
 * @param {Array<{role: string, content: string|unknown}>} messages
 * @param {{
 *   model?: string,
 *   apiKey?: string,
 *   baseURL?: string,
 *   timeoutMs?: number,
 *   fetchImpl?: typeof fetch,
 *   aiEnabled?: boolean,
 *   env?: NodeJS.ProcessEnv,
 *   enableThinking?: boolean,
 *   max_tokens?: number,
 *   temperature?: number,
 *   response_format?: object,
 *   client?: import('openai').default,
 * }} [opts]
 * @returns {Promise<{ content: string, usage: object, raw: object, enable_thinking: boolean, model: string }>}
 */
async function chat(messages, opts = {}) {
  const enabled =
    opts.aiEnabled != null ? !!opts.aiEnabled : isAiEnabled(opts.env || process.env);
  if (!enabled) {
    const err = new Error('AI выключен (AI_ENABLED=false)');
    err.code = 'AI_DISABLED';
    err.name = 'ConfigError';
    throw err;
  }

  const client = opts.client || createClient(opts);
  const model = String(opts.model || resolveModel()).trim() || DEFAULT_MODEL;
  // Alibaba Model Studio / Qwen hybrid: Node SDK — top-level enable_thinking (не OpenAI-standard).
  const enableThinking = opts.enableThinking === true;
  const body = {
    model,
    messages,
    enable_thinking: enableThinking,
  };
  if (opts.max_tokens != null) body.max_tokens = Number(opts.max_tokens);
  if (opts.temperature != null) body.temperature = Number(opts.temperature);
  if (opts.response_format) body.response_format = opts.response_format;

  const response = await client.chat.completions.create(body);
  const content = String(response?.choices?.[0]?.message?.content ?? '');
  return {
    content,
    usage: normalizeUsage(response && response.usage),
    raw: response,
    enable_thinking: enableThinking,
    model,
  };
}

module.exports = {
  createClient,
  chat,
  isAiEnabled,
  isAiIntentEnabled,
  isAiVisionEnabled,
  isAiRerankEnabled,
  assertAiEnabled,
  normalizeBaseUrl,
  normalizeUsage,
  resolveApiKey,
  resolveBaseUrl,
  resolveModel,
  DEFAULT_BASE_URL,
  DEFAULT_MODEL,
};
