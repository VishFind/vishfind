'use strict';

/**
 * Предварительный программный пул кандидатов (100–200) для возможного AI-rerank.
 * Не ломает финальную выдачу need-match: отдельный шаг.
 */

const { extractProductAttrs, isKnown } = require('../product-understanding/extract');
const {
  criteriaForCategory,
  hasCompleteness,
  priceOf,
} = require('../product-understanding/criteria');
const { shopKey } = require('../product-understanding/pick');

const DEFAULT_POOL = 150;
const MIN_POOL = 50;
const MAX_POOL = 200;

function resolvePoolSize(n) {
  const v = Number(n);
  if (!Number.isFinite(v) || v <= 0) return DEFAULT_POOL;
  return Math.min(MAX_POOL, Math.max(MIN_POOL, Math.floor(v)));
}

/**
 * Компактный скор по реестру критериев (без AI).
 * @param {object} row
 * @param {{ categoryHint?: string, criterionIds?: string[] }} opts
 */
function scoreRow(row, opts) {
  const options = opts || {};
  const extracted = extractProductAttrs(row, { categoryHint: options.categoryHint });
  const list = criteriaForCategory(options.categoryHint).filter((c) => {
    if (options.criterionIds && options.criterionIds.length) {
      return options.criterionIds.includes(c.id);
    }
    return true;
  });
  let score = 0;
  let hits = 0;
  const known = {};
  for (const c of list) {
    // price_low = 1e6/(p+1) — не суммировать с need-критериями: забивает warmest/stretch/water.
    // Цена остаётся только лёгким tie-break ниже.
    if (c.id === 'price_low') continue;
    if (!hasCompleteness(extracted, c)) continue;
    const s = c.score({ extracted, row });
    if (s == null || !Number.isFinite(s)) continue;
    if (s <= 0) continue;
    score += s;
    hits += 1;
  }
  const price = priceOf(extracted);
  // лёгкий tie-break: дешевле чуть выше при равных hits (не замена objective)
  if (price != null) score += Math.max(0, 1 - Math.min(price, 1e6) / 1e6) * 0.01;
  for (const [k, a] of Object.entries(extracted.attrs || {})) {
    if (isKnown(a)) known[k] = { value: a.value, source: a.source, confidence: a.confidence };
  }
  return {
    row,
    id: String(row.id || row.product_id || ''),
    shop: shopKey(row),
    score,
    hits,
    price,
    currency:
      extracted.attrs && extracted.attrs.currency && isKnown(extracted.attrs.currency)
        ? extracted.attrs.currency.value
        : null,
    known_attrs: known,
  };
}

/**
 * @param {object[]} rows — уже отфильтрованные (freshness/budget/exclude снаружи)
 * @param {{
 *   categoryHint?: string,
 *   criterionIds?: string[],
 *   poolSize?: number,
 * }} [opts]
 */
function buildPreselectPool(rows, opts) {
  const options = opts || {};
  const poolSize = resolvePoolSize(options.poolSize);
  const scored = [];
  for (const row of rows || []) {
    if (!row) continue;
    const s = scoreRow(row, options);
    if (!s.id) continue;
    // без случайных: нужен хотя бы price+currency или один критерий
    if (s.hits < 1 && s.price == null) continue;
    scored.push(s);
  }
  scored.sort((a, b) => {
    if (b.hits !== a.hits) return b.hits - a.hits;
    if (b.score !== a.score) return b.score - a.score;
    const pa = a.price != null ? a.price : Number.POSITIVE_INFINITY;
    const pb = b.price != null ? b.price : Number.POSITIVE_INFINITY;
    if (pa !== pb) return pa - pb;
    return String(a.id).localeCompare(String(b.id));
  });
  const diversified = diversifyScoredPool(scored, {
    poolSize,
    maxPerShopInPool: Number(options.maxPerShopInPool) > 0 ? Number(options.maxPerShopInPool) : 8,
  });
  return {
    pool_size_requested: poolSize,
    pool: diversified,
    total_scored: scored.length,
    diversified: true,
  };
}

/**
 * Детерминированная диверсификация среди уже отсортированных (hard+score).
 * Не поднимает слабых выше сильных: берём из упорядоченного списка с лимитами
 * на магазин и на ключ (insulation|season), затем добираем лучших.
 */
function diversifyScoredPool(sorted, opts) {
  const options = opts || {};
  const poolSize = resolvePoolSize(options.poolSize);
  const maxPerShop = Math.max(1, Math.floor(Number(options.maxPerShopInPool) || 8));
  const list = Array.isArray(sorted) ? sorted : [];
  if (list.length <= poolSize) return list.slice();

  const minScore = list.length ? list[0].score * 0.55 : 0;
  const shopCount = Object.create(null);
  const bandCount = Object.create(null);
  const picked = [];
  const pickedIds = new Set();

  function bandKey(s) {
    const a = s.known_attrs || {};
    const ins =
      a.insulation && a.insulation.confidence !== 'unknown' ? String(a.insulation.value) : '_';
    const sea = a.season && a.season.confidence !== 'unknown' ? String(a.season.value) : '_';
    return ins + '|' + sea;
  }

  function tryTake(s, enforceBand) {
    if (!s || pickedIds.has(s.id)) return false;
    if (s.score < minScore && picked.length >= Math.min(10, poolSize)) return false;
    const shop = String(s.shop || 'unknown');
    if ((shopCount[shop] || 0) >= maxPerShop) return false;
    const bk = bandKey(s);
    if (enforceBand && (bandCount[bk] || 0) >= 4 && picked.length < poolSize * 0.7) return false;
    shopCount[shop] = (shopCount[shop] || 0) + 1;
    bandCount[bk] = (bandCount[bk] || 0) + 1;
    picked.push(s);
    pickedIds.add(s.id);
    return true;
  }

  // Проход 1: разнообразие shops/bands среди сильных
  for (const s of list) {
    if (picked.length >= poolSize) break;
    tryTake(s, true);
  }
  // Проход 2: добор лучших без band-cap (shop-cap остаётся)
  for (const s of list) {
    if (picked.length >= poolSize) break;
    tryTake(s, false);
  }
  return picked;
}

/**
 * Сжать кандидата для fingerprint/кэша (без сырого каталога).
 * unknown не попадают.
 */
function toCompactCandidate(scored) {
  const attrs = {};
  for (const [k, a] of Object.entries(scored.known_attrs || {})) {
    if (!a || a.confidence === 'unknown') continue;
    attrs[k] = {
      value: a.value,
      confidence: a.confidence,
      source: a.source,
    };
  }
  return {
    id: scored.id,
    shop: scored.shop,
    price: scored.price,
    currency: scored.currency,
    attrs,
  };
}

const WIRE_SKIP_ATTRS = new Set(['price', 'currency']);
const DEFAULT_WIRE_ATTRS = 5;
const MIN_WIRE_ATTRS = 3;
const MAX_WIRE_ATTRS = 5;

/** Упростить value для prompt (без глубоких material-деревьев). */
function wireAttrValue(v) {
  if (v == null) return null;
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) {
    return v
      .slice(0, 4)
      .map((x) => (typeof x === 'string' || typeof x === 'number' ? x : null))
      .filter((x) => x != null);
  }
  if (typeof v === 'object') {
    if (Array.isArray(v.fibers) && v.fibers.length) {
      const shares = v.shares && typeof v.shares === 'object' ? v.shares : null;
      if (shares) {
        return v.fibers
          .slice(0, 3)
          .map((f) => {
            const p = shares[f];
            return p != null ? String(f) + ':' + p : String(f);
          })
          .join('+');
      }
      return v.fibers.slice(0, 3).map(String).join('+');
    }
    if (v.value != null) return wireAttrValue(v.value);
  }
  return String(v).slice(0, 40);
}

/**
 * 3–5 релевантных подтверждённых attrs: только key→value (без source/confidence).
 */
function pickWireAttrs(knownAttrs, opts) {
  const options = opts || {};
  const maxAttrs = Math.min(
    MAX_WIRE_ATTRS,
    Math.max(MIN_WIRE_ATTRS, Number(options.maxAttrs) || DEFAULT_WIRE_ATTRS)
  );
  const preferred = new Set(
    (options.preferredAttrKeys || []).map((k) => String(k || '').trim()).filter(Boolean)
  );
  const entries = [];
  for (const [k, a] of Object.entries(knownAttrs || {})) {
    if (!a || a.confidence === 'unknown') continue;
    if (WIRE_SKIP_ATTRS.has(k)) continue;
    if (a.value == null || a.value === '') continue;
    const wv = wireAttrValue(a.value);
    if (wv == null || wv === '') continue;
    entries.push([k, wv]);
  }
  entries.sort((x, y) => {
    const px = preferred.has(x[0]) ? 0 : 1;
    const py = preferred.has(y[0]) ? 0 : 1;
    if (px !== py) return px - py;
    return String(x[0]).localeCompare(String(y[0]));
  });
  const out = {};
  for (const [k, v] of entries.slice(0, maxAttrs)) out[k] = v;
  return out;
}

/**
 * Компактная карточка для prompt: временный id, shop, цена, 3–5 attrs.
 * Без title/url/tracking/legal.
 */
function toRerankWireCandidate(scored, tempId, opts) {
  return {
    id: String(tempId),
    shop: String(scored.shop || '').slice(0, 24),
    price: scored.price,
    cur: scored.currency,
    a: pickWireAttrs(scored.known_attrs, opts),
  };
}

/** c01…c30 */
function tempIdForIndex(i) {
  const n = Math.floor(Number(i) || 0) + 1;
  return 'c' + String(n).padStart(2, '0');
}

module.exports = {
  DEFAULT_POOL,
  MIN_POOL,
  MAX_POOL,
  DEFAULT_WIRE_ATTRS,
  MIN_WIRE_ATTRS,
  MAX_WIRE_ATTRS,
  resolvePoolSize,
  scoreRow,
  buildPreselectPool,
  toCompactCandidate,
  pickWireAttrs,
  wireAttrValue,
  toRerankWireCandidate,
  tempIdForIndex,
  diversifyScoredPool,
};
