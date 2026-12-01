'use strict';

/**
 * Intent: критерии только из реестра product-understanding.
 * Приоритет: 1 manual → 2 explicit text → 3 AI interpretation → 4 photo.
 * Origin на критерии: explicit | manual | ai | photo.
 * При AI_DISABLED / AI_INTENT off / budget / unsupported / ошибках → откат на правила.
 * Не трогает жёсткий бюджет parsed и не повышает assumption → confirmed/must.
 */

const { CRITERIA, getCriterion } = require('../product-understanding/criteria');
const { categoryIdFromHint } = require('../product-understanding/schema');
const { fallbackNeedCriteria } = require('../need-criteria-ai');
const provider = require('./provider');
const budget = require('./budget');
const cacheMod = require('./cache');

const REGISTRY_IDS = Object.freeze(
  CRITERIA.filter((c) => c.enabled !== false).map((c) => c.id)
);

const CAT_LABELS = Object.freeze({
  jacket: 'куртка',
  jeans_pants: 'джинсы',
  shoes: 'обувь',
  bag_accessory: 'сумка',
});

const INTENT_JSON_SCHEMA = Object.freeze({
  name: 'vishfind_intent',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['category_id', 'criterion_ids', 'unsupported', 'reason'],
    properties: {
      category_id: {
        type: ['string', 'null'],
        description: 'jacket | jeans_pants | shoes | bag_accessory или null',
      },
      criterion_ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'Только id из реестра критериев',
      },
      weights: {
        type: 'object',
        additionalProperties: { type: 'number' },
        description: 'Опциональные веса 0.1–3 по id из реестра',
      },
      unsupported: { type: 'boolean' },
      reason: { type: 'string' },
    },
  },
});

function registrySet() {
  return new Set(REGISTRY_IDS);
}

function filterCriterionIds(ids) {
  const allow = registrySet();
  const out = [];
  const seen = new Set();
  for (const id of ids || []) {
    const s = String(id || '').trim();
    if (!s || !allow.has(s) || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function clampWeight(w) {
  const n = Number(w);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(3, Math.max(0.1, n));
}

function filterWeights(raw, ids) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  const allow = new Set(ids || []);
  for (const id of allow) {
    if (Object.prototype.hasOwnProperty.call(raw, id)) {
      out[id] = clampWeight(raw[id]);
    }
  }
  return out;
}

function originFromSource(source) {
  const s = String(source || '');
  if (s === 'manual') return 'manual';
  if (s === 'photo') return 'photo';
  if (s === 'ai' || s === 'ai_cache') return 'ai';
  if (s === 'explicit_text' || s === 'explicit' || s === 'rules') return 'explicit';
  if (s.startsWith('rules')) return 'explicit';
  return 'explicit';
}

function packCriteria(ids, origin, weights) {
  return (ids || []).map((id) => {
    const c = getCriterion(id);
    return {
      id,
      label: c ? c.label : id,
      weight: weights && weights[id] != null ? clampWeight(weights[id]) : 1,
      origin,
    };
  });
}

/**
 * Правила полностью поняли запрос: есть категория (или явный hint) и критерии.
 * Такие запросы не ходят в модель.
 */
function rulesFullyResolved(rules, query, parsed) {
  const explicitCat =
    categoryIdFromHint(query) ||
    (parsed && categoryIdFromHint(parsed.category)) ||
    (parsed && categoryIdFromHint(parsed.search_phrase));
  return !!(explicitCat && rules && rules.criterion_ids && rules.criterion_ids.length);
}

function rulesIntent(query, parsed) {
  const q = String(query || '').trim();
  const cat =
    categoryIdFromHint(q) ||
    categoryIdFromHint(parsed && parsed.category) ||
    categoryIdFromHint(parsed && parsed.search_phrase) ||
    null;
  const fb = fallbackNeedCriteria(q, parsed || {});
  // comfort ≠ stretch_jeans вне джинсов (smoke: кроссовки ошибочно тянули stretch_jeans).
  const map = {
    price: 'price_low',
    warmth: cat === 'shoes' ? 'shoes_warm' : 'warmest',
    material: 'natural_share_high',
    weather: cat === 'shoes' ? 'shoes_water' : 'water_protect_jacket',
    breathable: 'lightest',
    fit: 'high_rise',
    comfort: cat === 'jeans_pants' ? 'stretch_jeans' : null,
  };
  const ids = [];
  for (const c of fb.criteria || []) {
    const mapped = map[c.id] || (registrySet().has(c.id) ? c.id : null);
    if (mapped) ids.push(mapped);
  }
  if (cat === 'shoes') {
    ids.push('shoes_water', 'shoes_warm', 'price_low', 'natural_share_high');
  } else if (cat === 'bag_accessory') {
    ids.push('natural_share_high', 'price_low');
  } else if (cat === 'jacket') {
    ids.push('warmest', 'price_low');
  } else if (cat === 'jeans_pants') {
    ids.push('stretch_jeans', 'price_low');
  }
  const criterion_ids = filterCriterionIds(ids);
  const unsupported = !cat && criterion_ids.length === 0;
  const origin = 'explicit';
  return {
    source: 'rules',
    category_id: cat,
    criterion_ids,
    unsupported,
    reason: unsupported
      ? 'Правила не определили категорию/критерии'
      : 'Эвристика по тексту запроса',
    criteria: packCriteria(criterion_ids, origin, null),
    weights: {},
  };
}

function parseAiJson(content) {
  try {
    return JSON.parse(String(content || ''));
  } catch (_) {
    const m = String(content || '').match(/\{[\s\S]*\}/);
    if (m) {
      try {
        return JSON.parse(m[0]);
      } catch (__) {
        return null;
      }
    }
    return null;
  }
}

function sanitizeAiIntent(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  let category_id = r.category_id == null || r.category_id === '' ? null : String(r.category_id);
  const allowedCats = new Set(['jacket', 'jeans_pants', 'shoes', 'bag_accessory']);
  if (category_id && !allowedCats.has(category_id)) category_id = null;
  const criterion_ids = filterCriterionIds(r.criterion_ids);
  const weights = filterWeights(r.weights, criterion_ids);
  let unsupported = r.unsupported === true;
  if (!criterion_ids.length && !category_id) unsupported = true;
  // id вне реестра и после фильтра пусто — unsupported (не confirmed)
  if (Array.isArray(r.criterion_ids) && r.criterion_ids.length && !criterion_ids.length) {
    unsupported = true;
  }
  // Поля вроде confirmed / must / hard из модели игнорируются — AI не повышает уверенность.
  return {
    source: 'ai',
    category_id,
    criterion_ids,
    unsupported,
    reason: String(r.reason || (unsupported ? 'unsupported' : 'ai')).slice(0, 240),
    criteria: packCriteria(criterion_ids, 'ai', weights),
    weights,
    // AI assumptions никогда не auto-must/hard
    soft_only: true,
  };
}

/**
 * Intent → ranking для need-match (без второго поискового механизма).
 * AI criteria — soft (origin=ai), не must/hard в buildNeedModel.
 */
function intentToRanking(intent) {
  const it = intent && typeof intent === 'object' ? intent : {};
  const origin = originFromSource(it.source);
  const ids = Array.isArray(it.criterion_ids) ? it.criterion_ids : [];
  const weights = it.weights || {};
  const criteria =
    Array.isArray(it.criteria) && it.criteria.length
      ? it.criteria.map((c) => ({
          id: c.id,
          label: c.label || c.id,
          weight: clampWeight(c.weight),
          origin: c.origin || origin,
        }))
      : packCriteria(ids, origin, weights);

  const focus =
    (it.category_id && CAT_LABELS[it.category_id]) ||
    it.focus_category ||
    null;

  return {
    source: it.source || 'rules',
    external: origin === 'ai',
    focus_category: focus,
    criteria: criteria.slice(0, 5),
    boost_terms: Array.isArray(it.boost_terms) ? it.boost_terms : [],
    penalize_terms: Array.isArray(it.penalize_terms) ? it.penalize_terms : [],
    unsupported: it.unsupported === true,
    soft_only: it.soft_only === true || origin === 'ai',
    intent_meta: {
      source: it.source || 'rules',
      category_id: it.category_id || null,
      criterion_ids: ids.slice(),
      unsupported: it.unsupported === true,
      reason: it.reason || null,
      cached: !!it.cached,
    },
  };
}

function resolveMaxTokens(env, opts) {
  if (opts && opts.max_tokens != null) {
    const o = Number(opts.max_tokens);
    if (Number.isFinite(o) && o > 0) return Math.min(4000, Math.floor(o));
  }
  const e = env || process.env;
  const intentDedicated = Number(e.AI_INTENT_MAX_COMPLETION_TOKENS);
  if (Number.isFinite(intentDedicated) && intentDedicated > 0) {
    return Math.min(4000, Math.floor(intentDedicated));
  }
  const n = Number(e.AI_MAX_COMPLETION_TOKENS);
  if (Number.isFinite(n) && n > 0) return Math.min(4000, Math.floor(n));
  return 400;
}

function resolveMaxPromptTokens(env) {
  const n = Number((env || process.env).AI_MAX_PROMPT_TOKENS);
  if (Number.isFinite(n) && n > 0) return Math.floor(n);
  return 2000;
}

/** Грубая оценка токенов (~4 символа) — без сети. */
function estimatePromptTokens(messages) {
  return budget.estimatePromptTokens(messages);
}

/**
 * @param {string} query
 * @param {{
 *   parsed?: object,
 *   manual?: object,
 *   photoIntent?: object,
 *   useAi?: boolean,
 *   cache?: ReturnType<typeof cacheMod.createCache>,
 *   chatFn?: typeof provider.chat,
 *   env?: NodeJS.ProcessEnv,
 *   budgetPath?: string,
 *   journalPath?: string,
 *   enableThinking?: boolean,
 *   max_tokens?: number,
 *   model?: string,
 *   fetchImpl?: Function,
 *   apiKey?: string,
 *   baseURL?: string,
 *   client?: object,
 * }} [opts]
 */
/**
 * Наложить manual поверх базового intent: ручные id/category/weights побеждают,
 * остальные критерии из rules/AI/photo сохраняются.
 */
function applyManualOverlay(base, manual) {
  if (!manual || typeof manual !== 'object') return base;
  const mIds = filterCriterionIds(manual.criterion_ids);
  const baseIds = filterCriterionIds(base && base.criterion_ids);
  const kept = baseIds.filter((id) => !mIds.includes(id));
  const criterion_ids = mIds.concat(kept);
  const baseWeights =
    base && base.weights && typeof base.weights === 'object' ? { ...base.weights } : {};
  for (const id of mIds) delete baseWeights[id];
  const mWeights = filterWeights(manual.weights, mIds.length ? mIds : criterion_ids);
  const weights = Object.assign({}, baseWeights, mWeights);
  const baseCrit = ((base && base.criteria) || []).filter((c) => c && !mIds.includes(c.id));
  const manualCrit = packCriteria(mIds, 'manual', mWeights);
  const category_id =
    manual.category_id != null && String(manual.category_id).trim()
      ? String(manual.category_id).trim()
      : (base && base.category_id) || null;
  const touched = !!(mIds.length || (manual.category_id != null && String(manual.category_id).trim()));
  return {
    ...base,
    source: touched ? (base && base.source === 'ai' ? 'manual_over_ai' : 'manual_merged') : (base && base.source) || 'manual',
    category_id,
    criterion_ids,
    criteria: manualCrit.concat(baseCrit),
    weights,
    unsupported: manual.unsupported === true && !criterion_ids.length,
    reason: touched
      ? (manual.reason || 'Ручная правка (поверх остального разбора)')
      : (base && base.reason) || 'Ручная правка',
    soft_only: false,
    manual_overlay: touched,
  };
}

function manualBlocksAi(manual) {
  if (!manual || typeof manual !== 'object') return false;
  // Полный ручной каркас категории+критериев — без платного AI.
  return !!(
    manual.category_id &&
    String(manual.category_id).trim() &&
    filterCriterionIds(manual.criterion_ids).length
  );
}

async function resolveIntent(query, opts) {
  const options = opts || {};
  const env = options.env || process.env;
  const q = String(query || '').trim();
  const manual = options.manual && typeof options.manual === 'object' ? options.manual : null;

  // 2) Явный текст / правила (всегда бесплатно; manual наложим в конце)
  const rules = rulesIntent(q, options.parsed);
  let base = null;
  if (rulesFullyResolved(rules, q, options.parsed)) {
    const explicitCat =
      categoryIdFromHint(q) ||
      (options.parsed && categoryIdFromHint(options.parsed.category)) ||
      rules.category_id;
    base = {
      ...rules,
      source: 'explicit_text',
      category_id: explicitCat || rules.category_id,
      criteria: packCriteria(rules.criterion_ids, 'explicit', null),
    };
  }

  // 3) ИИ (только если флаги + budget; в тестах — mock chatFn)
  // Не зовём модель, если manual уже задал category+criteria (экономия) или base готов.
  const wantAi =
    !base &&
    !manualBlocksAi(manual) &&
    options.useAi !== false &&
    provider.isAiIntentEnabled(env);
  if (wantAi) {
    const mem = options.cache || cacheMod.defaultCache;
    const model = String(options.model || provider.resolveModel()).trim();
    const qn = cacheMod.normalizeQuery(q);
    const key = cacheMod.cacheKey({
      purpose: 'intent',
      q: qn,
      model,
      criteriaSchemaVersion: cacheMod.CRITERIA_SCHEMA_VERSION,
      promptVersion: cacheMod.CACHE_VERSION,
    });
    const cached = mem.get(key);
    if (cached) {
      base = {
        ...cached,
        source: cached.source === 'ai' ? 'ai_cache' : cached.source || 'ai_cache',
        cached: true,
        criteria: packCriteria(cached.criterion_ids, 'ai', cached.weights || null),
      };
    } else {
      try {
        base = await budget.withLock(async () => {
          const cached2 = mem.get(key);
          if (cached2) {
            return {
              ...cached2,
              source: 'ai_cache',
              cached: true,
              criteria: packCriteria(cached2.criterion_ids, 'ai', cached2.weights || null),
            };
          }

          const registryList = REGISTRY_IDS.join(', ');
          const userContent =
            'Запрос пользователя: «' +
            q +
            '»\nРеестр criterion_ids: ' +
            registryList +
            '\nВерни JSON: category_id, criterion_ids (подмножество реестра), unsupported, reason.' +
            '\nНе меняй бюджет. Не подтверждай неизвестные атрибуты. Не выбирай товары.';
          const messages = cacheMod.buildCachedMessages(userContent);
          const promptTokens = estimatePromptTokens(messages);
          if (promptTokens > resolveMaxPromptTokens(env)) {
            return {
              ...rules,
              source: 'rules_prompt_limit',
              reason: 'Слишком большой prompt — откат на правила',
            };
          }

          const maxOut = resolveMaxTokens(env, options);
          const reserveNeed = budget.estimateCallBudget(messages, maxOut, env);
          let resv;
          try {
            resv = budget.reserveTokens(reserveNeed, env, options.budgetPath);
          } catch (e) {
            return {
              ...rules,
              source: 'rules_budget_storage',
              reason: 'Хранилище бюджета недоступно — откат на правила',
            };
          }
          if (!resv.ok) {
            const reason =
              resv.reason === 'storage_unavailable'
                ? 'Хранилище бюджета недоступно — откат на правила'
                : resv.reason === 'no_positive_daily_limit'
                  ? 'Нет положительного AI_DAILY_TOKEN_LIMIT — AI выключен, откат на правила'
                  : resv.reason === 'insufficient_reserve'
                    ? 'Недостаточно бюджета для резерва — откат на правила'
                    : 'Дневной лимит токенов — откат на правила';
            return { ...rules, source: 'rules_budget', reason };
          }

          const chatFn = options.chatFn || provider.chat;
          let res;
          try {
            res = await chatFn(messages, {
              env,
              enableThinking: options.enableThinking === true,
              max_tokens: maxOut,
              temperature: 0,
              response_format: { type: 'json_object' },
              fetchImpl: options.fetchImpl,
              apiKey: options.apiKey,
              baseURL: options.baseURL,
              model,
              client: options.client,
            });
          } catch (e) {
            try {
              budget.releaseTokens(resv.reserved, env, options.budgetPath);
            } catch (_) {
              /* ignore */
            }
            if (e && e.code === 'AI_DISABLED') {
              return { ...rules, source: 'rules_ai_disabled', reason: 'AI_ENABLED=false' };
            }
            const detail = String((e && e.message) || e || '').slice(0, 180);
            return {
              ...rules,
              source: 'rules_ai_error',
              reason: 'AI ошибка/таймаут — откат на правила',
              ai_error: detail,
            };
          }

          try {
            budget.settleTokens(
              resv.reserved,
              res.usage,
              {
                purpose: 'intent',
                model: res.model || model,
                enable_thinking: res.enable_thinking,
                query_norm: qn,
                cached_hit: false,
              },
              env,
              options.budgetPath,
              options.journalPath
            );
          } catch (be) {
            if (be && be.code === 'AI_BUDGET_STORAGE') {
              try {
                budget.releaseTokens(resv.reserved, env, options.budgetPath);
              } catch (_) {
                /* ignore */
              }
              return {
                ...rules,
                source: 'rules_budget_storage',
                reason: 'Хранилище бюджета недоступно — откат на правила',
              };
            }
            if (be && be.code === 'AI_BUDGET_EXCEEDED' && be.recorded) {
              /* вызов уже учтён — продолжаем разобрать ответ */
            } else if (be && be.code === 'AI_BUDGET_EXCEEDED') {
              try {
                budget.releaseTokens(resv.reserved, env, options.budgetPath);
              } catch (_) {
                /* ignore */
              }
              return { ...rules, source: 'rules_budget', reason: be.message };
            } else {
              throw be;
            }
          }

          const rawJson = parseAiJson(res.content);
          if (!rawJson) {
            return {
              ...rules,
              source: 'rules_bad_json',
              reason: 'Некорректный JSON от модели — откат на правила',
              usage: res.usage,
            };
          }
          const parsedAi = sanitizeAiIntent(rawJson);
          mem.set(key, parsedAi);
          return { ...parsedAi, usage: res.usage, cached: false };
        });
      } catch (e) {
        if (e && e.code === 'AI_DISABLED') {
          base = { ...rules, source: 'rules_ai_disabled', reason: 'AI_ENABLED=false' };
        } else {
          base = { ...rules, source: 'rules_ai_error', reason: 'AI ошибка — откат на правила' };
        }
      }
    }
  }

  // 4) Фото (ниже AI по приоритету; только если ещё нет base)
  if (!base && options.photoIntent && typeof options.photoIntent === 'object') {
    const criterion_ids = filterCriterionIds(options.photoIntent.criterion_ids);
    const weights = filterWeights(options.photoIntent.weights, criterion_ids);
    base = {
      source: 'photo',
      category_id: options.photoIntent.category_id || null,
      criterion_ids,
      unsupported: options.photoIntent.unsupported === true && !criterion_ids.length,
      reason: options.photoIntent.reason || 'Из фото',
      criteria: packCriteria(criterion_ids, 'photo', weights),
      weights,
      soft_only: true,
    };
  }

  if (!base) base = rules;
  // 1) Manual overlay — всегда поверх, без отбрасывания остального разбора
  return applyManualOverlay(base, manual);
}

/**
 * Удобная обёртка для /api/search: intent + ranking для need-match.
 */
async function resolveIntentForSearch(query, opts) {
  const intent = await resolveIntent(query, opts);
  const ranking = intentToRanking(intent);
  return { intent, ranking };
}

module.exports = {
  REGISTRY_IDS,
  INTENT_JSON_SCHEMA,
  CAT_LABELS,
  rulesIntent,
  rulesFullyResolved,
  sanitizeAiIntent,
  filterCriterionIds,
  originFromSource,
  intentToRanking,
  applyManualOverlay,
  manualBlocksAi,
  resolveIntent,
  resolveIntentForSearch,
  parseAiJson,
};
