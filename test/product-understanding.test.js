'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  extractProductAttrs,
  pickObjectiveLeaders,
  CONFIDENCE,
} = require('../lib/product-understanding');

test('extract: цена explicit, без материала — unknown', () => {
  const r = extractProductAttrs({
    title: 'Куртка синяя',
    price: 5000,
    currency: 'RUB',
  });
  assert.equal(r.attrs.price.confidence, CONFIDENCE.explicit);
  assert.equal(r.attrs.material.confidence, CONFIDENCE.unknown);
  assert.equal(r.attrs.material.value, null);
});

test('extract: не угадывает по бренду', () => {
  const r = extractProductAttrs({
    title: 'Куртка Finn Flare',
    price: 4000,
    currency: 'RUB',
    marketplace: 'Finn Flare',
    brand: 'Finn Flare',
  });
  assert.equal(r.attrs.insulation.confidence, CONFIDENCE.unknown);
  assert.equal(r.attrs.season.confidence, CONFIDENCE.unknown);
});

test('extract: водоотталкивающая + зима из названия → inferred (title)', () => {
  const r = extractProductAttrs({
    title: 'Зимняя водоотталкивающая куртка с утеплителем',
    price: 7990,
    currency: 'RUB',
  });
  assert.equal(r.category_id, 'jacket');
  assert.equal(r.attrs.water_protect.value, true);
  assert.equal(r.attrs.water_protect.source, 'title');
  assert.equal(r.attrs.water_protect.confidence, CONFIDENCE.inferred);
  assert.ok(r.attrs.season.confidence !== CONFIDENCE.unknown);
  assert.equal(r.attrs.season.source, 'title');
});

test('extract: params побеждают title; explicit не затирается', () => {
  const r = extractProductAttrs({
    title: 'Летняя куртка',
    price: 5000,
    currency: 'RUB',
    params: [
      { name: 'Сезон', value: 'зима' },
      { name: 'Состав', value: '80% шерсть 20% полиэстер' },
      { name: 'Утеплитель', value: 'пух' },
    ],
    description: 'демисезонная модель',
  });
  assert.equal(r.attrs.season.value, 'winter');
  assert.equal(r.attrs.season.source, 'feed_param');
  assert.equal(r.attrs.season.confidence, CONFIDENCE.explicit);
  assert.equal(r.attrs.material.source, 'feed_param');
  assert.equal(r.attrs.material.confidence, CONFIDENCE.explicit);
  assert.equal(r.attrs.insulation.value, 'down');
  assert.equal(r.attrs.insulation.source, 'feed_param');
});

test('extract: description — water/season inferred; отрицание не даёт water', () => {
  const r = extractProductAttrs({
    title: 'Куртка синяя',
    price: 4000,
    currency: 'RUB',
    description: 'водоотталкивающая мембрана, демисезон',
  });
  assert.equal(r.attrs.water_protect.value, true);
  assert.equal(r.attrs.water_protect.source, 'feed_description');
  assert.equal(r.attrs.water_protect.confidence, CONFIDENCE.inferred);
  assert.equal(r.attrs.season.value, 'midseason');
  assert.equal(r.attrs.season.source, 'feed_description');
  assert.equal(r.attrs.season.confidence, CONFIDENCE.inferred);

  const neg = extractProductAttrs({
    title: 'Куртка-авиатор',
    price: 5000,
    currency: 'RUB',
    description: 'не обладает водонепроницаемыми свойствами и не рекомендован для носки под дождем',
  });
  assert.equal(neg.attrs.water_protect.confidence, CONFIDENCE.unknown);

  const noneIns = extractProductAttrs({
    title: 'Майка',
    price: 1000,
    currency: 'RUB',
    description: 'которому нет аналога на рынке, мягкая ткань',
  });
  assert.notEqual(noneIns.attrs.insulation.value, 'none');
});

test('category: уход за обувью не в shoes', () => {
  const care = [
    'Набор для ухода за обувью из двух губок, черный и бесцветный',
    'Салфетки влажные для обуви «Антисоль»',
    'Губка для обуви из гладкой кожи, бесцветная',
    'Дезодорант для обуви, 250 мл',
    'Вкладыши для обуви от натирания',
    'Подпяточник для обуви от натирания',
    'Защитная пропитка для обуви 2mood, 250 мл',
  ];
  for (const title of care) {
    const r = extractProductAttrs({ title, price: 100, currency: 'RUB' }, { categoryHint: 'обувь' });
    assert.notEqual(r.category_id, 'shoes', title);
  }
  const shoe = extractProductAttrs({
    title: 'Кроссовки из натуральной кожи со стелькой Airmotion',
    price: 5000,
    currency: 'RUB',
  });
  assert.equal(shoe.category_id, 'shoes');
});

test('category: органайзер для сумки не в bag_accessory', () => {
  const r = extractProductAttrs({
    title: 'Органайзер для сумки',
    price: 500,
    currency: 'RUB',
  });
  assert.notEqual(r.category_id, 'bag_accessory');
  const bottle = extractProductAttrs({
    title: 'Термобутылка с сумкой изумрудного цвета',
    price: 4980,
    currency: 'RUB',
  });
  assert.notEqual(bottle.category_id, 'bag_accessory');
  const bag = extractProductAttrs({
    title: 'Сумка из плотного фетра',
    price: 1299,
    currency: 'RUB',
  });
  assert.equal(bag.category_id, 'bag_accessory');
});

test('criteria: delivery_return временно выключен', () => {
  const { criteriaForCategory, getCriterion } = require('../lib/product-understanding/criteria');
  const list = criteriaForCategory('jacket');
  assert.ok(!list.some((c) => c.id === 'delivery_return'));
  const c = getCriterion('delivery_return');
  assert.equal(c.enabled, false);
  assert.equal(c.source_status, 'источник не определён');
});

test('pick: не больше 2 с одного магазина; причина проверяемая', () => {
  const rows = [];
  for (let i = 0; i < 5; i++) {
    rows.push({
      id: 'a' + i,
      title: 'Зимняя куртка пуховик ' + i,
      price: 3000 + i * 100,
      currency: 'RUB',
      marketplace: 'ShopA',
    });
  }
  rows.push({
    id: 'b1',
    title: 'Лёгкая куртка тонкая',
    price: 2500,
    currency: 'RUB',
    marketplace: 'ShopB',
  });
  rows.push({
    id: 'c1',
    title: 'Демисезонная куртка',
    price: 4500,
    currency: 'RUB',
    marketplace: 'ShopC',
  });
  const res = pickObjectiveLeaders(rows, { max: 5, maxPerShop: 2, forceCategory: 'jacket' });
  const byShop = {};
  for (const it of res.items) {
    const k = it.marketplace;
    byShop[k] = (byShop[k] || 0) + 1;
    assert.ok(it.best_for && it.best_for.reason);
    assert.ok(!/лучш(ее|ее|ее)\s+качеств/i.test(it.best_for.reason));
    assert.ok(it.selection_why);
  }
  for (const [shop, n] of Object.entries(byShop)) {
    assert.ok(n <= 2, shop + '=' + n);
  }
});

test('pick: без данных по критерию — не попадает в номинацию', () => {
  const rows = [
    {
      id: '1',
      title: 'Вещь без признаков',
      price: 1000,
      currency: 'RUB',
      marketplace: 'X',
    },
  ];
  const res = pickObjectiveLeaders(rows, { max: 5, forceCategory: 'jacket' });
  // price_low может взять; warmest/midseason/lightest — нет
  const ids = res.items.map((i) => i.best_for && i.best_for.id);
  assert.ok(!ids.includes('warmest'));
  assert.ok(!ids.includes('midseason'));
  assert.ok(!ids.includes('lightest'));
});

test('pick: categoryOnly + один магазин → extra_nominations без обхода лимита 2', () => {
  const rows = [
    {
      id: 's1',
      title: 'Ботинки из натуральной кожи с мембраной водозащита',
      price: 9000,
      currency: 'RUB',
      marketplace: 'ShopOne',
      description: 'Состав: натуральная кожа 100%. Водозащита.',
      params: [
        { name: 'Состав', value: 'натуральная кожа 100%' },
        { name: 'Водозащита', value: 'да' },
      ],
    },
    {
      id: 's2',
      title: 'Туфли текстиль',
      price: 1500,
      currency: 'RUB',
      marketplace: 'ShopOne',
    },
    {
      id: 's3',
      title: 'Ботинки зимние утепленные натуральной шерстью',
      price: 6290,
      currency: 'RUB',
      marketplace: 'ShopOne',
      description: 'Утеплитель: натуральная шерсть',
    },
    {
      id: 's4',
      title: 'Полуботинки из натуральной кожи',
      price: 1890,
      currency: 'RUB',
      marketplace: 'ShopOne',
      params: [{ name: 'Состав', value: 'натуральная кожа 100%' }],
    },
  ];
  const res = pickObjectiveLeaders(rows, {
    max: 5,
    maxPerShop: 2,
    forceCategory: 'shoes',
    categoryOnly: true,
  });
  assert.ok(res.items.length <= 2);
  assert.ok(Array.isArray(res.extra_nominations));
  if (res.nomination_winners > res.items.length) {
    assert.ok(res.extra_nominations.length >= 1);
    const shown = new Set();
    for (const it of res.items) {
      for (const b of it.best_for_list || []) shown.add(b.id);
    }
    for (const n of res.extra_nominations) {
      assert.ok(!shown.has(n.criterion_id));
    }
  }
});
