'use strict';

/**
 * Кэш AI-ответов по нормализованному запросу.
 * Ключ: версия схемы критериев + модель + system prompt + нормализованный запрос.
 * Постоянная system instruction всегда первая и неизменная — для input cache провайдера.
 */

const crypto = require('crypto');
const { CRITERIA } = require('../product-understanding/criteria');

/** Не менять текст без смены CACHE_VERSION — иначе ломается prefix-cache. */
const CACHE_VERSION = 1;
const SYSTEM_INSTRUCTION =
  'Ты классификатор товарного намерения VishFind. Отвечай только JSON по схеме. ' +
  'Критерии бери только из переданного реестра id. Если запрос вне каталога или критерии неизвестны — unsupported=true. ' +
  'Не выдумывай товары, цены и признаки фида. ' +
  'Не меняй жёсткий бюджет пользователя и не подтверждай неизвестные атрибуты. ' +
  'Assumption не делай must/hard.';

/** Отпечаток реестра номинаций — смена id в CRITERIA инвалидирует кэш. */
const CRITERIA_SCHEMA_VERSION = crypto
  .createHash('sha256')
  .update(
    CRITERIA.filter((c) => c.enabled !== false)
      .map((c) => c.id)
      .sort()
      .join('|')
  )
  .digest('hex')
  .slice(0, 16);

function normalizeQuery(q) {
  return String(q || '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * @param {{
 *   purpose?: string,
 *   q?: string,
 *   model?: string,
 *   criteriaSchemaVersion?: string,
 *   promptVersion?: number,
 * }} parts
 */
function cacheKey(parts) {
  const p = parts || {};
  const payload = JSON.stringify({
    v: CACHE_VERSION,
    criteria_schema: p.criteriaSchemaVersion || CRITERIA_SCHEMA_VERSION,
    model: String(p.model || ''),
    prompt_v: p.promptVersion != null ? p.promptVersion : CACHE_VERSION,
    system: SYSTEM_INSTRUCTION,
    purpose: p.purpose || 'intent',
    q: p.q || '',
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function createCache(opts) {
  const options = opts || {};
  const maxEntries = Math.max(1, Number(options.maxEntries) || 500);
  const ttlMs = Math.max(0, Number(options.ttlMs) || 24 * 60 * 60 * 1000);
  /** @type {Map<string, { value: any, at: number }>} */
  const store = new Map();
  let hits = 0;
  let misses = 0;

  function get(key) {
    const row = store.get(key);
    if (!row) {
      misses += 1;
      return null;
    }
    if (ttlMs && Date.now() - row.at > ttlMs) {
      store.delete(key);
      misses += 1;
      return null;
    }
    // LRU touch
    store.delete(key);
    store.set(key, row);
    hits += 1;
    return row.value;
  }

  function set(key, value) {
    if (store.has(key)) store.delete(key);
    store.set(key, { value, at: Date.now() });
    while (store.size > maxEntries) {
      const oldest = store.keys().next().value;
      store.delete(oldest);
    }
  }

  function stats() {
    return { hits, misses, size: store.size, maxEntries, ttlMs };
  }

  function clear() {
    store.clear();
    hits = 0;
    misses = 0;
  }

  return { get, set, stats, clear, normalizeQuery, cacheKey };
}

/**
 * Сообщения с неизменным system первым.
 * @param {string} userContent
 * @param {Array<{role:string,content:string}>} [extra]
 */
function buildCachedMessages(userContent, extra) {
  const messages = [{ role: 'system', content: SYSTEM_INSTRUCTION }];
  for (const m of extra || []) {
    if (!m || m.role === 'system') continue; // system только один, первый
    messages.push({ role: m.role, content: m.content });
  }
  messages.push({ role: 'user', content: String(userContent || '') });
  return messages;
}

const defaultCache = createCache();

module.exports = {
  CACHE_VERSION,
  CRITERIA_SCHEMA_VERSION,
  SYSTEM_INSTRUCTION,
  normalizeQuery,
  cacheKey,
  createCache,
  buildCachedMessages,
  defaultCache,
};
