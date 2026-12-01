'use strict';

/**
 * Партнёрский поисковый контур:
 * intent(ranking) → hard/preselect → optional rerank → validate → UI cards.
 * need-match даёт объяснения/бейджи; после успешного Rerank порядок не пересортировывается.
 */

const needMatch = require('../need-match');
const {
  sanitizePublicOffers,
  toPublicOffer,
  marketplaceLastSuccessAt,
} = require('../takprodam-catalog');
const { extractProductAttrs } = require('../product-understanding/extract');
const { buildFilteredPreselect } = require('./preselect-bridge');
const rerank = require('./rerank');
const provider = require('./provider');

const FINAL_MAX = 5;
const FINAL_MAX_PER_SHOP = 2;

/** Hard — только обязательные need-критерии, не price и не «мягкий» natural_share. */
const HARD_ALLOW = new Set([
  'warmest',
  'shoes_water',
  'shoes_warm',
  'stretch_jeans',
  'water_protect_jacket',
  'high_rise',
  'lightest',
  'midseason',
  'pants_warm',
]);

function hardIdsFromRanking(ranking, intent) {
  const ids = [];
  const push = (id) => {
    if (!id || id === 'price_low' || id === 'natural_share_high') return;
    if (!HARD_ALLOW.has(id)) return;
    if (!ids.includes(id)) ids.push(id);
  };
  if (intent && Array.isArray(intent.criterion_ids)) {
    for (const id of intent.criterion_ids) push(id);
  }
  if (ranking && Array.isArray(ranking.criteria)) {
    for (const c of ranking.criteria) {
      if (c && c.id) push(c.id);
    }
  }
  return ids.slice(0, 4);
}

function rankIdsFromRanking(ranking, intent) {
  const hard = hardIdsFromRanking(ranking, intent);
  const out = hard.slice();
  if (!out.includes('price_low')) out.push('price_low');
  if (ranking && Array.isArray(ranking.criteria)) {
    for (const c of ranking.criteria) {
      if (c && c.id && !out.includes(c.id)) out.push(c.id);
    }
  }
  return out.slice(0, 8);
}

function attrFingerprint(scored) {
  const a = scored.known_attrs || {};
  const parts = [];
  for (const k of ['insulation', 'season', 'water_protect', 'stretch', 'rise', 'material']) {
    if (a[k] && a[k].confidence !== 'unknown' && a[k].value != null) {
      parts.push(k + '=' + JSON.stringify(a[k].value));
    }
  }
  return parts.join(';');
}

/**
 * Rerank имеет смысл, если среди кандидатов есть содержательные различия attrs/shop.
 */
function shouldAttemptRerank(poolSlice, opts) {
  const o = opts || {};
  if (o.force === true) return { ok: true, reason: 'force' };
  if (o.simple === true) return { ok: false, reason: 'simple_query' };
  if ((poolSlice || []).length < 5) return { ok: false, reason: 'too_few' };
  const shops = new Set();
  const fps = new Set();
  for (const s of poolSlice) {
    shops.add(String(s.shop || ''));
    fps.add(attrFingerprint(s));
  }
  if (shops.size < 2 && fps.size < 2) {
    return { ok: false, reason: 'homogeneous_pool' };
  }
  return { ok: true, reason: 'diverse_enough' };
}

function applyShopCap(orderedScored, maxPerShop, maxItems) {
  const shopCount = Object.create(null);
  const out = [];
  for (const s of orderedScored || []) {
    if (out.length >= maxItems) break;
    const shop = String(s.shop || 'unknown');
    if ((shopCount[shop] || 0) >= maxPerShop) continue;
    shopCount[shop] = (shopCount[shop] || 0) + 1;
    out.push(s);
  }
  return out;
}

function scoredToPublicItem(scored, catalog, categoryHint, isProd) {
  const row = scored.row || {};
  const extracted = extractProductAttrs(row, { categoryHint });
  const offer = toPublicOffer(row, {
    score: scored.score,
    isProd: !!isProd,
    keepFeedFields: false,
    marketplace_last_success_at: marketplaceLastSuccessAt(catalog, row.marketplace_key),
  });
  return {
    ...offer,
    id: scored.id,
    preselect_score: scored.score,
    preselect_hits: scored.hits,
    category_id: extracted.category_id || null,
  };
}

/**
 * @param {{
 *   catalog: object,
 *   query: string,
 *   parsed: object,
 *   ranking: object,
 *   intent: object,
 *   exclude_ids?: string[],
 *   isProd?: boolean,
 *   maxAgeHours?: number,
 *   max?: number,
 *   env?: object,
 *   cache?: object,
 *   budgetPath?: string,
 *   journalPath?: string,
 *   simple?: boolean,
 * }} opts
 */
async function runPartnerSearch(opts) {
  const options = opts || {};
  const catalog = options.catalog;
  const query = options.query || '';
  const parsed = options.parsed || {};
  const ranking = options.ranking;
  const intent = options.intent || {};
  const excludeIds = options.exclude_ids || [];
  const max = Math.min(FINAL_MAX, Number(options.max) > 0 ? Number(options.max) : FINAL_MAX);
  const categoryHint =
    (intent && intent.category_id) ||
    (ranking && ranking.focus_category) ||
    null;
  const hardIds = hardIdsFromRanking(ranking, intent);
  const rankIds = rankIdsFromRanking(ranking, intent);

  // 1) Базовый need-match (объяснения + fallback порядок)
  const nm = needMatch.matchNeeds(catalog, parsed, {
    max,
    isProd: !!options.isProd,
    maxAgeHours: options.maxAgeHours,
    exclude_ids: excludeIds,
    raw_query: query,
    ranking,
  });

  // 2) Preselect pool после hard filters
  const filtered = buildFilteredPreselect(catalog, query, {
    parsed,
    category_id: categoryHint,
    categoryLabel: (parsed && parsed.category) || null,
    hardCriterionIds: hardIds,
    rankCriterionIds: rankIds,
    poolSize: options.poolSize || 150,
    exclude_ids: excludeIds,
    isProd: !!options.isProd,
  });

  const pool = (filtered.preselect && filtered.preselect.pool) || [];
  const byId = new Map(pool.map((s) => [String(s.id), s]));

  // Детерминированный программный порядок: diversify уже в pool; финал ≤2/shop
  let programOrdered = applyShopCap(pool, FINAL_MAX_PER_SHOP, max);

  // Если preselect пуст — остаёмся на need-match
  if (!programOrdered.length) {
    return {
      ...nm,
      pipeline: {
        preselect_before: filtered.before_filter,
        preselect_after_hard: filtered.after_hard,
        preselect_pool: pool.length,
        rerank: { attempted: false, source: 'skipped', reason: 'empty_preselect' },
        order_source: 'need_match',
      },
    };
  }

  let orderSource = 'preselect';
  let orderedScored = programOrdered.slice();
  let rerankMeta = { attempted: false, source: 'rules', reason: null };

  const aiTop = Math.min(30, Number(options.aiTop) || 20);
  const forRerank = pool.slice(0, aiTop);
  const gate = shouldAttemptRerank(forRerank, {
    force: options.forceRerank,
    simple: options.simple,
  });
  const env = options.env || process.env;

  if (provider.isAiRerankEnabled(env) && gate.ok) {
    rerankMeta.attempted = true;
    try {
      const rr = await rerank.rerankCandidates({
        query,
        scoredPool: forRerank,
        intent,
        excludeIds,
        aiTop,
        maxPerShop: FINAL_MAX_PER_SHOP,
        preferredAttrKeys: ['insulation', 'season', 'water_protect', 'stretch', 'rise'],
        env,
        cache: options.cache,
        budgetPath: options.budgetPath,
        journalPath: options.journalPath,
        ambiguous: true,
        simple: options.simple,
      });
      rerankMeta.source = rr.source;
      rerankMeta.reason = rr.skipped || null;
      rerankMeta.usage = rr.usage || null;

      if (rr.source === 'ai' || rr.source === 'ai_cache') {
        const next = [];
        for (const id of rr.ordered_ids || []) {
          const s = byId.get(String(id));
          if (s) next.push(s);
        }
        // Добиваем недостающие из program order (не пересортировывая need-match score)
        for (const s of forRerank) {
          if (next.some((x) => x.id === s.id)) continue;
          next.push(s);
        }
        orderedScored = applyShopCap(next, FINAL_MAX_PER_SHOP, max);
        orderSource = 'rerank';
      } else {
        orderedScored = applyShopCap(forRerank, FINAL_MAX_PER_SHOP, max);
        orderSource = 'preselect_fallback';
      }
    } catch (e) {
      rerankMeta.source = 'rules_ai_error';
      rerankMeta.reason = String((e && e.message) || e).slice(0, 120);
      orderedScored = applyShopCap(forRerank, FINAL_MAX_PER_SHOP, max);
      orderSource = 'preselect_fallback';
    }
  } else {
    rerankMeta.reason = gate.ok ? 'rerank_disabled' : gate.reason;
    orderedScored = applyShopCap(pool, FINAL_MAX_PER_SHOP, max);
  }

  // Карточки: сохранить порядок; подтянуть бейджи из need-match при совпадении id
  const nmById = new Map((nm.items || []).map((it) => [String(it.id), it]));
  const itemsRaw = orderedScored.map((s) => {
    const pub = scoredToPublicItem(s, catalog, categoryHint, options.isProd);
    const fromNm = nmById.get(String(s.id));
    if (fromNm) {
      return {
        ...pub,
        best_for: fromNm.best_for || null,
        best_for_list: fromNm.best_for_list || [],
        selection_why: fromNm.selection_why || null,
        match_notes: fromNm.match_notes,
        missing_notes: fromNm.missing_notes,
      };
    }
    return pub;
  });
  const items = sanitizePublicOffers(itemsRaw);

  return {
    ...nm,
    items,
    total_candidates: Math.max(nm.total_candidates || 0, filtered.after_hard),
    remaining_after_exclusions: filtered.after_hard,
    reason: items.length ? null : nm.reason,
    note: items.length
      ? orderSource === 'rerank'
        ? 'Порядок уточнён программным пулом и AI-rerank (при включённом флаге); ограничения магазина сохранены.'
        : 'Лидеры из программного preselect после hard-фильтров (≤2 с магазина). Ссылки на сайты — отдельно ниже.'
      : nm.note,
    pipeline: {
      preselect_before: filtered.before_filter,
      preselect_after_hard: filtered.after_hard,
      preselect_pool: pool.length,
      rerank: rerankMeta,
      order_source: orderSource,
      hard_criterion_ids: hardIds,
    },
    mix: {
      mode: orderSource === 'rerank' ? 'preselect_rerank' : 'preselect_program',
      primary: max,
      alt: 0,
      max_per_shop: FINAL_MAX_PER_SHOP,
    },
  };
}

module.exports = {
  runPartnerSearch,
  shouldAttemptRerank,
  applyShopCap,
  hardIdsFromRanking,
  FINAL_MAX_PER_SHOP,
};
