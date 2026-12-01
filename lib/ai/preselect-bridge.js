'use strict';

/**
 * Мост: кандидаты для preselect/rerank из той же воронки, что need-match
 * (searchCatalog / category pool + exclude + excluded + hard criteria).
 * Не подтверждает attrs иначе, чем extractProductAttrs / criteria registry.
 */

const {
  searchCatalog,
  marketplaceLastSuccessAt,
  toPublicOffer,
} = require('../takprodam-catalog');
const { catalogPublicId } = require('../takprodam-schema');
const {
  categoryIdFromHint,
  extractProductAttrs,
  isFootwearProduct,
  isBagProduct,
  hasCompleteness,
} = require('../product-understanding');
const { getCriterion } = require('../product-understanding/criteria');
const { buildNeedModel } = require('../need-match');
const { buildPreselectPool } = require('./preselect');

function resolveCategory(query, parsed) {
  return (
    categoryIdFromHint(query) ||
    categoryIdFromHint(parsed && parsed.category) ||
    categoryIdFromHint(parsed && parsed.search_phrase) ||
    null
  );
}

function catalogOffersForCategory(catalog, catId, isProd) {
  const out = [];
  for (const entry of (catalog && catalog.items) || []) {
    if (!entry || entry.excluded) continue;
    const title = entry.title || '';
    let ok = false;
    if (catId === 'shoes') ok = isFootwearProduct(title);
    else if (catId === 'bag_accessory') ok = isBagProduct(title);
    else {
      const ex = extractProductAttrs(entry);
      ok = ex.category_id === catId;
    }
    if (!ok) continue;
    out.push(
      toPublicOffer(entry, {
        score: 1,
        isProd: !!isProd,
        keepFeedFields: true,
        marketplace_last_success_at: marketplaceLastSuccessAt(catalog, entry.marketplace_key),
      })
    );
  }
  return out;
}

function mergeOfferRow(catalog, offer) {
  const entry =
    ((catalog && catalog.items) || []).find((it) => it && catalogPublicId(it) === offer.id) ||
    null;
  if (!entry || entry.excluded) return null;
  return {
    ...entry,
    id: catalogPublicId(entry) || offer.id,
    title: entry.title || offer.title,
    price: entry.price != null ? entry.price : offer.price,
    currency: entry.currency || offer.currency,
    marketplace: entry.marketplace || offer.marketplace,
    store_title: entry.store_title || offer.store_title,
    product_attrs: entry.product_attrs,
  };
}

/**
 * Жёсткие критерии: товар обязан быть eligible по каждому id.
 * score ≤ 0 не считается выполнением (напр. warmest при insulation=none).
 */
function passesHardCriteria(row, hardCriterionIds, categoryHint) {
  for (const id of hardCriterionIds || []) {
    const c = getCriterion(id);
    if (!c || c.enabled === false) continue;
    const extracted = extractProductAttrs(row, { categoryHint });
    if (!hasCompleteness(extracted, c)) return false;
    const s = c.score({ extracted, row });
    if (s == null || !Number.isFinite(s) || s <= 0) return false;
  }
  return true;
}

/**
 * Узкий title-gate по запросу (только preselect, не пороги need-match).
 * «джинсы …» → в названии должно быть «джинс», иначе леггинсы/юбки/аксессуары.
 */
function passesQueryTitleGate(row, query) {
  const q = String(query || '').toLowerCase();
  const title = String((row && row.title) || '');
  if (/джинс/.test(q) && !/джинс/i.test(title)) return false;
  return true;
}

/**
 * @returns {{
 *   category_id: string|null,
 *   before_filter: number,
 *   after_hard: number,
 *   rows: object[],
 *   preselect: ReturnType<typeof buildPreselectPool>,
 * }}
 */
function buildFilteredPreselect(catalog, query, opts) {
  const options = opts || {};
  const parsed = options.parsed || { search_phrase: query, category: options.categoryLabel };
  const excludeIds = new Set((options.exclude_ids || []).map(String));
  const isProd = !!options.isProd;
  const cat = options.category_id || resolveCategory(query, parsed);
  const model = buildNeedModel(parsed, query);

  let offers;
  if (cat) {
    offers = catalogOffersForCategory(catalog, cat, isProd);
  } else {
    const found = searchCatalog(catalog, parsed, {
      max: 150,
      isProd,
      diverseByMarketplace: true,
      perMarketplace: 25,
    });
    offers = found.items || [];
  }

  const before = offers.length;
  const rows = [];
  for (const offer of offers) {
    if (excludeIds.has(String(offer.id))) continue;
    const row = mergeOfferRow(catalog, offer);
    if (!row) continue;
    if (model.budget_max != null || model.budget_min != null) {
      const p = Number(row.price);
      if (!Number.isFinite(p) || !row.currency) continue;
      if (model.budget_max != null && p > model.budget_max) continue;
      if (model.budget_min != null && p < model.budget_min) continue;
    }
    if (!passesQueryTitleGate(row, query)) continue;
    if (!passesHardCriteria(row, options.hardCriterionIds, cat)) continue;
    rows.push(row);
  }

  const preselect = buildPreselectPool(rows, {
    categoryHint: cat,
    criterionIds: options.rankCriterionIds || options.hardCriterionIds,
    poolSize: options.poolSize || 150,
  });

  return {
    category_id: cat,
    before_filter: before,
    after_hard: rows.length,
    rows,
    preselect,
  };
}

module.exports = {
  resolveCategory,
  buildFilteredPreselect,
  passesHardCriteria,
  passesQueryTitleGate,
};
