'use strict';

/**
 * Выбор лидеров по номинациям.
 * Один товар может выиграть несколько номинаций → одна карточка с несколькими бейджами.
 * Не дополняем выдачу слабыми товарами ради числа. ≤2 карточки с одного магазина.
 */

const { extractProductAttrs, isKnown } = require('./extract');
const { criteriaForCategory, hasCompleteness, median, priceOf, getCriterion } = require('./criteria');
const { categoryIdFromHint } = require('./schema');

function shopKey(row) {
  return String(
    (row &&
      (row.marketplace ||
        row.marketplace_title ||
        row.store_title ||
        row.brand ||
        row.source)) ||
      'unknown'
  )
    .toLowerCase()
    .replace(/ё/g, 'е')
    .trim();
}

function buildPool(rows, categoryHint) {
  return (rows || []).map((row) => {
    const extracted = extractProductAttrs(row, { categoryHint });
    return { row, extracted, shop: shopKey(row) };
  });
}

function badgeFromWin(criterion, reason, score, extracted) {
  const usedAttrs = (criterion.required_attrs || [])
    .map((aid) => extracted.attrs[aid])
    .filter((a) => isKnown(a));
  const fromTitle = usedAttrs.some(
    (a) => a.source === 'title' || a.confidence === 'inferred'
  );
  const label =
    fromTitle && criterion.allow_inferred
      ? criterion.label + ' · по названию'
      : criterion.label;
  return {
    id: criterion.id,
    label,
    criterion_label: criterion.label,
    score: Math.round(score * 1000) / 1000,
    reason,
    allow_inferred: !!criterion.allow_inferred,
    from_title: fromTitle,
  };
}

function jacketTypeMix(pool) {
  const types = {
    denim: 0,
    down: 0,
    parka: 0,
    windbreaker: 0,
    bomber: 0,
    leather: 0,
    quilted: 0,
    coat: 0,
    other: 0,
  };
  let insulated = 0;
  let winter = 0;
  let n = 0;
  for (const p of pool) {
    const title = String((p.row && p.row.title) || '');
    const t = title.toLowerCase().replace(/ё/g, 'е');
    n += 1;
    let hit = false;
    if (/джинсов/.test(t)) {
      types.denim += 1;
      hit = true;
    }
    if (/пуховик|пухов|down\b|на\s+пух/.test(t)) {
      types.down += 1;
      hit = true;
    }
    if (/парк/.test(t)) {
      types.parka += 1;
      hit = true;
    }
    if (/ветровк/.test(t)) {
      types.windbreaker += 1;
      hit = true;
    }
    if (/бомбер|bomber/.test(t)) {
      types.bomber += 1;
      hit = true;
    }
    if (/кожан|косух|leather/.test(t)) {
      types.leather += 1;
      hit = true;
    }
    if (/стеган|quilt/.test(t)) {
      types.quilted += 1;
      hit = true;
    }
    if (/пальто|тренч|плащ/.test(t)) {
      types.coat += 1;
      hit = true;
    }
    if (!hit) types.other += 1;

    const a = p.extracted && p.extracted.attrs;
    if (a) {
      if (isKnown(a.insulation) && a.insulation.value && a.insulation.value !== 'none') {
        insulated += 1;
      }
      if (isKnown(a.season) && a.season.value === 'winter') winter += 1;
      if (/зимн|утепл|пуховик/.test(t)) {
        // title winter signal already counted via season/insulation often
      }
    }
  }
  const shares = {};
  for (const [k, v] of Object.entries(types)) {
    shares[k] = n ? Math.round((v / n) * 1000) / 1000 : 0;
  }
  const insulatedShare = n ? insulated / n : 0;
  const winterShare = n ? winter / n : 0;
  const note =
    insulatedShare < 0.05 && winterShare < 0.08
      ? 'В каталоге нет утеплённых курток'
      : null;
  return {
    pool: n,
    types,
    shares,
    insulated,
    insulated_share: Math.round(insulatedShare * 1000) / 1000,
    winter,
    winter_share: Math.round(winterShare * 1000) / 1000,
    catalog_note: note,
  };
}

/**
 * @param {object[]} rows кандидаты (offers)
 * @param {{ categoryHint?: string, max?: number, maxPerShop?: number, forceCategory?: string }} [opts]
 */
function pickObjectiveLeaders(rows, opts) {
  const options = opts || {};
  const limit = Math.max(1, Math.min(Number(options.max) || 5, 5));
  const maxPerShop = Number(options.maxPerShop) > 0 ? Number(options.maxPerShop) : 2;
  const pool = buildPool(rows, options.categoryHint);
  const catCounts = {};
  for (const p of pool) {
    if (p.extracted.category_id) {
      catCounts[p.extracted.category_id] = (catCounts[p.extracted.category_id] || 0) + 1;
    }
  }
  let focusCat = options.forceCategory || null;
  if (!focusCat && options.categoryHint) {
    focusCat = categoryIdFromHint(options.categoryHint) || null;
  }
  if (!focusCat) {
    focusCat = Object.keys(catCounts).sort((a, b) => catCounts[b] - catCounts[a])[0] || null;
  }

  const focused = focusCat
    ? pool.filter((p) => p.extracted.category_id === focusCat)
    : pool;

  const prices = focused.map((p) => priceOf(p.extracted)).filter((n) => n != null);
  const med = median(prices);
  const criteria = criteriaForCategory(focusCat);

  const nominations = [];
  /** @type {Array<{ criterion_id: string, label: string, reason: string, badge_label: string, winner_id: string, winner_title: string, winner_shop: string, winner_price: number|null }>} */
  const winnerDetails = [];
  /** @type {Map<string, { item: object, badges: object[], reasons: string[], usedAttrs: object[], missingAttrs: string[] }>} */
  const byId = new Map();
  const criterionOrder = [];

  const shopsAlreadyWinning = () => {
    const shops = new Set();
    for (const slot of byId.values()) shops.add(slot.item.shop);
    return shops;
  };

  for (const criterion of criteria) {
    let bestScore = -Infinity;
    const eligible = [];
    for (const item of focused) {
      if (!hasCompleteness(item.extracted, criterion)) continue;
      const ctx = { extracted: item.extracted, row: item.row, median_price: med };
      const sc = criterion.score(ctx);
      if (sc == null || !Number.isFinite(sc)) continue;
      eligible.push({ item, sc, ctx });
      if (sc > bestScore) bestScore = sc;
    }
    // При равном score предпочитаем магазин, которого ещё нет среди победителей —
    // крупные фиды не забирают все номинации tie-break'ом «кто первый в пуле».
    let best = null;
    if (eligible.length) {
      const tied = eligible.filter((e) => e.sc === bestScore);
      const takenShops = shopsAlreadyWinning();
      best =
        tied.find((e) => !takenShops.has(e.item.shop)) ||
        tied[0] ||
        null;
    }
    nominations.push({
      criterion_id: criterion.id,
      label: criterion.label,
      eligible: eligible.length,
      allow_inferred: !!criterion.allow_inferred,
      winner_id: best ? String(best.item.row.id) : null,
    });
    if (!best) continue;

    const reason = criterion.reason(best.ctx, { median_price: med });
    const badge = badgeFromWin(criterion, reason, bestScore, best.item.extracted);
    const id = String(best.item.row.id);
    winnerDetails.push({
      criterion_id: criterion.id,
      label: criterion.label,
      reason,
      badge_label: badge.label,
      winner_id: id,
      winner_title: best.item.row.title || '',
      winner_shop: best.item.shop,
      winner_price: priceOf(best.item.extracted),
    });
    if (!byId.has(id)) {
      byId.set(id, {
        item: best.item,
        badges: [],
        reasons: [],
        usedAttrs: [],
        missingAttrs: [],
        firstCriterionIndex: criterionOrder.length,
      });
      criterionOrder.push(id);
    }
    const slot = byId.get(id);
    if (!slot.badges.some((b) => b.id === badge.id)) {
      slot.badges.push(badge);
      slot.reasons.push(reason);
    }
    for (const aid of criterion.required_attrs || []) {
      const a = best.item.extracted.attrs[aid];
      if (isKnown(a) && !slot.usedAttrs.some((u) => u.id === a.id && u.source === a.source)) {
        slot.usedAttrs.push({
          id: a.id,
          value: a.value,
          source: a.source,
          confidence: a.confidence,
        });
      }
      if (!isKnown(a) && !slot.missingAttrs.includes(aid)) slot.missingAttrs.push(aid);
    }
  }

  // Сортировка: больше бейджей → раньше по порядку номинаций. Без паддинга.
  const merged = [...byId.values()].sort((a, b) => {
    if (b.badges.length !== a.badges.length) return b.badges.length - a.badges.length;
    return a.firstCriterionIndex - b.firstCriterionIndex;
  });

  const shopCount = {};
  const picked = [];
  for (const slot of merged) {
    if (picked.length >= limit) break;
    const shop = slot.item.shop;
    if ((shopCount[shop] || 0) >= maxPerShop) continue;

    const primary = slot.badges[0];
    const { need_score, ...rest } = slot.item.row;
    picked.push({
      ...rest,
      best_for: primary,
      best_for_list: slot.badges,
      selection_why: {
        criterion_id: primary.id,
        criterion_label: primary.criterion_label,
        reason: slot.reasons.join(' · '),
        badges: slot.badges,
        used_attrs: slot.usedAttrs,
        missing_attrs: slot.missingAttrs,
        completeness: slot.item.extracted.completeness,
        known_attrs: slot.item.extracted.known_attrs,
        total_attrs: slot.item.extracted.total_attrs,
        data_note:
          slot.missingAttrs.length
            ? 'По части признаков критерия данных нет — они не угадывались.'
            : 'Все требуемые для номинации признаки найдены в данных.',
        independence_note:
          'Ранжирование не использует партнёрскую комиссию и не поднимает товар из‑за бренда.',
      },
      product_attrs: {
        category_id: slot.item.extracted.category_id,
        category_label: slot.item.extracted.category_label,
        completeness: slot.item.extracted.completeness,
        attrs: slot.item.extracted.attrs,
      },
    });
    shopCount[shop] = (shopCount[shop] || 0) + 1;
  }

  const coverage = summarizeCoverage(focused.length ? focused : pool, focusCat);
  const jacket_mix = focusCat === 'jacket' ? jacketTypeMix(focused) : null;
  const nominationWinners = nominations.filter((n) => n.winner_id).length;

  const shownBadgeIds = new Set();
  for (const it of picked) {
    for (const b of it.best_for_list || []) {
      if (b && b.id) shownBadgeIds.add(b.id);
    }
  }
  const winnerShops = new Set(winnerDetails.map((w) => w.winner_shop));
  const singleShopWinners = winnerShops.size === 1 && winnerDetails.length > 0;
  // Category-only + все победители из одного магазина: карточки по лимиту + свёрнутый список остальных номинаций.
  const extra_nominations =
    options.categoryOnly && singleShopWinners
      ? winnerDetails
          .filter((w) => !shownBadgeIds.has(w.criterion_id))
          .map((w) => ({
            criterion_id: w.criterion_id,
            label: w.badge_label || w.label,
            reason: w.reason,
            winner_id: w.winner_id,
            winner_title: w.winner_title,
            winner_shop: w.winner_shop,
            winner_price: w.winner_price,
          }))
      : [];

  let catalog_note = jacket_mix && jacket_mix.catalog_note ? jacket_mix.catalog_note : null;
  if (!catalog_note && nominationWinners > picked.length && !extra_nominations.length) {
    catalog_note =
      'Номинаций с победителями: ' +
      nominationWinners +
      ', в выдаче карточек: ' +
      picked.length +
      ' (лимит не более двух с одного магазина; пороги признаков не ослабляли).';
  }

  return {
    items: picked,
    focus_category: focusCat,
    nominations,
    extra_nominations,
    coverage,
    median_price: med,
    jacket_mix,
    catalog_note,
    pool_size: focused.length,
    nomination_winners: nominationWinners,
    principle:
      'Отбор по проверяемым признакам. Один товар — несколько номинаций (бейджи). Нет признака — не оцениваем. Комиссия и бренд не влияют. Слабые товары не подставляем ради числа.',
  };
}

function summarizeCoverage(pool, focusCat) {
  const criteria = criteriaForCategory(focusCat);
  const byCriterion = {};
  for (const c of criteria) {
    let ok = 0;
    for (const p of pool) {
      if (focusCat && p.extracted.category_id && p.extracted.category_id !== focusCat) continue;
      if (hasCompleteness(p.extracted, c) && c.score({ extracted: p.extracted, row: p.row }) != null) {
        ok += 1;
      } else if (hasCompleteness(p.extracted, c)) {
        // eligible by attrs but score null — still count completeness
        ok += 1;
      }
    }
    byCriterion[c.id] = {
      label: c.label,
      eligible: ok,
      pool: pool.length,
      share: pool.length ? Math.round((ok / pool.length) * 1000) / 1000 : 0,
      allow_inferred: !!c.allow_inferred,
    };
  }
  const completenessBuckets = { high: 0, mid: 0, low: 0 };
  for (const p of pool) {
    const c = p.extracted.completeness || 0;
    if (c >= 0.5) completenessBuckets.high += 1;
    else if (c >= 0.25) completenessBuckets.mid += 1;
    else completenessBuckets.low += 1;
  }
  return { by_criterion: byCriterion, completeness_buckets: completenessBuckets };
}

function explainCriterionGap(criterionId) {
  const c = getCriterion(criterionId);
  if (!c) return null;
  return {
    id: c.id,
    label: c.label,
    required_attrs: c.required_attrs,
    user_explanation: c.user_explanation,
    allow_inferred: !!c.allow_inferred,
  };
}

module.exports = {
  pickObjectiveLeaders,
  summarizeCoverage,
  buildPool,
  explainCriterionGap,
  shopKey,
  jacketTypeMix,
};
