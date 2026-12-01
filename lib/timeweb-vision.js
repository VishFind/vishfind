'use strict';

/**
 * Timeweb AI Proxy — разбор фото через OpenAI-compatible SDK.
 * Ключ только на сервере. Без авто-переключения на Ollama.
 */

const OpenAI = require('openai');
const paidCallCounter = require('./paid-call-counter');
const {
  createClient,
  normalizeBaseUrl,
  DEFAULT_MODEL,
  isAiEnabled,
} = require('./timeweb-openai');
const provider = require('./ai/provider');

function toDataUrl(imageB64) {
  if (!imageB64) return null;
  const s = String(imageB64);
  if (/^data:image\/[\w+.-]+;base64,/i.test(s)) return s;
  let mime = 'image/jpeg';
  if (s.startsWith('iVBOR')) mime = 'image/png';
  else if (s.startsWith('R0lG')) mime = 'image/gif';
  else if (s.startsWith('UklG')) mime = 'image/webp';
  else if (s.startsWith('/9j/')) mime = 'image/jpeg';
  return `data:${mime};base64,${s}`;
}

function mapHttpError(status, bodyText) {
  const snippet = String(bodyText || '').slice(0, 200);
  const err = new Error(`Timeweb ${status}: ${snippet}`);
  err.status = status;
  if (status === 401 || status === 403) {
    err.code = 'TIMEWEB_AUTH';
    err.message = 'Timeweb: ошибка авторизации (проверьте TIMEWEB_AI_API_KEY)';
  } else if (status === 429) {
    err.code = 'TIMEWEB_RATE';
    err.message = 'Timeweb: превышен лимит запросов, повторите позже';
  } else if (status >= 500) {
    err.code = 'TIMEWEB_SERVICE';
    err.message = 'Timeweb: сервис временно недоступен';
  } else {
    err.code = 'TIMEWEB_HTTP';
  }
  return err;
}

function mapSdkError(e, timeoutMs, started, paidMeta) {
  const durationMs = Date.now() - started;

  if (
    (e && e.name === 'AbortError') ||
    (e && e.name === 'TimeoutError') ||
    (e instanceof OpenAI.APIConnectionTimeoutError) ||
    (e && e.code === 'ETIMEDOUT')
  ) {
    return Object.assign(new Error(`Модель не ответила за ${Math.round(timeoutMs / 1000)} с`), {
      name: 'TimeoutError',
      code: 'TIMEWEB_TIMEOUT',
      duration_ms: durationMs,
      paid: paidMeta,
    });
  }

  if (e && (e.code === 'TIMEWEB_NO_KEY' || e.code === 'TIMEWEB_NO_URL')) {
    if (!e.paid) e.paid = paidMeta;
    if (e.duration_ms == null) e.duration_ms = durationMs;
    return e;
  }

  const status = e && (e.status || e.statusCode);
  if (status) {
    const bodyText =
      (e.error && (typeof e.error === 'string' ? e.error : e.error.message || JSON.stringify(e.error))) ||
      e.message ||
      '';
    const err = mapHttpError(status, bodyText);
    err.provider_http_status = status;
    err.duration_ms = durationMs;
    err.paid = paidMeta;
    return err;
  }

  if (e && !e.paid) e.paid = paidMeta;
  if (e && e.duration_ms == null) e.duration_ms = durationMs;
  return e;
}

/**
 * @param {{
 *   url: string,
 *   apiKey: string,
 *   model: string,
 *   prompt: string,
 *   imageB64?: string|null,
 *   timeoutMs: number,
 *   fetchImpl?: typeof fetch,
 *   client?: import('openai').default,
 * }} opts
 * @returns {Promise<{ content: string, usage: object|null, raw: object }>}
 */
async function chatCompletion(opts) {
  const env = (opts && opts.env) || process.env;
  const visionOk =
    opts && opts.aiEnabled === true
      ? true
      : provider.isAiVisionEnabled
        ? provider.isAiVisionEnabled(env)
        : isAiEnabled(env);
  if (!visionOk) {
    const e = new Error('AI Vision выключен (AI_ENABLED/AI_VISION_ENABLED)');
    e.code = 'AI_DISABLED';
    e.name = 'ConfigError';
    throw e;
  }
  const apiKey = String((opts && opts.apiKey) || '').trim();
  if (!apiKey) {
    const e = new Error('TIMEWEB_AI_API_KEY не задан');
    e.code = 'TIMEWEB_NO_KEY';
    e.name = 'ConfigError';
    throw e;
  }
  const url = String((opts && opts.url) || '').trim();
  if (!url) {
    const e = new Error('TIMEWEB_AI_URL не задан');
    e.code = 'TIMEWEB_NO_URL';
    throw e;
  }
  const model = String((opts && opts.model) || DEFAULT_MODEL);
  const prompt = String((opts && opts.prompt) || '');
  const timeoutMs = Math.max(1000, Number(opts.timeoutMs) || 30000);
  const enableThinking = opts && opts.enableThinking === true;

  const imageB64 = opts && opts.imageB64 ? opts.imageB64 : null;
  let userContent;
  if (imageB64) {
    userContent = [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: toDataUrl(imageB64) } },
    ];
  } else {
    userContent = prompt;
  }

  // Счётчик этапа: каждый реальный HTTP (в т.ч. неуспешный) расходует слот.
  let paidMeta = null;
  try {
    paidMeta = paidCallCounter.beginCall(process.env);
  } catch (e) {
    if (e && e.code === 'PAID_CALL_LIMIT') throw e;
    throw e;
  }

  const client =
    (opts && opts.client) ||
    createClient({
      apiKey,
      baseURL: normalizeBaseUrl(url),
      timeoutMs,
      fetchImpl: opts && opts.fetchImpl,
      aiEnabled: true,
    });

  const started = Date.now();
  try {
    const raw = await client.chat.completions.create({
      model,
      messages: [{ role: 'user', content: userContent }],
      response_format: { type: 'json_object' },
      temperature: 0,
      // Qwen hybrid thinking: Node SDK top-level; default OFF для экономии.
      enable_thinking: enableThinking,
    });
    const durationMs = Date.now() - started;
    const content =
      raw &&
      raw.choices &&
      raw.choices[0] &&
      raw.choices[0].message &&
      raw.choices[0].message.content != null
        ? String(raw.choices[0].message.content)
        : '';
    const usage =
      raw && raw.usage && typeof raw.usage === 'object'
        ? provider.normalizeUsage(raw.usage)
        : provider.normalizeUsage(null);
    return {
      content,
      usage,
      raw,
      provider_http_status: 200,
      duration_ms: durationMs,
      paid: paidMeta,
      model,
      enable_thinking: enableThinking,
    };
  } catch (e) {
    throw mapSdkError(e, timeoutMs, started, paidMeta);
  }
}

module.exports = {
  chatCompletion,
  toDataUrl,
  mapHttpError,
};
