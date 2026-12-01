'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildNeedModel, matchNeeds } = require('../lib/need-match');
const Saved = require('../js/saved-items');

const NOW = Date.parse('2026-11-15T12:40:00.000Z');

function fixtureCatalog() {
  return {
    fetched_at: '2026-11-15T12:33:44.108Z',
    marketplaces: {
      ozon: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      lamoda: { status: 'error', last_success_at: '2026-11-11T19:26:47.552Z' },
    },
    items: [
      {
        schema_version: 2,
        provider: 'admitad',
        source_id: 24991,
        product_id: 101,
        marketplace: 'Ozon',
        marketplace_key: 'ozon',
        store_title: 'Shop',
        title: 'Сумка кожаная коричневая дорожная',
        price: 4500,
        currency: null,
        category_title: 'Аксессуары',
        // Материал из params фида — для номинаций natural_* без валюты (title alone не считается).
        params: [{ name: 'Состав', value: 'натуральная кожа 100%' }],
        description: 'Состав: натуральная кожа 100%.',
        tracking_link: 'https://takprdm.ru/a',
        external_link: 'https://www.ozon.ru/a',
        image_url: 'https://ir.ozone.ru/a.jpg',
        legal_text: 'Реклама. ООО Тест. Erid: aaa',
        fetched_at: '2026-11-15T12:33:44.108Z',
      },
      {
        schema_version: 2,
        provider: 'admitad',
        source_id: 24991,
        product_id: 102,
        marketplace: 'Ozon',
        marketplace_key: 'ozon',
        store_title: 'Shop',
        title: 'Портмоне мужское кожаное',
        price: 3000,
        currency: null,
        category_title: 'Аксессуары',
        params: [{ name: 'Состав', value: 'натуральная кожа 100%' }],
        description: 'Состав: натуральная кожа 100%.',
        tracking_link: 'https://takprdm.ru/b',
        external_link: 'https://www.ozon.ru/b',
        image_url: 'https://ir.ozone.ru/b.jpg',
        legal_text: 'Реклама. ООО Тест. Erid: bbb',
        fetched_at: '2026-11-15T12:33:44.108Z',
      },
      {
        schema_version: 2,
        provider: 'admitad',
        source_id: 24991,
        product_id: 103,
        marketplace: 'Ozon',
        marketplace_key: 'ozon',
        store_title: 'Shop',
        title: 'Кардхолдер из натуральной кожи',
        price: 1500,
        currency: null,
        category_title: 'Аксессуары',
        params: [{ name: 'Состав', value: 'натуральная кожа 100%' }],
        description: 'Состав: натуральная кожа 100%.',
        tracking_link: 'https://takprdm.ru/c',
        external_link: 'https://www.ozon.ru/c',
        image_url: 'https://ir.ozone.ru/c.jpg',
        legal_text: 'Реклама. ООО Тест. Erid: ccc',
        fetched_at: '2026-11-15T12:33:44.108Z',
      },
      {
        schema_version: 2,
        provider: 'admitad',
        source_id: 24991,
        product_id: 201,
        marketplace: 'Lamoda',
        marketplace_key: 'lamoda',
        store_title: 'lamoda ru',
        title: 'Сумка дорожная Pais',
        price: 4893,
        currency: null,
        category_title: 'Аксессуары',
        tracking_link: 'https://takprdm.ru/l',
        external_link: 'https://www.lamoda.ru/l',
        image_url: 'https://a.lmcdn.ru/l.jpg',
        legal_text: 'Реклама. ООО Тест. Erid: lll',
        fetched_at: '2026-11-11T19:26:47.552Z',
      },
    ],
  };
}

test('модель запроса: бюджет обязателен, размер неизвестен', () => {
  const model = buildNeedModel(
    { category: 'сумка', budget_max: 5000, size: 'M', search_phrase: 'сумка' },
    'сумка до 5000 размер M'
  );
  assert.equal(model.category, 'сумка');
  assert.ok(model.must.some((m) => m.field === 'budget' && m.hard));
  assert.ok(model.unknown.some((u) => u.field === 'size'));
});

test('обычный подбор: до пяти, без случайных товаров', () => {
  const res = matchNeeds(
    fixtureCatalog(),
    { search_phrase: 'сумка', category: 'сумка' },
    { max: 5, isProd: true, maxAgeHours: 72, nowMs: NOW, raw_query: 'сумка' }
  );
  assert.ok(res.items.length <= 5);
  // Без валюты в фиде цена не номинируется; лидеры по материалу из params фида (title alone не считается).
  assert.ok(res.items.length >= 1, 'reason=' + res.reason);
  assert.match(res.items[0].title, /Сумка|кожан|кож/i);
  // match_notes убраны sanitizePublicOffer; публичная причина — best_for / selection_why.
  assert.ok(res.items[0].best_for && res.items[0].best_for.id);
  assert.ok(res.items[0].selection_why);
  assert.equal(
    res.items.some((it) => /Lamoda|Pais/i.test(it.title)),
    false
  );
  assert.equal(res.mix.mode, 'objective_by_attrs');
  assert.ok(res.how_we_choose);
});

test('исключение и альтернативы', () => {
  const cat = fixtureCatalog();
  // Даём валюту, чтобы были номинации по цене+материалу.
  for (const it of cat.items) it.currency = 'RUB';
  const first = matchNeeds(
    cat,
    { search_phrase: 'кожа', category: 'сумка' },
    { max: 5, isProd: true, maxAgeHours: 72, nowMs: NOW, raw_query: 'кожаная сумка' }
  );
  assert.ok(first.items.length >= 1, 'reason=' + first.reason);
  const id = first.items[0].id;
  const next = matchNeeds(
    cat,
    { search_phrase: 'кожа', category: 'сумка' },
    {
      max: 5,
      isProd: true,
      maxAgeHours: 72,
      nowMs: NOW,
      raw_query: 'кожаная сумка',
      exclude_ids: [id],
    }
  );
  assert.equal(next.items.some((it) => it.id === id), false);
  assert.equal(next.actions.reset_exclusions, true);
});

test('исчерпание после исключений', () => {
  // Один номинируемый SKU: после exclude пул лидеров пуст (не category-only со всей полкой сумок).
  const cat = {
    fetched_at: '2026-11-15T12:33:44.108Z',
    marketplaces: {
      ozon: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
    },
    items: [
      {
        schema_version: 2,
        provider: 'admitad',
        source_id: 24991,
        product_id: 103,
        marketplace: 'Ozon',
        marketplace_key: 'ozon',
        store_title: 'Shop',
        title: 'Кардхолдер из натуральной кожи',
        price: 1500,
        currency: 'RUB',
        category_title: 'Аксессуары',
        params: [{ name: 'Состав', value: 'натуральная кожа 100%' }],
        description: 'Состав: натуральная кожа 100%.',
        tracking_link: 'https://takprdm.ru/c',
        external_link: 'https://www.ozon.ru/c',
        image_url: 'https://ir.ozone.ru/c.jpg',
        legal_text: 'Реклама. ООО Тест. Erid: ccc',
        fetched_at: '2026-11-15T12:33:44.108Z',
      },
    ],
  };
  const all = matchNeeds(
    cat,
    { search_phrase: 'кардхолдер', category: 'сумка' },
    { max: 5, isProd: true, maxAgeHours: 72, nowMs: NOW, raw_query: 'кардхолдер кожаный' }
  );
  const ids = all.items.map((it) => it.id);
  assert.ok(ids.length >= 1, 'need at least one leader before exclude');
  const empty = matchNeeds(
    cat,
    { search_phrase: 'кардхолдер', category: 'сумка' },
    {
      max: 5,
      isProd: true,
      maxAgeHours: 72,
      nowMs: NOW,
      raw_query: 'кардхолдер кожаный',
      exclude_ids: ids,
    }
  );
  assert.equal(empty.items.length, 0);
  assert.ok(
    empty.reason === 'exhausted_after_exclusions' || empty.reason === 'insufficient_attrs',
    empty.reason
  );
});

test('жёсткий бюджет без валюты', () => {
  const res = matchNeeds(
    fixtureCatalog(),
    { search_phrase: 'сумка', budget_max: 5000 },
    { max: 5, isProd: true, maxAgeHours: 72, nowMs: NOW, raw_query: 'сумка до 5000' }
  );
  assert.equal(res.items.length, 0);
  assert.equal(res.reason, 'budget_currency_unconfirmed');
  assert.match(res.note, /валют/i);
});

test('просроченный источник не попадает в подбор', () => {
  const res = matchNeeds(
    fixtureCatalog(),
    { search_phrase: 'Pais' },
    { max: 5, isProd: true, maxAgeHours: 72, nowMs: NOW, raw_query: 'Pais' }
  );
  assert.equal(res.items.length, 0);
  assert.equal(res.reason, 'stale_source_only');
  assert.equal(
    res.note,
    'Предложения по этому запросу временно не показываем: данные магазина требуют обновления.'
  );
});

test('состояние подбора хранится отдельно от избранного', () => {
  const storage = Saved.createMemoryStorage({
    'vishfind-saved': JSON.stringify([{ id: 'keep', type: 'query', query: 'сумка', item: 'Сумка' }]),
  });
  const written = Saved.writeNeedMatch(storage, {
    query: 'сумка',
    exclude_ids: ['takprodam:24991:ozon:101'],
  });
  assert.equal(written.ok, true);
  const loaded = Saved.loadNeedMatch(storage);
  assert.equal(loaded.state.query, 'сумка');
  assert.equal(loaded.state.exclude_ids.length, 1);
  assert.equal(JSON.parse(storage.getItem('vishfind-saved')).length, 1);
});

test('кнопки без данных: нет качественнее/дешевле', () => {
  const res = matchNeeds(
    fixtureCatalog(),
    { search_phrase: 'портмоне' },
    { max: 5, isProd: true, maxAgeHours: 72, nowMs: NOW, raw_query: 'портмоне' }
  );
  assert.equal(res.actions.can_filter_quality, false);
  assert.equal(res.actions.can_filter_cheaper, false);
  assert.equal(res.actions.edit_requirements, true);
});

function multiBrandBagCatalog() {
  const mk = (id, marketplace, title) => ({
    schema_version: 2,
    provider: 'admitad',
    source_id: 1,
    product_id: id,
    marketplace,
    marketplace_key: String(marketplace).toLowerCase().replace(/\s+/g, '_'),
    store_title: marketplace,
    title,
    price: 1000 + id,
    currency: 'RUB',
    category_title: 'Аксессуары',
    tracking_link: 'https://example.test/' + id,
    external_link: 'https://shop.test/' + id,
    image_url: 'https://img.test/' + id + '.jpg',
    legal_text: 'Реклама',
    fetched_at: '2026-11-15T12:33:44.108Z',
  });
  return {
    fetched_at: '2026-11-15T12:33:44.108Z',
    marketplaces: {
      finn_flare: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      '2mood': { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      shopping_live: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      waistline: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      rieker: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
    },
    items: [
      mk(1, 'Finn Flare', 'Сумка кожаная Finn 1'),
      mk(2, 'Finn Flare', 'Сумка кожаная Finn 2'),
      mk(3, 'Finn Flare', 'Сумка кожаная Finn 3'),
      mk(4, 'Finn Flare', 'Сумка кожаная Finn 4'),
      mk(5, 'Finn Flare', 'Сумка кожаная Finn 5'),
      mk(6, '2MOOD', 'Сумка кожаная Mood 1'),
      mk(7, 'Shopping Live', 'Сумка кожаная Live 1'),
      mk(10, 'Shopping Live', 'Сумка кожаная Live 2'),
      mk(8, 'Waistline RU', 'Сумка кожаная Waist 1'),
      mk(9, 'Rieker', 'Сумка кожаная Rieker 1'),
    ],
  };
}

test('без бренда в запросе: микс разных брендов, не 5 одного', () => {
  const res = matchNeeds(
    multiBrandBagCatalog(),
    { search_phrase: 'сумка', category: 'сумка' },
    { max: 5, isProd: false, raw_query: 'сумка кожаная' }
  );
  assert.ok(res.items.length >= 1);
  assert.ok(res.items.length <= 5);
  const brands = res.items.map((it) => String(it.brand || it.marketplace));
  const counts = {};
  for (const b of brands) counts[b] = (counts[b] || 0) + 1;
  for (const [b, n] of Object.entries(counts)) assert.ok(n <= 2, b + '=' + n);
  assert.equal(res.mix.mode, 'objective_by_attrs');
});

test('без бренда: крупные фиды не вытесняют остальные магазины из пула', () => {
  const mk = (id, marketplace, title) => ({
    schema_version: 2,
    provider: 'admitad',
    source_id: 1,
    product_id: id,
    marketplace,
    marketplace_key: String(marketplace).toLowerCase().replace(/\s+/g, '_'),
    brand: null,
    store_title: marketplace,
    title,
    price: 2000 + id,
    currency: 'RUB',
    category_title: 'Одежда',
    tracking_link: 'https://example.test/' + id,
    external_link: 'https://shop.test/' + id,
    image_url: 'https://img.test/' + id + '.jpg',
    legal_text: 'Реклама',
    fetched_at: '2026-11-15T12:33:44.108Z',
  });
  const items = [];
  let id = 1;
  for (let i = 0; i < 40; i++) items.push(mk(id++, 'Finn Flare', 'Куртка зимняя FF ' + i));
  for (let i = 0; i < 40; i++) items.push(mk(id++, 'Shopping Live', 'Куртка зимняя SL ' + i));
  items.push(mk(id++, '2MOOD', 'Куртка зимняя Mood'));
  items.push(mk(id++, 'Waistline RU', 'Куртка зимняя Waist'));
  items.push(mk(id++, 'Rieker', 'Куртка зимняя Rieker'));
  const catalog = {
    fetched_at: '2026-11-15T12:33:44.108Z',
    marketplaces: {
      finn_flare: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      shopping_live: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      '2mood': { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      waistline: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      rieker: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
    },
    items,
  };
  const res = matchNeeds(
    catalog,
    { search_phrase: 'куртка', category: 'куртка' },
    { max: 5, isProd: false, raw_query: 'зимняя куртка' }
  );
  assert.ok(res.items.length >= 2);
  assert.ok(res.items.length <= 5);
  const counts = {};
  for (const it of res.items) {
    const k = String(it.brand || it.marketplace);
    counts[k] = (counts[k] || 0) + 1;
  }
  for (const [k, n] of Object.entries(counts)) assert.ok(n <= 2, k + '=' + n);
  // Крупные фиды не должны занять все слоты при наличии других магазинов с признаками.
  assert.ok(Object.keys(counts).length >= 2, JSON.stringify(counts));
});

test('с брендом в запросе: 3 своего и по 1 с разных альтернативных', () => {
  const res = matchNeeds(
    multiBrandBagCatalog(),
    {
      search_phrase: 'сумка finn flare',
      category: 'сумка',
      brand: 'Finn Flare',
      brands: ['Finn Flare'],
    },
    { max: 5, isProd: false, raw_query: 'сумка finn flare' }
  );
  assert.equal(res.items.length, 5);
  const own = res.items.filter((it) => /finn\s*flare/i.test(String(it.brand || it.marketplace)));
  const alt = res.items.filter((it) => !/finn\s*flare/i.test(String(it.brand || it.marketplace)));
  assert.equal(own.length, 3);
  assert.equal(alt.length, 2);
  const altBrands = new Set(alt.map((it) => String(it.brand || it.marketplace)));
  assert.equal(altBrands.size, 2, [...altBrands].join(','));
  assert.equal(res.mix.mode, 'brand_primary_alt');
});

test('без бренда: не схема 3+2 одного доминирующего магазина', () => {
  const mk = (id, marketplace, title) => ({
    schema_version: 2,
    provider: 'admitad',
    source_id: 1,
    product_id: id,
    marketplace,
    marketplace_key: String(marketplace).toLowerCase().replace(/\s+/g, '_'),
    brand: null,
    store_title: marketplace,
    title,
    price: 2000 + id,
    currency: 'RUB',
    category_title: 'Одежда',
    tracking_link: 'https://example.test/' + id,
    external_link: 'https://shop.test/' + id,
    image_url: 'https://img.test/' + id + '.jpg',
    legal_text: 'Реклама',
    fetched_at: '2026-11-15T12:33:44.108Z',
  });
  const catalog = {
    fetched_at: '2026-11-15T12:33:44.108Z',
    marketplaces: {
      finn_flare: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      mood: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
    },
    items: [
      mk(1, 'Finn Flare', 'Куртка джинсовая синяя 1'),
      mk(2, 'Finn Flare', 'Куртка джинсовая синяя 2'),
      mk(3, 'Finn Flare', 'Куртка джинсовая синяя 3'),
      mk(4, 'Finn Flare', 'Куртка джинсовая синяя 4'),
      mk(5, 'Finn Flare', 'Куртка джинсовая синяя 5'),
      mk(6, '2MOOD', 'Куртка джинсовая чёрная Mood'),
    ],
  };
  const res = matchNeeds(
    catalog,
    { search_phrase: 'куртка', category: 'куртка' },
    { max: 5, isProd: false, raw_query: 'куртка джинсовая' }
  );
  assert.ok(res.items.length >= 1);
  const byBrand = {};
  for (const it of res.items) {
    const k = String(it.brand || it.marketplace);
    byBrand[k] = (byBrand[k] || 0) + 1;
  }
  for (const [brand, n] of Object.entries(byBrand)) {
    assert.ok(n <= 2, brand + '=' + n);
  }
  assert.equal(res.mix.mode, 'objective_by_attrs');
});

test('джинсы не подменяются джинсовой курткой', () => {
  const mk = (id, marketplace, title) => ({
    schema_version: 2,
    provider: 'admitad',
    source_id: 1,
    product_id: id,
    marketplace,
    marketplace_key: String(marketplace).toLowerCase().replace(/\s+/g, '_'),
    brand: marketplace,
    store_title: marketplace,
    title,
    price: 3000 + id,
    currency: 'RUB',
    category_title: 'Одежда',
    tracking_link: 'https://example.test/' + id,
    external_link: 'https://shop.test/' + id,
    image_url: 'https://img.test/' + id + '.jpg',
    legal_text: 'Реклама',
    fetched_at: '2026-11-15T12:33:44.108Z',
  });
  const catalog = {
    fetched_at: '2026-11-15T12:33:44.108Z',
    marketplaces: {
      finn_flare: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
      mood: { status: 'ok', last_success_at: '2026-11-15T12:33:44.108Z' },
    },
    items: [
      mk(1, 'Finn Flare', 'Куртка джинсовая синяя'),
      mk(2, 'Finn Flare', 'Джинсы синие slim'),
      mk(3, '2MOOD', 'Брюки джинсовые голубые'),
      mk(4, 'Finn Flare', 'Джинсовая куртка оверсайз'),
    ],
  };
  const res = matchNeeds(
    catalog,
    { search_phrase: 'джинсы синие', category: 'джинсы', color: 'синий', colors: ['синий'] },
    { max: 5, isProd: false, raw_query: 'джинсы синие' }
  );
  assert.ok(res.items.length >= 1, 'ожидались джинсы');
  for (const it of res.items) {
    assert.doesNotMatch(String(it.title), /куртк/i, it.title);
  }
});

test('критерии лучших попадают в ответ', () => {
  const res = matchNeeds(
    multiBrandBagCatalog(),
    { search_phrase: 'сумка', category: 'сумка' },
    {
      max: 5,
      isProd: false,
      raw_query: 'кожаная сумка',
      ranking: {
        source: 'rules',
        focus_category: 'сумка',
        criteria: [
          { id: 'relevance', label: 'Соответствие запросу', weight: 2 },
          { id: 'price', label: 'Цена', weight: 1 },
          { id: 'quality_signals', label: 'Признаки качества в названии', weight: 1 },
          { id: 'material', label: 'Материал', weight: 1.4 },
          { id: 'capacity', label: 'Вместимость / формат', weight: 1.2 },
        ],
      },
    }
  );
  assert.equal(res.ranking.source, 'rules');
  assert.equal(res.ranking.criteria.length, 5);
});
