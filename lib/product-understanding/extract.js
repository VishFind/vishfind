'use strict';

/**
 * Извлечение признаков правилами.
 * Приоритет: feed_param (explicit) → feed_description (explicit) → title (inferred).
 * Явное значение не заменяется догадкой из названия.
 */

const { CONFIDENCE, resolveCategory, allAttrDefs } = require('./schema');

const SOURCE = Object.freeze({
  feed_param: 'feed_param',
  feed_description: 'feed_description',
  title: 'title',
  price: 'price',
  currency: 'currency',
});

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ё/g, 'е');
}

function unknown(id) {
  return { id, value: null, source: null, confidence: CONFIDENCE.unknown };
}

function attr(id, value, source, confidence) {
  return { id, value, source, confidence };
}

function isKnown(a) {
  return !!(a && a.confidence && a.confidence !== CONFIDENCE.unknown && a.value != null);
}

/** Не заменять explicit догадкой; inferred из title не бьёт feed_*. */
function prefer(primary, fallback) {
  if (isKnown(primary)) return primary;
  if (isKnown(fallback)) return fallback;
  return primary && primary.id ? primary : fallback || unknown('unknown');
}

function feedText(entry) {
  const parts = [];
  if (entry && entry.title) parts.push(String(entry.title));
  if (entry && entry.description) parts.push(String(entry.description));
  if (entry && entry.composition) parts.push(String(entry.composition));
  if (entry && entry.material) parts.push(String(entry.material));
  if (entry && entry.sales_notes) parts.push(String(entry.sales_notes));
  if (entry && entry.delivery) parts.push(String(entry.delivery));
  if (Array.isArray(entry && entry.params)) {
    for (const p of entry.params) {
      if (p == null) continue;
      if (typeof p === 'string') parts.push(p);
      else if (typeof p === 'object') {
        parts.push(String(p.name || ''), String(p.value || p.text || ''));
      }
    }
  }
  return parts.join(' \n ');
}

function paramsList(entry) {
  if (!Array.isArray(entry && entry.params)) return [];
  return entry.params
    .map((p) => {
      if (p == null) return null;
      if (typeof p === 'string') return { name: '', value: p };
      return { name: String(p.name || '').trim(), value: String(p.value || p.text || '').trim() };
    })
    .filter((p) => p && (p.name || p.value));
}

function findParam(entry, nameRe) {
  for (const p of paramsList(entry)) {
    if (nameRe.test(norm(p.name))) return p;
  }
  return null;
}

function findAllParams(entry, nameRe) {
  return paramsList(entry).filter((p) => nameRe.test(norm(p.name)));
}

/** Уверенность для description: часть признаков только inferred (см. аудит точности). */
function descConfidence(attrId) {
  // fit / water / season / material / upper — из описания часто маркетинг;
  // material/season для обуви (Rieker и др.) пока только inferred, пока точность не подтверждена выборкой.
  if (
    attrId === 'fit' ||
    attrId === 'water_protect' ||
    attrId === 'season' ||
    attrId === 'material' ||
    attrId === 'upper_material' ||
    attrId === 'insulation'
  ) {
    return CONFIDENCE.inferred;
  }
  return CONFIDENCE.explicit;
}

function extractPrice(entry) {
  const price = Number(entry && entry.price);
  const currency = entry && entry.currency ? String(entry.currency).toUpperCase() : null;
  if (!Number.isFinite(price) || !currency) {
    return {
      price: unknown('price'),
      currency: currency
        ? attr('currency', currency, SOURCE.currency, CONFIDENCE.explicit)
        : unknown('currency'),
    };
  }
  return {
    price: attr('price', price, SOURCE.price, CONFIDENCE.explicit),
    currency: attr('currency', currency, SOURCE.currency, CONFIDENCE.explicit),
  };
}

function parseSeasonValue(text, source, confidence) {
  const t = norm(text);
  if (!t) return unknown('season');
  // Маркетинг вроде «летнее настроение» — не сезон изделия
  if (/летн\w*\s+(настроени|период|город)/.test(t) && !/летн\w*\s+(сезон|куртк|пальто|плать|обув|коллекц)/.test(t)) {
    if (!/зим|демисезон|межсезон|осен|весен/.test(t)) return unknown('season');
  }
  if (/осенне[- ]?зим|зимне[- ]?весен/.test(t)) {
    return attr('season', 'winter', source, confidence);
  }
  if (/зим|морозо|на\s+зиму|winter|холодн\w*\s+сезон/.test(t)) {
    return attr('season', 'winter', source, confidence);
  }
  if (/летн|на\s+лето|пляж|summer/.test(t)) {
    return attr('season', 'summer', source, confidence);
  }
  if (/демисезон|межсезон|весен|осен|переходн|spring|autumn|fall/.test(t)) {
    return attr('season', 'midseason', source, confidence);
  }
  if (/всесезон|all\s*season/.test(t)) {
    return attr('season', 'allseason', source, confidence);
  }
  return unknown('season');
}

function extractSeasonFromTitle(text) {
  const t = norm(text);
  if (/зимн|морозо|пуховик|утепл|на\s+зиму/.test(t)) {
    return attr(
      'season',
      'winter',
      SOURCE.title,
      /зимн|на\s+зиму/.test(t) ? CONFIDENCE.inferred : CONFIDENCE.inferred
    );
  }
  if (/летн|на\s+лето|пляж/.test(t)) {
    return attr('season', 'summer', SOURCE.title, CONFIDENCE.inferred);
  }
  if (/демисезон|межсезон|весен|осен|переходн/.test(t)) {
    return attr('season', 'midseason', SOURCE.title, CONFIDENCE.inferred);
  }
  if (/всесезон/.test(t)) {
    return attr('season', 'allseason', SOURCE.title, CONFIDENCE.inferred);
  }
  return unknown('season');
}

function parseInsulationValue(text, source, confidence) {
  const t = norm(text);
  if (!t) return unknown('insulation');
  // Отрицания важнее общих слов «утеплитель/пух» в соседнем предложении
  if (
    /без\s+утеплител|без\s+наполнител|неутепл|не\s+утепл|без\s+подкладк|не\s+утеплён|не\s+утеплен/.test(
      t
    )
  ) {
    return attr('insulation', 'none', source, confidence);
  }
  if (/наполнител\S*\s+из\s+(утин\S*\s+)?пух|пух\s+и\s+пер|down\b|пуховик|из\s+пуха/.test(t)) {
    return attr('insulation', 'down', source, confidence);
  }
  if (/пух/.test(t) && !/пушок|ангор/.test(t)) {
    return attr('insulation', 'down', source, confidence);
  }
  if (/синтепон|холлофайбер|тинсулейт|синтетич\S*\s+утеплител|утеплител\S*\s+синтет/.test(t)) {
    return attr('insulation', 'synthetic', source, confidence);
  }
  if (/ст[её]ган\S*\s+подклад|на\s+стеган|quilt/.test(t)) {
    return attr('insulation', 'quilted', source, confidence);
  }
  return unknown('insulation');
}

function extractInsulationFromTitle(text) {
  const t = norm(text);
  if (/пуховик|пух\b|down\b/.test(t)) {
    return attr('insulation', 'down', SOURCE.title, CONFIDENCE.inferred);
  }
  if (/синтепон|холлофайбер|тинсулейт|утеплител|утепл[её]нн/.test(t)) {
    return attr('insulation', 'synthetic', SOURCE.title, CONFIDENCE.inferred);
  }
  if (/без\s+утеплител|неутепл|тонк\w*\s+куртк/.test(t)) {
    return attr('insulation', 'none', SOURCE.title, CONFIDENCE.inferred);
  }
  if (/ст[её]ган/.test(t)) {
    return attr('insulation', 'quilted', SOURCE.title, CONFIDENCE.inferred);
  }
  return unknown('insulation');
}

function parseLengthValue(text, source, confidence) {
  const t = norm(text);
  if (/удлин|длинн|maxi|ниже\s+бедер|до\s+колен|long/.test(t)) {
    return attr('length', 'long', source, confidence);
  }
  if (/укорочен|коротк|crop|до\s+талии|short/.test(t)) {
    return attr('length', 'short', source, confidence);
  }
  if (/средн|regular|mid/.test(t)) {
    return attr('length', 'mid', source, confidence);
  }
  return unknown('length');
}

function parseWaterValue(text, source, confidence) {
  const t = norm(text);
  // Отрицания и советы по уходу — не свойство изделия
  if (
    /не\s+обладает\s+водо|не\s+водонепрониц|без\s+водозащит|не\s+рекомендован\S*\s+для\s+(носки\s+)?под\s+дожд|обработать\S*\s+водооттал|водооттал\S*\s+средств/.test(
      t
    )
  ) {
    return unknown('water_protect');
  }
  if (/водооттал|водонепрониц|непромока|мембран|waterproof|water[- ]?repellent/i.test(t)) {
    return attr('water_protect', true, source, confidence);
  }
  return unknown('water_protect');
}

function parseWeightFeel(text, source, confidence) {
  const t = norm(text);
  if (/лёгк|легк|ultralight|light|тонк/.test(t)) {
    return attr('weight_feel', 'light', source, confidence);
  }
  if (/тяж[её]л|плотн|толст|heavy/.test(t)) {
    return attr('weight_feel', 'heavy', source, confidence);
  }
  return unknown('weight_feel');
}

const FIBER_NAME_MAP = [
  [/шерст|меринос|wool/, 'wool'],
  [/хлопок|хлопков|cotton/, 'cotton'],
  [/(?:^|[^а-яa-z])(?:лён|лен)(?:[^а-яa-z]|$)|льнян|(?:^|[^a-z])linen(?:[^a-z]|$)/, 'linen'],
  [/лиоцелл|lyocell|тенсел|tencel/, 'lyocell'],
  [/кашемир|cashmere/, 'cashmere'],
  [/замш|нубук|suede/, 'suede'],
  [/эко[- ]?кож|искусственн\S*\s+кож|кожзам|pu\s*leather/, 'faux_leather'],
  [/натуральн\S*\s+кож|кожан|лаков\S*\s+кож|из\s+кож|кож[аиеы]|leather/, 'leather'],
  [/полиэстер|polyester/, 'polyester'],
  [/нейлон|полиамид|nylon|polyamide/, 'nylon'],
  [/эластан|спандекс|лайкра|elastane/, 'elastane'],
  [/вискоз|viscose/, 'viscose'],
];

const NATURAL_FIBERS = new Set(['cotton', 'linen', 'wool', 'leather', 'cashmere', 'suede']);

function fiberIdFromRu(token) {
  const t = norm(token);
  for (const [re, id] of FIBER_NAME_MAP) {
    if (re.test(t)) return id;
  }
  return null;
}

function parseMaterialValue(text, source, confidence) {
  const t = norm(text);
  if (!t) return unknown('material');
  const shares = {};
  const rePct = /(\d{1,3})\s*%\s*([a-zа-яё\-]+)/gi;
  let m;
  while ((m = rePct.exec(t))) {
    const id = fiberIdFromRu(m[2]);
    if (!id) continue;
    shares[id] = (shares[id] || 0) + Number(m[1]);
  }
  const found = [];
  for (const [re, id] of FIBER_NAME_MAP) {
    if (re.test(t) && !found.includes(id)) found.push(id);
  }
  // «эко-кожа» матчит и faux, и leather — оставляем faux, если нет явной «натуральной кожи».
  if (
    found.includes('faux_leather') &&
    found.includes('leather') &&
    !/натуральн\S*\s+кож/.test(t)
  ) {
    const ix = found.indexOf('leather');
    if (ix >= 0) found.splice(ix, 1);
  }
  for (const id of Object.keys(shares)) {
    if (!found.includes(id)) found.push(id);
  }
  let detail = null;
  const firstShare = Object.entries(shares).sort((a, b) => b[1] - a[1])[0];
  if (firstShare) detail = { percent: firstShare[1], fiber: firstShare[0] };

  let natural_share = null;
  const shareSum = Object.values(shares).reduce((a, b) => a + b, 0);
  if (shareSum > 0) {
    let nat = 0;
    for (const [id, pct] of Object.entries(shares)) {
      if (NATURAL_FIBERS.has(id)) nat += pct;
    }
    natural_share = Math.min(100, Math.round(nat));
  } else if (found.length === 1 && NATURAL_FIBERS.has(found[0])) {
    // Один натуральный материал без % (напр. «натуральная кожа») — считаем 100%.
    natural_share = 100;
  } else if (found.length > 1 && found.every((f) => NATURAL_FIBERS.has(f))) {
    // Несколько только натуральных без долей — тоже 100%.
    natural_share = 100;
  }
  // Смесь натуральных + синтетических без % → natural_share неизвестен (не угадываем).

  if (!found.length && !detail) return unknown('material');
  return attr(
    'material',
    { fibers: found, detail, shares, natural_share },
    source,
    confidence
  );
}

function parseFitValue(text, source, confidence) {
  const t = norm(text);
  // Игнор советов «носите с прямыми джинсами» — не крой самого товара
  const stylingTip = /носите\s+[^.]*\s+с\s+(прямым|свободн|заужен|клеш)/.test(t);
  if (/\bslim\b|скинни|skinny|облегающ|притален|зауженн/.test(t) && !/облегчен/.test(t)) {
    return attr('fit', 'slim', source, confidence);
  }
  if (/клеш|flare|расклеш/.test(t)) return attr('fit', 'flare', source, confidence);
  if (/свободн|wide|oversize|оверсайз|багги|baggy|relaxed|расширя/.test(t)) {
    return attr('fit', 'relaxed', source, confidence);
  }
  if (!stylingTip && (/\bregular\b|прям(?:ые|ого|ой|ое)?\s+(крой|силуэт|брюк|джин|пальто)|прямого\s+кроя|прямого\s+силуэта|straight/.test(t))) {
    return attr('fit', 'straight', source, confidence);
  }
  if (/mom\b|мом\b/.test(t)) return attr('fit', 'mom', source, confidence);
  return unknown('fit');
}

function parseRiseValue(text, source, confidence) {
  const t = norm(text);
  if (/высок|high[- ]?rise|высокая\s+талия|high/.test(t)) {
    return attr('rise', 'high', source, confidence);
  }
  if (/низк|low[- ]?rise|low/.test(t)) return attr('rise', 'low', source, confidence);
  if (/средн|mid[- ]?rise|mid/.test(t)) return attr('rise', 'mid', source, confidence);
  return unknown('rise');
}

function parseStretchValue(text, source, confidence) {
  const t = norm(text);
  // Не считаем «эластичный пояс» / общую эластичность ткани без стрейч/эластана
  if (/стрейч|stretch|эластан|спандекс|лайкра/.test(t)) {
    return attr('stretch', true, source, confidence);
  }
  if (source !== SOURCE.title && /с\s+эластан|добавлением\s+эластан|elastane/.test(t)) {
    return attr('stretch', true, source, confidence);
  }
  return unknown('stretch');
}

function parseComfortValue(text, source, confidence) {
  const t = norm(text);
  if (/комфорт|удобн|мягк|амортиз/.test(t)) {
    return attr('comfort_signal', true, source, confidence);
  }
  return unknown('comfort_signal');
}

function parseBagFormat(text, source, confidence) {
  const t = norm(text);
  if (/кроссбоди|через\s+плечо|cross[- ]?body/.test(t)) {
    return attr('bag_format', 'crossbody', source, confidence);
  }
  if (/рюкзак|backpack/.test(t)) return attr('bag_format', 'backpack', source, confidence);
  if (/клатч|clutch/.test(t)) return attr('bag_format', 'clutch', source, confidence);
  if (/шоппер|shopper|tote/.test(t)) return attr('bag_format', 'tote', source, confidence);
  if (/поясн|waist\s*bag|бананк/.test(t)) return attr('bag_format', 'belt', source, confidence);
  if (/сумк/.test(t)) {
    // из title — inferred; из param/description — explicit bag
    const conf = source === SOURCE.title ? CONFIDENCE.inferred : confidence;
    return attr('bag_format', 'bag', source, conf);
  }
  return unknown('bag_format');
}

function parseCapacity(text, source, confidence) {
  const t = norm(text);
  if (/вмест|объ[её]м|литров|\d+\s*л\b|под\s+ноутбук|laptop/.test(t)) {
    return attr('capacity_signal', true, source, confidence);
  }
  return unknown('capacity_signal');
}

/**
 * Доставка/возврат: источник условий программы не определён —
 * не извлекаем из sales_notes для номинаций (критерий выключен).
 */
function extractDelivery() {
  return unknown('delivery');
}

function extractReturns() {
  return unknown('returns');
}

const MATERIAL_PARAM_RE = /^(состав|материал|основной\s+материал|material|composition|ткань)$/i;
const SEASON_PARAM_RE = /^(сезон|сезонность|season)$/i;
const INSULATION_PARAM_RE = /^(утеплител|наполнител|insulation|filler|утепление)/i;
const FIT_PARAM_RE = /^(посадк|крой|fit|силуэт|фасон)/i;
const RISE_PARAM_RE = /^(посадк|высота\s+посадк|rise|талия)/i;
const WATER_PARAM_RE = /^(водозащит|водооттал|мембран|waterproof|water)/i;
const STRETCH_PARAM_RE = /^(эластич|стрейч|stretch)/i;

function fromParams(entry, nameRe, parser, attrId) {
  const p = findParam(entry, nameRe);
  if (!p || !p.value) return unknown(attrId);
  return parser(p.value, SOURCE.feed_param, CONFIDENCE.explicit);
}

function fromDescription(entry, parser, attrId) {
  const desc = entry && entry.description ? String(entry.description) : '';
  if (!desc.trim()) return unknown(attrId);
  return parser(desc, SOURCE.feed_description, descConfidence(attrId));
}

function layered(entry, titleText, paramRe, parser, titleParser, attrId) {
  const fromP = paramRe ? fromParams(entry, paramRe, parser, attrId) : unknown(attrId);
  const fromD = fromDescription(entry, parser, attrId);
  const fromT = titleParser
    ? titleParser(titleText)
    : parser(titleText, SOURCE.title, CONFIDENCE.inferred);
  // Явный param > явный description > title (inferred). Не затирать explicit.
  return prefer(prefer(fromP, fromD), fromT);
}

function extractProductAttrs(entry, opts) {
  const options = opts || {};
  const titleText = entry && entry.title ? String(entry.title) : '';
  const money = extractPrice(entry);

  // Основной каталог после split: признаки уже посчитаны, сырых полей нет.
  if (
    entry &&
    entry.product_attrs &&
    entry.product_attrs.attrs &&
    !entry.description &&
    !(Array.isArray(entry.params) && entry.params.length)
  ) {
    const stored = entry.product_attrs;
    const category =
      stored.category_id
        ? { id: stored.category_id, label: stored.category_label }
        : resolveCategory(
            options.categoryHint || entry.category_title || entry.category,
            entry.title
          );
    const attrs = { ...stored.attrs };
    attrs.price = money.price;
    attrs.currency = money.currency;
    const defs = allAttrDefs(category && category.id ? category : category);
    const known = Object.keys(attrs).filter(
      (k) => attrs[k] && attrs[k].confidence && attrs[k].confidence !== CONFIDENCE.unknown
    ).length;
    return {
      category_id: (category && category.id) || stored.category_id || null,
      category_label: (category && category.label) || stored.category_label || null,
      attrs,
      completeness: stored.completeness != null ? stored.completeness : 0,
      known_attrs: stored.known_attrs != null ? stored.known_attrs : known,
      total_attrs: stored.total_attrs != null ? stored.total_attrs : defs.length,
      from_stored: true,
    };
  }

  const category = resolveCategory(
    options.categoryHint || (entry && entry.category_title) || (entry && entry.category),
    entry && entry.title
  );

  // Посадка/крой: один param может нести оба смысла — берём fit и rise отдельно по тексту значения.
  const fitParam = findParam(entry, FIT_PARAM_RE);
  const riseParam = findParam(entry, RISE_PARAM_RE) || fitParam;

  // Несколько param «Материал» (Finn Flare) склеиваем
  let material = unknown('material');
  const matParams = findAllParams(entry, MATERIAL_PARAM_RE);
  if (matParams.length) {
    const joined = matParams.map((p) => p.value).filter(Boolean).join('; ');
    material = parseMaterialValue(joined, SOURCE.feed_param, CONFIDENCE.explicit);
  }
  material = prefer(
    material,
    fromDescription(entry, parseMaterialValue, 'material')
  );
  material = prefer(
    material,
    parseMaterialValue(titleText, SOURCE.title, CONFIDENCE.inferred)
  );

  const season = layered(
    entry,
    titleText,
    SEASON_PARAM_RE,
    parseSeasonValue,
    extractSeasonFromTitle,
    'season'
  );

  const insulation = layered(
    entry,
    titleText,
    INSULATION_PARAM_RE,
    parseInsulationValue,
    extractInsulationFromTitle,
    'insulation'
  );

  const length = layered(
    entry,
    titleText,
    /^(длин|length)/i,
    parseLengthValue,
    (t) => parseLengthValue(t, SOURCE.title, CONFIDENCE.inferred),
    'length'
  );

  const water = layered(
    entry,
    titleText,
    WATER_PARAM_RE,
    parseWaterValue,
    (t) => parseWaterValue(t, SOURCE.title, CONFIDENCE.inferred),
    'water_protect'
  );

  const weight = layered(
    entry,
    titleText,
    /^(вес|лёгк|легк|weight)/i,
    parseWeightFeel,
    (t) => parseWeightFeel(t, SOURCE.title, CONFIDENCE.inferred),
    'weight_feel'
  );

  let fit = unknown('fit');
  if (fitParam && fitParam.value) {
    fit = parseFitValue(fitParam.value, SOURCE.feed_param, CONFIDENCE.explicit);
  }
  fit = prefer(fit, fromDescription(entry, parseFitValue, 'fit'));
  fit = prefer(fit, parseFitValue(titleText, SOURCE.title, CONFIDENCE.inferred));

  let rise = unknown('rise');
  if (riseParam && riseParam.value) {
    rise = parseRiseValue(riseParam.value, SOURCE.feed_param, CONFIDENCE.explicit);
  }
  rise = prefer(rise, fromDescription(entry, parseRiseValue, 'rise'));
  rise = prefer(rise, parseRiseValue(titleText, SOURCE.title, CONFIDENCE.inferred));

  let stretch = layered(
    entry,
    titleText,
    STRETCH_PARAM_RE,
    parseStretchValue,
    (t) => parseStretchValue(t, SOURCE.title, CONFIDENCE.inferred),
    'stretch'
  );
  // Эластан/спандекс/лайкра в составе → стрейч с тем же источником, что и material.
  if (!isKnown(stretch) && isKnown(material)) {
    const fibers = (material.value && material.value.fibers) || [];
    if (fibers.includes('elastane')) {
      stretch = attr('stretch', true, material.source, material.confidence);
    }
  }

  const comfort = layered(
    entry,
    titleText,
    /^(комфорт|comfort)/i,
    parseComfortValue,
    (t) => parseComfortValue(t, SOURCE.title, CONFIDENCE.inferred),
    'comfort_signal'
  );

  const bagFormat = layered(
    entry,
    titleText,
    /^(формат|тип\s+сумк|вид\s+сумк)/i,
    parseBagFormat,
    (t) => parseBagFormat(t, SOURCE.title, CONFIDENCE.inferred),
    'bag_format'
  );

  const capacity = layered(
    entry,
    titleText,
    /^(вместим|объ[её]м|capacity)/i,
    parseCapacity,
    (t) => parseCapacity(t, SOURCE.title, CONFIDENCE.inferred),
    'capacity_signal'
  );

  let upper = layered(
    entry,
    titleText,
    /^(материал\s+верха|верх|upper)/i,
    parseMaterialValue,
    (t) => parseMaterialValue(t, SOURCE.title, CONFIDENCE.inferred),
    'upper_material'
  );
  if (!isKnown(upper) && isKnown(material)) {
    upper = { ...material, id: 'upper_material' };
  } else if (isKnown(upper)) {
    upper = { ...upper, id: 'upper_material' };
  } else {
    upper = unknown('upper_material');
  }

  /** @type {Record<string, object>} */
  const attrs = {
    price: money.price,
    currency: money.currency,
    material,
    delivery: extractDelivery(),
    returns: extractReturns(),
    season,
    insulation,
    length,
    water_protect: water,
    weight_feel: weight,
    fit,
    rise,
    stretch,
    comfort_signal: comfort,
    upper_material: upper,
    bag_format: bagFormat,
    capacity_signal: capacity,
  };

  const defs = allAttrDefs(category);
  const known = defs.filter((d) => attrs[d.id] && attrs[d.id].confidence !== CONFIDENCE.unknown).length;
  const completeness = defs.length ? known / defs.length : 0;

  return {
    category_id: category ? category.id : null,
    category_label: category ? category.label : null,
    attrs,
    completeness: Math.round(completeness * 1000) / 1000,
    known_attrs: known,
    total_attrs: defs.length,
  };
}

module.exports = {
  extractProductAttrs,
  feedText,
  isKnown,
  CONFIDENCE,
  SOURCE,
  prefer,
  findParam,
  parseMaterialValue,
  parseSeasonValue,
};
