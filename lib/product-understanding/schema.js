'use strict';

/**
 * Единая схема: категория → допустимые признаки → источник → нормализация.
 * Источники только: поля фида, title, description (если есть). Без бренда/картинки.
 */

const CONFIDENCE = Object.freeze({
  explicit: 'explicit',
  inferred: 'inferred',
  unknown: 'unknown',
});

/** Общие признаки для всех категорий. */
const COMMON_ATTRS = [
  {
    id: 'price',
    label: 'Цена',
    required: true,
    sources: ['price', 'currency'],
    normalize: 'money_rub',
  },
  {
    id: 'currency',
    label: 'Валюта',
    required: true,
    sources: ['currency'],
    normalize: 'currency_code',
  },
  {
    id: 'material',
    label: 'Состав / материал',
    required: false,
    desirable: true,
    sources: ['material', 'composition', 'params', 'description', 'title'],
    normalize: 'material_tokens',
  },
  {
    id: 'delivery',
    label: 'Доставка',
    required: false,
    desirable: true,
    sources: ['delivery', 'sales_notes', 'params', 'description'],
    normalize: 'delivery_note',
  },
  {
    id: 'returns',
    label: 'Возврат',
    required: false,
    desirable: true,
    sources: ['sales_notes', 'params', 'description'],
    normalize: 'returns_note',
  },
];

/**
 * @typedef {{ id: string, label: string, required?: boolean, desirable?: boolean, sources: string[], normalize: string }} AttrDef
 */

/** @type {Record<string, { id: string, label: string, aliases: RegExp, required: AttrDef[], desirable: AttrDef[] }>} */
const CATEGORIES = {
  jacket: {
    id: 'jacket',
    label: 'куртка',
    aliases: /куртк|пуховик|бомбер|ветровк|косух|тренч|плащ|парка|дублёнк|дубленк|пальто/i,
    required: [
      ...COMMON_ATTRS.filter((a) => a.required),
      {
        id: 'season',
        label: 'Сезон',
        required: true,
        sources: ['params', 'description', 'title'],
        normalize: 'season',
      },
    ],
    desirable: [
      ...COMMON_ATTRS.filter((a) => a.desirable),
      {
        id: 'insulation',
        label: 'Утеплитель',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'insulation',
      },
      {
        id: 'length',
        label: 'Длина',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'length',
      },
      {
        id: 'water_protect',
        label: 'Водозащита',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'water_protect',
      },
      {
        id: 'weight_feel',
        label: 'Лёгкость (по названию)',
        desirable: true,
        sources: ['description', 'title'],
        normalize: 'weight_feel',
      },
    ],
  },
  jeans_pants: {
    id: 'jeans_pants',
    label: 'джинсы/брюки',
    aliases: /джинсы?|брюк|штаны?|карго|чинос|leggings|леггинс|trousers|pants/i,
    required: [...COMMON_ATTRS.filter((a) => a.required)],
    desirable: [
      ...COMMON_ATTRS.filter((a) => a.desirable),
      {
        id: 'fit',
        label: 'Посадка / крой',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'fit',
      },
      {
        id: 'rise',
        label: 'Пояс / высота посадки',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'rise',
      },
      {
        id: 'stretch',
        label: 'Эластичность',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'stretch',
      },
      {
        id: 'season',
        label: 'Сезонность',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'season',
      },
    ],
  },
  shoes: {
    id: 'shoes',
    label: 'обувь',
    // Тип обуви (не «для обуви» / уход). «обув» одно — шум, см. FOOTWEAR_TYPE / isShoeCareOrAccessory.
    aliases: /кроссов|ботин|сапог|туфл|кед|лофер|мокасин|слипон|босонож|sandal|sneaker|boot|полуботин|балетк|тапоч|шлёпан|шлепан|топсайдер|дерби|оксфорд|ботфорт|сникер|эспадрил|полусапог|ботильо/i,
    required: [...COMMON_ATTRS.filter((a) => a.required)],
    desirable: [
      ...COMMON_ATTRS.filter((a) => a.desirable),
      {
        id: 'season',
        label: 'Сезон',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'season',
      },
      {
        id: 'upper_material',
        label: 'Материал верха',
        desirable: true,
        sources: ['material', 'params', 'description', 'title'],
        normalize: 'material_tokens',
      },
      {
        id: 'water_protect',
        label: 'Водозащита / мембрана',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'water_protect',
      },
      {
        id: 'comfort_signal',
        label: 'Комфорт (явные слова)',
        desirable: true,
        sources: ['description', 'title'],
        normalize: 'comfort_signal',
      },
    ],
  },
  bag_accessory: {
    id: 'bag_accessory',
    label: 'сумка/аксессуар',
    aliases: /сумк|рюкзак|клатч|портфел|поуч|кроссбоди|через\s+плечо|кошел|портмоне|кардхолдер|cardholder|поясн\w*\s+сумк|шоппер|shopper|tote|бананк/i,
    required: [...COMMON_ATTRS.filter((a) => a.required)],
    desirable: [
      ...COMMON_ATTRS.filter((a) => a.desirable),
      {
        id: 'bag_format',
        label: 'Формат',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'bag_format',
      },
      {
        id: 'capacity_signal',
        label: 'Вместимость (явные слова)',
        desirable: true,
        sources: ['params', 'description', 'title'],
        normalize: 'capacity_signal',
      },
    ],
  },
};

/**
 * Уход/аксессуары «для обуви», не сама обувь.
 * Раньше aliases содержали «обув» → салфетки/губки попадали в shoes и в «ниже по цене».
 */
function isShoeCareOrAccessory(text) {
  const t = String(text || '');
  return /уход\s+за\s+обув|для\s+ухода\s+за\s+обув|салфетк|губк\w*.*обув|обув\w*.*губк|антисоль|крем\s+для\s+обув|шампунь\s+для\s+обув|ластик|спрей\s+для\s+обув|пена\s+для\s+обув|дезодор\w*.*обув|пропитк\w*\s+для\s+обув|вкладыш\w*\s+для\s+обув|подпяточник|брошь\s+на\s+обув|шнурк\w*\s+для\s+обув|стельк\w*\s+для\s+обув|средств\w*\s+для\s+обув|набор\s+для\s+ухода\s+за\s+обув|набор\s+(?:влажных\s+)?салфеток\s+для\s+обув|набор\s+для\s+обув|чистящ\w*.*обув/i.test(
    t
  );
}

/** Чехлы/органайзеры «для сумки» и товары, где сумка — комплект к другому изделию. */
function isBagCareOrAccessory(text) {
  const t = String(text || '');
  return /органайзер\s+для\s+сумк|чехол\s+для\s+сумк|набор\s+для\s+сумк|вкладыш\S*\s+для\s+сумк|рем(?:ень|ня)\s+для\s+сумк|термобутыл\S*\s+с\s+сумк|термокруж\S*\s+с\s+сумк|бутылк\S*\s+с\s+сумк/i.test(
    t
  );
}

function isFootwearProduct(text) {
  const t = String(text || '');
  if (isShoeCareOrAccessory(t)) return false;
  return CATEGORIES.shoes.aliases.test(t);
}

function isBagProduct(text) {
  const t = String(text || '');
  if (isBagCareOrAccessory(t)) return false;
  // «Органайзер для сумки» — не сумка; отсекаем фразу «для сумки» и проверяем остаток.
  if (/для\s+сумк/i.test(t)) {
    const withoutFor = t.replace(/для\s+сумк\w*/gi, ' ');
    if (!CATEGORIES.bag_accessory.aliases.test(withoutFor)) return false;
  }
  return CATEGORIES.bag_accessory.aliases.test(t);
}

function resolveCategory(categoryHint, title) {
  const titleOnly = String(title || '');
  // Hint категории не должен сам по себе классифицировать title ухода («для обуви»).
  // Для фиксации focusCat из запроса используйте categoryIdFromHint().
  const hay = String(categoryHint || '') + ' ' + titleOnly;
  // Порядок важен: куртка раньше джинсов (джинсовая куртка).
  if (/джинсов\w*\s+куртк|denim\s+jacket/i.test(hay)) return CATEGORIES.jacket;
  if (CATEGORIES.jacket.aliases.test(hay) && !/джинсы?\b|брюк|штаны?/i.test(hay.replace(/джинсов\w*\s+куртк/gi, ''))) {
    if (/куртк|пуховик|бомбер|ветровк|косух|тренч|плащ|парка|пальто/i.test(hay)) {
      return CATEGORIES.jacket;
    }
  }
  if (CATEGORIES.jacket.aliases.test(hay) && /куртк|пуховик|бомбер|ветровк|косух|тренч|плащ|парка|пальто/i.test(hay)) {
    return CATEGORIES.jacket;
  }
  // Категорию shoes/bag определяем по title (hint «обувь» не должен тащить уход).
  if (isFootwearProduct(titleOnly) || (isFootwearProduct(hay) && !isShoeCareOrAccessory(titleOnly))) {
    return CATEGORIES.shoes;
  }
  if (isBagProduct(titleOnly) || (isBagProduct(hay) && !isBagCareOrAccessory(titleOnly))) {
    return CATEGORIES.bag_accessory;
  }
  if (CATEGORIES.jeans_pants.aliases.test(hay)) return CATEGORIES.jeans_pants;
  if (CATEGORIES.jacket.aliases.test(hay)) return CATEGORIES.jacket;
  return null;
}

function allAttrDefs(category) {
  if (!category) return COMMON_ATTRS.slice();
  const map = new Map();
  for (const a of [].concat(category.required || [], category.desirable || [])) {
    map.set(a.id, a);
  }
  return [...map.values()];
}

/** Id категории из текстового hint запроса (куртка/обувь/…), без анализа title. */
function categoryIdFromHint(hint) {
  const h = String(hint || '')
    .trim()
    .toLowerCase()
    .replace(/ё/g, 'е');
  if (!h) return null;
  // Полная фраза запроса («обувь с защитой…»), не только точное слово.
  if (
    (/^обувь$|^обув$/.test(h) || /(^|\s)обувь(\s|$)/.test(h) || CATEGORIES.shoes.aliases.test(h)) &&
    !isShoeCareOrAccessory(h)
  ) {
    return 'shoes';
  }
  if (/куртк|пуховик|бомбер|ветровк|парк/.test(h) && !/джинсы?\b|брюк|штаны?/.test(h)) {
    return 'jacket';
  }
  if (/^джинсы$|^брюки$|^штаны$/.test(h) || /джинсы?|брюк|штаны?/.test(h)) return 'jeans_pants';
  if (/^сумка$|^аксессуар$|^рюкзак$/.test(h) || CATEGORIES.bag_accessory.aliases.test(h)) {
    if (!isBagCareOrAccessory(h)) return 'bag_accessory';
  }
  const resolved = resolveCategory(null, h);
  return resolved ? resolved.id : null;
}

module.exports = {
  CONFIDENCE,
  COMMON_ATTRS,
  CATEGORIES,
  resolveCategory,
  categoryIdFromHint,
  allAttrDefs,
  isShoeCareOrAccessory,
  isBagCareOrAccessory,
  isFootwearProduct,
  isBagProduct,
};
