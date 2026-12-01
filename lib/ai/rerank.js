'use strict';

/**
 * Финальный AI-отбор (rerank) поверх программного preselect.
 * Default OFF: AI_RERANK_ENABLED=false. Только mock/live через chatFn.
 * Default 20 / max 30 кандидатов. Временные id c01–c30. Ответ: {"order":[...]}.
 * При сбое — порядок rules. Бюджет: reserve до вызова, settle по usage.
 */

const crypto = require('crypto');
const provider = require('./provider');
const budget = require('./budget');
const cacheMod = require('./cache');
const {
  toCompactCandidate,
  toRerankWireCandidate,
  tempIdForIndex,
} = require('./preselect');

const RERANK_PROMPT_VERSION = 2;
const RERANK_SYSTEM =
  'Ранжировщик VishFind. Только JSON {"order":["c01",...]}. ' +
  'Перестановка ТОЛЬКО из переданных id. Без причин, без новых id, без дублей. ' +
  'Не отменяй hard. unknown≠confirmed.';

const DEFAULT_AI_TOP = 20;
const MAX_AI_TOP = 30;
const DEFAULT_MAX_PER_SHOP = 2;
const DEFAULT_RERANK_MAX_TOKENS = 96;

function isAiRerankEnabled(env) {
  const e = env || process.env;
  if (!provider.isAiEnabled(e)) return false;
  const v = String(e.AI_RERANK_ENABLED || '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes' || v === 'on';
}

function resolveAiTop(n, env) {
  const e = env || process.env;
  const fromEnv = Number(e.AI_RERANK_TOP);
  const raw = n != null && n !== '' ? Number(n) : fromEnv;
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_AI_TOP;
  return Math.min(MAX_AI_TOP, Math.floor(raw));
}

function resolveRerankMaxTokens(env, opts) {
  if (opts && opts.max_tokens != null) {
    const o = Number(opts.max_tokens);
    if (Number.isFinite(o) && o > 0) return Math.min(512, Math.floor(o));
  }
  const e = env || process.env;
  const dedicated = Number(e.AI_RERANK_MAX_COMPLETION_TOKENS);
  if (Number.isFinite(dedicated) && dedicated > 0) {
    return Math.min(512, Math.floor(dedicated));
  }
  return DEFAULT_RERANK_MAX_TOKENS;
}

function compactFingerprint(compacts) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify(
        (compacts || []).map((c) => ({
          id: c.id,
          price: c.price,
          currency: c.currency,
          attrs: c.attrs,
        }))
      )
    )
    .digest('hex')
    .slice(0, 24);
}

function rerankCacheKey({ query, model, compacts }) {
  return cacheMod.cacheKey({
    purpose: 'rerank',
    q:
      cacheMod.normalizeQuery(query) +
      '|' +
      compactFingerprint(compacts) +
      '|rp' +
      RERANK_PROMPT_VERSION,
    model,
    criteriaSchemaVersion: cacheMod.CRITERIA_SCHEMA_VERSION,
    promptVersion: RERANK_PROMPT_VERSION,
  });
}

function parseRerankJson(content) {
  try {
    let s = String(content || '').trim();
    if (s.startsWith('```')) {
      s = s.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    }
    return JSON.parse(s);
  } catch (_) {
    return null;
  }
}

/**
 * Строит wire-кандидаты с временными id и карту temp→real.
 */
function buildTempMapping(scoredSlice, opts) {
  const toReal = {};
  const shopByTemp = {};
  const wire = [];
  const preferredAttrKeys = (opts && opts.preferredAttrKeys) || [];
  for (let i = 0; i < scoredSlice.length; i++) {
    const s = scoredSlice[i];
    const tid = tempIdForIndex(i);
    toReal[tid] = s.id;
    shopByTemp[tid] = s.shop;
    wire.push(
      toRerankWireCandidate(s, tid, {
        preferredAttrKeys,
        maxAttrs: 5,
      })
    );
  }
  return { wire, toReal, shopByTemp };
}

/**
 * Валидация ответа модели по временным id → реальные product id.
 * @returns {{ ordered_ids: string[], rejected: string[], order_temp: string[] }}
 */
function sanitizeRerankResult(raw, allowedTempIds, opts) {
  const allow = new Set((allowedTempIds || []).map(String));
  const maxPerShop = Number(opts && opts.maxPerShop) > 0 ? Number(opts.maxPerShop) : DEFAULT_MAX_PER_SHOP;
  const shopByTemp = (opts && opts.shopByTemp) || {};
  const toReal = (opts && opts.toReal) || {};
  const excludedReal = new Set(((opts && opts.excludeIds) || []).map(String));
  const orderedTemp = [];
  const rejected = [];
  const shopCount = {};
  const list = Array.isArray(raw && raw.order)
    ? raw.order
    : Array.isArray(raw && raw.ordered_ids)
      ? raw.ordered_ids
      : Array.isArray(raw && raw.ids)
        ? raw.ids
        : [];

  for (const idRaw of list) {
    const tid = String(idRaw || '');
    if (!tid) continue;
    if (!allow.has(tid)) {
      rejected.push(tid);
      continue;
    }
    const realId = toReal[tid];
    if (!realId || excludedReal.has(String(realId))) {
      rejected.push(tid);
      continue;
    }
    if (orderedTemp.includes(tid)) {
      rejected.push(tid);
      continue;
    }
    const shop = String(shopByTemp[tid] || 'unknown');
    if ((shopCount[shop] || 0) >= maxPerShop) {
      rejected.push(tid);
      continue;
    }
    shopCount[shop] = (shopCount[shop] || 0) + 1;
    orderedTemp.push(tid);
  }

  for (const tid of allow) {
    if (orderedTemp.includes(tid)) continue;
    const realId = toReal[tid];
    if (!realId || excludedReal.has(String(realId))) continue;
    const shop = String(shopByTemp[tid] || 'unknown');
    if ((shopCount[shop] || 0) >= maxPerShop) continue;
    shopCount[shop] = (shopCount[shop] || 0) + 1;
    orderedTemp.push(tid);
  }

  return {
    order_temp: orderedTemp,
    ordered_ids: orderedTemp.map((tid) => toReal[tid]).filter(Boolean),
    rejected,
  };
}

function shouldRerank(opts) {
  const o = opts || {};
  if (o.force === true) return { ok: true, reason: 'force' };
  if (o.simple === true) return { ok: false, reason: 'simple_query' };
  if (o.insufficient_data === true) return { ok: false, reason: 'insufficient_data' };
  if (o.ambiguous === false) return { ok: false, reason: 'not_ambiguous' };
  if (o.intentUnsupported === true) return { ok: false, reason: 'unsupported_intent' };
  if ((o.candidateCount || 0) < 3) return { ok: false, reason: 'too_few_candidates' };
  return { ok: true, reason: 'ambiguous' };
}

function buildRerankUserContent(query, wire, intent) {
  const need = {
    q: String(query || '').slice(0, 120),
  };
  if (intent && intent.category_id) need.cat = intent.category_id;
  if (intent && Array.isArray(intent.criterion_ids) && intent.criterion_ids.length) {
    need.crit = intent.criterion_ids.slice(0, 8);
  }
  return JSON.stringify({ need, cands: wire }) + '\nJSON:{"order":["c01",...]}';
}

/**
 * @param {{
 *   query: string,
 *   scoredPool: object[],
 *   intent?: object,
 *   excludeIds?: string[],
 *   aiTop?: number,
 *   maxPerShop?: number,
 *   preferredAttrKeys?: string[],
 *   env?: object,
 *   cache?: object,
 *   chatFn?: Function,
 *   budgetPath?: string,
 *   journalPath?: string,
 *   simple?: boolean,
 *   ambiguous?: boolean,
 *   insufficient_data?: boolean,
 *   force?: boolean,
 *   max_tokens?: number,
 *   useAi?: boolean,
 *   model?: string,
 * }} opts
 */
async function rerankCandidates(opts) {
  const options = opts || {};
  const env = options.env || process.env;
  const pool = Array.isArray(options.scoredPool) ? options.scoredPool : [];
  const aiTop = resolveAiTop(options.aiTop, env);
  const sliced = pool.slice(0, aiTop);
  const rulesOrder = sliced.map((s) => s.id);

  if (!isAiRerankEnabled(env) || options.useAi === false) {
    return {
      source: 'rules',
      ordered_ids: rulesOrder,
      reasons: {},
      ai_top: aiTop,
      skipped: 'rerank_disabled',
    };
  }

  const gate = shouldRerank({
    force: options.force,
    simple: options.simple,
    ambiguous: options.ambiguous,
    insufficient_data: options.insufficient_data,
    intentUnsupported: !!(options.intent && options.intent.unsupported),
    candidateCount: sliced.length,
  });
  if (!gate.ok) {
    return {
      source: 'rules',
      ordered_ids: rulesOrder,
      reasons: {},
      ai_top: aiTop,
      skipped: gate.reason,
    };
  }

  const preferredAttrKeys =
    options.preferredAttrKeys ||
    (options.intent && Array.isArray(options.intent.criterion_ids)
      ? options.intent.criterion_ids
      : []);

  const compacts = sliced.map(toCompactCandidate);
  const { wire, toReal, shopByTemp } = buildTempMapping(sliced, { preferredAttrKeys });
  const allowTemp = wire.map((w) => w.id);
  const model = String(options.model || provider.resolveModel()).trim();
  const mem = options.cache || cacheMod.defaultCache;
  const key = rerankCacheKey({ query: options.query, model, compacts });
  const cached = mem.get(key);
  if (cached) {
    return { ...cached, source: 'ai_cache', cached: true, ai_top: aiTop };
  }

  const maxOut = resolveRerankMaxTokens(env, options);
  const userContent = buildRerankUserContent(options.query, wire, options.intent);
  const messages = [
    { role: 'system', content: RERANK_SYSTEM },
    { role: 'user', content: userContent },
  ];
  const reserveNeed = budget.estimateCallBudget(messages, maxOut, env);

  try {
    return await budget.withLock(async () => {
      const cached2 = mem.get(key);
      if (cached2) {
        return { ...cached2, source: 'ai_cache', cached: true, ai_top: aiTop };
      }

      const resv = budget.reserveTokens(reserveNeed, env, options.budgetPath);
      if (!resv.ok) {
        return {
          source: 'rules_budget',
          ordered_ids: rulesOrder,
          reasons: {},
          ai_top: aiTop,
          skipped: resv.reason || 'budget',
          reserve_need: reserveNeed,
        };
      }

      const chatFn = options.chatFn || provider.chat;
      let res;
      try {
        res = await chatFn(messages, {
          env,
          enableThinking: false,
          max_tokens: maxOut,
          temperature: 0,
          response_format: { type: 'json_object' },
          model,
        });
      } catch (e) {
        try {
          budget.releaseTokens(resv.reserved, env, options.budgetPath);
        } catch (_) {
          /* ignore */
        }
        return {
          source: 'rules_ai_error',
          ordered_ids: rulesOrder,
          reasons: {},
          ai_top: aiTop,
          skipped: 'provider_error',
          ai_error: String((e && e.message) || e).slice(0, 180),
        };
      }

      try {
        budget.settleTokens(
          resv.reserved,
          res.usage,
          {
            purpose: 'rerank',
            model: res.model || model,
            enable_thinking: false,
            query_norm: cacheMod.normalizeQuery(options.query),
            cached_hit: false,
          },
          env,
          options.budgetPath,
          options.journalPath
        );
      } catch (be) {
        if (be && be.code === 'AI_BUDGET_EXCEEDED' && !be.recorded) {
          try {
            budget.releaseTokens(resv.reserved, env, options.budgetPath);
          } catch (_) {
            /* ignore */
          }
          return {
            source: 'rules_budget',
            ordered_ids: rulesOrder,
            reasons: {},
            ai_top: aiTop,
            skipped: 'budget_exceeded',
          };
        }
      }

      const raw = parseRerankJson(res.content);
      if (!raw) {
        return {
          source: 'rules_bad_json',
          ordered_ids: rulesOrder,
          reasons: {},
          ai_top: aiTop,
          skipped: 'bad_json',
          usage: res.usage,
          reserve_need: reserveNeed,
          max_tokens: maxOut,
        };
      }

      const sanitized = sanitizeRerankResult(raw, allowTemp, {
        maxPerShop: options.maxPerShop,
        shopByTemp,
        toReal,
        excludeIds: options.excludeIds,
      });
      const out = {
        source: 'ai',
        ordered_ids: sanitized.ordered_ids,
        order_temp: sanitized.order_temp,
        reasons: {},
        rejected: sanitized.rejected,
        ai_top: aiTop,
        usage: res.usage,
        cached: false,
        reserve_need: reserveNeed,
        max_tokens: maxOut,
      };
      mem.set(key, {
        source: 'ai',
        ordered_ids: out.ordered_ids,
        order_temp: out.order_temp,
        reasons: {},
        rejected: out.rejected,
      });
      return out;
    });
  } catch (e) {
    return {
      source: 'rules_ai_error',
      ordered_ids: rulesOrder,
      reasons: {},
      ai_top: aiTop,
      skipped: 'error',
      ai_error: String((e && e.message) || e).slice(0, 180),
    };
  }
}

module.exports = {
  RERANK_SYSTEM,
  RERANK_PROMPT_VERSION,
  DEFAULT_AI_TOP,
  MAX_AI_TOP,
  DEFAULT_RERANK_MAX_TOKENS,
  isAiRerankEnabled,
  resolveAiTop,
  resolveRerankMaxTokens,
  shouldRerank,
  sanitizeRerankResult,
  buildTempMapping,
  buildRerankUserContent,
  rerankCacheKey,
  compactFingerprint,
  parseRerankJson,
  rerankCandidates,
};
