'use strict';

/**
 * Реестр критериев объективного отбора.
 * Номинации с понятным смыслом для пользователя (не «признак указан»).
 * Нет признака → товар не участвует. Комиссия/бренд не участвуют.
 */

const { CONFIDENCE } = require('./schema');
const { isKnown } = require('./extract');

/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   scope: 'common'|'jacket'|'jeans_pants'|'shoes'|'bag_accessory',
 *   required_attrs: string[],
 *   min_known_required: number,
 *   allow_inferred?: boolean,
 *   user_explanation: string,
 *   score: (ctx: object) => number|null,
 *   reason: (ctx: object, scored: object) => string,
 * }} Criterion
 */

function knownCount(attrs, ids) {
  let n = 0;
  for (const id of ids) {
    if (isKnown(attrs[id])) n += 1;
  }
  return n;
}

function hasCompleteness(extracted, criterion) {
  if (!extracted || !extracted.attrs) return false;
  const need = criterion.required_attrs || [];
  const known = knownCount(extracted.attrs, need);
  if (known < (criterion.min_known_required || need.length)) return false;
  const explicitIds = criterion.require_explicit_attrs || [];
  for (const id of explicitIds) {
    const a = extracted.attrs[id];
    if (!isKnown(a) || a.confidence !== CONFIDENCE.explicit) return false;
  }
  const feedIds = criterion.require_feed_source_attrs || [];
  for (const id of feedIds) {
    const a = extracted.attrs[id];
    if (!isKnown(a)) return false;
    if (a.source !== 'feed_param' && a.source !== 'feed_description') return false;
  }
  const rejectTitle = criterion.reject_title_inferred_attrs || [];
  for (const id of rejectTitle) {
    const a = extracted.attrs[id];
    if (!isKnown(a)) continue;
    if (a.source === 'title' && a.confidence === CONFIDENCE.inferred) return false;
  }
  return true;
}

function median(nums) {
  const a = nums.filter((n) => Number.isFinite(n)).slice().sort((x, y) => x - y);
  if (!a.length) return null;
  const mid = Math.floor(a.length / 2);
  return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

function priceOf(extracted) {
  const p = extracted && extracted.attrs && extracted.attrs.price;
  return isKnown(p) ? Number(p.value) : null;
}

function materialFibers(extracted) {
  const m = extracted && extracted.attrs && extracted.attrs.material;
  if (!isKnown(m)) return [];
  return (m.value && m.value.fibers) || [];
}

function materialDetail(extracted) {
  const m = extracted && extracted.attrs && extracted.attrs.material;
  if (!isKnown(m)) return null;
  return (m.value && m.value.detail) || null;
}

function naturalShareOf(extracted) {
  const m = extracted && extracted.attrs && extracted.attrs.material;
  if (!isKnown(m) || !m.value) return null;
  if (m.value.natural_share != null && Number.isFinite(Number(m.value.natural_share))) {
    return Number(m.value.natural_share);
  }
  return null;
}

function sourceNote(attr) {
  if (!attr) return '';
  if (attr.source === 'title' || attr.confidence === CONFIDENCE.inferred) return ' (по названию)';
  if (attr.source === 'feed_param') return ' (из параметров фида)';
  if (attr.source === 'feed_description') return ' (из описания фида)';
  return '';
}

function materialSummary(extracted) {
  const share = naturalShareOf(extracted);
  const detail = materialDetail(extracted);
  const fibers = materialFibers(extracted);
  if (share != null) return 'натуральных ~' + share + '%';
  if (detail && detail.percent) return detail.percent + '% ' + detail.fiber;
  return fibers.length ? fibers.join(', ') : 'состав указан';
}

/** @type {Criterion[]} */
const CRITERIA = [
  {
    id: 'price_low',
    label: 'Ниже по цене',
    scope: 'common',
    required_attrs: ['price', 'currency'],
    min_known_required: 2,
    allow_inferred: true,
    user_explanation: 'Сравниваем только товары с ценой и валютой в фиде.',
    score(ctx) {
      const p = priceOf(ctx.extracted);
      if (p == null) return null;
      return 1_000_000 / (p + 1);
    },
    reason(ctx, scored) {
      const p = priceOf(ctx.extracted);
      const med = scored.median_price;
      if (p == null) return 'Цена в фиде не указана — номинация недоступна.';
      if (med != null && med > 0) {
        const pct = Math.round(((med - p) / med) * 100);
        if (pct > 0) return 'Цена ' + p + ' ₽, на ' + pct + '% ниже медианы подборки (' + Math.round(med) + ' ₽).';
        return 'Цена ' + p + ' ₽ (медиана подборки ' + Math.round(med) + ' ₽).';
      }
      return 'Цена ' + p + ' ₽.';
    },
  },
  {
    id: 'natural_share_high',
    label: 'Больше натурального состава',
    scope: 'common',
    required_attrs: ['material'],
    require_feed_source_attrs: ['material'],
    reject_title_inferred_attrs: ['material'],
    min_known_required: 1,
    allow_inferred: false,
    user_explanation:
      'Доля хлопка/льна/шерсти/кожи/кашемира/замши ≥ 80% по составу из params или description фида (не из названия).',
    score(ctx) {
      const share = naturalShareOf(ctx.extracted);
      if (share == null || share < 80) return null;
      return share;
    },
    reason(ctx) {
      const share = naturalShareOf(ctx.extracted);
      const m = ctx.extracted.attrs.material;
      return (
        'Натуральных волокон/материалов ~' +
        share +
        '%' +
        sourceNote(m) +
        '; состав: ' +
        materialSummary(ctx.extracted) +
        '.'
      );
    },
  },
  {
    id: 'natural_price',
    label: 'Лучшая цена при натуральном составе',
    scope: 'common',
    required_attrs: ['price', 'currency', 'material'],
    require_feed_source_attrs: ['material'],
    reject_title_inferred_attrs: ['material'],
    min_known_required: 3,
    allow_inferred: false,
    user_explanation:
      'Среди товаров с долей натурального состава ≥ 80% (фид) выбираем более низкую цену.',
    score(ctx) {
      const p = priceOf(ctx.extracted);
      const share = naturalShareOf(ctx.extracted);
      if (p == null || share == null || share < 80) return null;
      return (share * 1000) / (p + 1);
    },
    reason(ctx) {
      const p = priceOf(ctx.extracted);
      const share = naturalShareOf(ctx.extracted);
      return (
        'Натуральных ~' +
        share +
        '%; цена ' +
        p +
        ' ₽' +
        sourceNote(ctx.extracted.attrs.material) +
        '.'
      );
    },
  },
  {
    id: 'delivery_return',
    label: 'Доставка / возврат в данных',
    scope: 'common',
    enabled: false,
    source_status: 'источник не определён',
    required_attrs: ['delivery', 'returns'],
    min_known_required: 1,
    user_explanation:
      'Критерий временно не используется: источник условий доставки/возврата не определён.',
    score() {
      return null;
    },
    reason() {
      return 'Критерий временно отключён (источник не определён).';
    },
  },
  {
    id: 'warmest',
    label: 'Тёплая',
    scope: 'jacket',
    required_attrs: ['season', 'insulation'],
    min_known_required: 1,
    allow_inferred: true,
    allow_inferred_attrs: ['season', 'insulation'],
    user_explanation:
      'Сезон «зима» и/или утеплитель (пух/синтетика/стёжка). Допускается вывод из названия — на карточке «по названию».',
    score(ctx) {
      const a = ctx.extracted.attrs;
      let s = 0;
      let any = false;
      if (isKnown(a.season) && a.season.value === 'winter') {
        s += 3;
        any = true;
      }
      if (isKnown(a.insulation)) {
        any = true;
        if (a.insulation.value === 'down') s += 4;
        else if (a.insulation.value === 'synthetic') s += 3;
        else if (a.insulation.value === 'quilted') s += 2;
        else if (a.insulation.value === 'none') s -= 2;
      }
      if (isKnown(a.water_protect) && a.water_protect.value === true) s += 0.5;
      return any ? s : null;
    },
    reason(ctx) {
      const a = ctx.extracted.attrs;
      const parts = [];
      if (isKnown(a.season)) {
        parts.push('сезон=' + a.season.value + sourceNote(a.season));
      }
      if (isKnown(a.insulation)) {
        parts.push('утеплитель=' + a.insulation.value + sourceNote(a.insulation));
      }
      return parts.join('; ') || 'Признак тепла в данных.';
    },
  },
  {
    id: 'midseason',
    label: 'Межсезонье',
    scope: 'jacket',
    required_attrs: ['season'],
    min_known_required: 1,
    allow_inferred: true,
    allow_inferred_attrs: ['season'],
    user_explanation: 'Сезон демисезон / межсезонье / весна-осень. Допускается «по названию».',
    score(ctx) {
      const a = ctx.extracted.attrs;
      if (!isKnown(a.season)) return null;
      if (a.season.value === 'midseason') return 3;
      if (a.season.value === 'allseason') return 2;
      return null;
    },
    reason(ctx) {
      const a = ctx.extracted.attrs.season;
      return 'Сезон: ' + a.value + sourceNote(a) + '.';
    },
  },
  {
    id: 'lightest',
    label: 'Лёгкая',
    scope: 'jacket',
    required_attrs: ['weight_feel'],
    min_known_required: 1,
    allow_inferred: true,
    allow_inferred_attrs: ['weight_feel'],
    user_explanation: 'Слова лёгкости/тонкости в названии или описании. Допускается «по названию».',
    score(ctx) {
      const a = ctx.extracted.attrs;
      if (!isKnown(a.weight_feel)) return null;
      if (a.weight_feel.value === 'light') return 3;
      if (a.weight_feel.value === 'heavy') return 0;
      return null;
    },
    reason(ctx) {
      const a = ctx.extracted.attrs.weight_feel;
      return 'Лёгкость: ' + a.value + sourceNote(a) + '.';
    },
  },
  {
    id: 'water_protect_jacket',
    label: 'С водозащитой',
    scope: 'jacket',
    required_attrs: ['water_protect'],
    min_known_required: 1,
    allow_inferred: true,
    allow_inferred_attrs: ['water_protect'],
    user_explanation: 'Водоотталкивающий / мембрана / waterproof. Допускается «по названию».',
    score(ctx) {
      const a = ctx.extracted.attrs.water_protect;
      if (!isKnown(a) || a.value !== true) return null;
      return a.source === 'feed_param' ? 2 : 1;
    },
    reason(ctx) {
      const a = ctx.extracted.attrs.water_protect;
      return 'Водозащита указана' + sourceNote(a) + '.';
    },
  },
  {
    id: 'stretch_jeans',
    label: 'Со стрейчем',
    scope: 'jeans_pants',
    required_attrs: ['stretch'],
    min_known_required: 1,
    // Стрейч только при стрейч/эластан/спандекс/лайкра в составе или параметрах/названии.
    allow_inferred: true,
    allow_inferred_attrs: ['stretch'],
    user_explanation:
      'В составе или параметрах есть стрейч/эластан/спандекс/лайкра. Общая «эластичность» ткани без эластана не считается. Если только из названия — пометка «по названию».',
    score(ctx) {
      const a = ctx.extracted.attrs.stretch;
      if (!isKnown(a) || a.value !== true) return null;
      if (a.source === 'feed_param') return 3;
      if (a.source === 'feed_description') return 2;
      return 1;
    },
    reason(ctx) {
      const a = ctx.extracted.attrs.stretch;
      return 'Указан стрейч/эластан' + sourceNote(a) + '.';
    },
  },
  {
    id: 'high_rise',
    label: 'Высокая посадка',
    scope: 'jeans_pants',
    required_attrs: ['rise'],
    min_known_required: 1,
    allow_inferred: true,
    allow_inferred_attrs: ['rise'],
    user_explanation: 'Высокая посадка / high-rise. Допускается «по названию».',
    score(ctx) {
      const a = ctx.extracted.attrs.rise;
      if (!isKnown(a) || a.value !== 'high') return null;
      return a.source === 'feed_param' ? 2 : 1;
    },
    reason(ctx) {
      const a = ctx.extracted.attrs.rise;
      return 'Высокая посадка' + sourceNote(a) + '.';
    },
  },
  {
    id: 'pants_warm',
    label: 'Тёплые',
    scope: 'jeans_pants',
    required_attrs: ['season', 'insulation'],
    min_known_required: 1,
    allow_inferred: true,
    allow_inferred_attrs: ['season', 'insulation'],
    user_explanation: 'Зимний сезон или утеплитель у брюк/джинсов. Допускается «по названию».',
    score(ctx) {
      const a = ctx.extracted.attrs;
      let s = 0;
      let any = false;
      if (isKnown(a.season) && a.season.value === 'winter') {
        s += 3;
        any = true;
      }
      if (isKnown(a.insulation) && a.insulation.value !== 'none') {
        s += 2;
        any = true;
      }
      return any ? s : null;
    },
    reason(ctx) {
      const a = ctx.extracted.attrs;
      const parts = [];
      if (isKnown(a.season)) parts.push('сезон=' + a.season.value + sourceNote(a.season));
      if (isKnown(a.insulation)) parts.push('утеплитель=' + a.insulation.value + sourceNote(a.insulation));
      return parts.join('; ');
    },
  },
  {
    id: 'shoes_water',
    label: 'С водозащитой',
    scope: 'shoes',
    required_attrs: ['water_protect'],
    min_known_required: 1,
    allow_inferred: true,
    allow_inferred_attrs: ['water_protect'],
    user_explanation: 'Мембрана/водозащита в данных. Допускается «по названию».',
    score(ctx) {
      const a = ctx.extracted.attrs.water_protect;
      if (!isKnown(a) || a.value !== true) return null;
      return a.source === 'feed_param' ? 2 : 1;
    },
    reason(ctx) {
      return 'Водозащита/мембрана' + sourceNote(ctx.extracted.attrs.water_protect) + '.';
    },
  },
  {
    id: 'shoes_warm',
    label: 'Тёплая',
    scope: 'shoes',
    required_attrs: ['season', 'insulation'],
    min_known_required: 1,
    allow_inferred: true,
    allow_inferred_attrs: ['season', 'insulation'],
    user_explanation: 'Зимний сезон или утеплитель. Допускается «по названию».',
    score(ctx) {
      const a = ctx.extracted.attrs;
      let s = 0;
      let any = false;
      if (isKnown(a.season) && a.season.value === 'winter') {
        s += 3;
        any = true;
      }
      if (isKnown(a.insulation) && a.insulation.value !== 'none') {
        s += 2;
        any = true;
      }
      return any ? s : null;
    },
    reason(ctx) {
      const a = ctx.extracted.attrs;
      const parts = [];
      if (isKnown(a.season)) parts.push('сезон=' + a.season.value + sourceNote(a.season));
      if (isKnown(a.insulation)) parts.push('утеплитель=' + a.insulation.value);
      return parts.join('; ');
    },
  },
];

function criteriaForCategory(categoryId) {
  return CRITERIA.filter(
    (c) => c.enabled !== false && (c.scope === 'common' || c.scope === categoryId)
  );
}

function getCriterion(id) {
  return CRITERIA.find((c) => c.id === id) || null;
}

module.exports = {
  CRITERIA,
  criteriaForCategory,
  getCriterion,
  hasCompleteness,
  median,
  priceOf,
  naturalShareOf,
  sourceNote,
};
