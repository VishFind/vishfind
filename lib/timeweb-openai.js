'use strict';

/**
 * OpenAI SDK client для Timeweb AI Proxy.
 * baseURL = https://api.timeweb.ai/v1 (SDK сам добавит /chat/completions).
 * Ключ только из аргументов/env вызывающего кода — сюда не логируем.
 */

/** @deprecated Используй lib/ai/provider.js — тонкая обёртка для фото-пути. */
const provider = require('./ai/provider');

function createClient(opts) {
  try {
    return provider.createClient(opts || {});
  } catch (e) {
    if (e && e.code === 'AI_DISABLED') throw e;
    if (e && e.code === 'AI_NO_KEY') {
      const err = new Error('TIMEWEB_AI_API_KEY не задан');
      err.code = 'TIMEWEB_NO_KEY';
      err.name = 'ConfigError';
      throw err;
    }
    throw e;
  }
}

module.exports = {
  createClient,
  isAiEnabled: provider.isAiEnabled,
  normalizeBaseUrl: provider.normalizeBaseUrl,
  DEFAULT_BASE_URL: provider.DEFAULT_BASE_URL,
  DEFAULT_MODEL: provider.DEFAULT_MODEL,
};
