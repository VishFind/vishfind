'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  mergeCriteria,
  normalizeCriteria,
  parsePrice,
  isPriceSet,
  publicCriteria,
  mergeAfterPhotoClear,
} = require('../lib/criteria-model');
const { search: linksSearch, normalizeRange } = require('../providers/links');
const sources = require('../data/sources.json');

test('parsePrice: пусто ≠ 0, ноль допустим', () => {
  assert.equal(parsePrice(''), null);
  assert.equal(parsePrice(null), null);
  assert.equal(parsePrice(0), 0);
  assert.equal(isPriceSet(0), true);
  assert.equal(isPriceSet(''), false);
});

test('normalize: одиночные поля → массивы', () => {
  const n = normalizeCriteria({ color: 'чёрный', size: 'M', brand: 'Nike' });
  assert.deepEqual(n.colors, ['чёрный']);
  assert.deepEqual(n.sizes, ['M']);
  assert.deepEqual(n.brands, ['Nike']);
  assert.equal(n.color, 'чёрный');
});

test('merge: ручной budget_min не теряется и приоритетнее текста', () => {
  const parsed = {
    raw_query: 'куртка до 90000',
    category: 'куртка',
    budget_min: null,
    budget_max: 90000,
    budget: 90000,
    search_phrase: 'куртка',
  };
  const out = mergeCriteria(
    parsed,
    { budget_min: 5000, budget_max: 15000, colors: ['чёрный', 'зелёный'] },
    { priority: true, clear: [] }
  );
  assert.equal(out.budget_min, 5000);
  assert.equal(out.budget_max, 15000);
  assert.deepEqual(out.colors, ['чёрный', 'зелёный']);
  assert.equal(out.category, 'куртка');
  assert.match(out.search_phrase, /чёрн/i);
  // оба цвета из ручных критериев сохраняются в короткой фразе
  assert.match(out.search_phrase, /зелён/i);
  assert.ok(!/чёрный куртка/i.test(out.search_phrase));
  assert.deepEqual(out.colors, ['чёрный', 'зелёный']);
});

test('merge: clear budget_min не возвращает цену из текста', () => {
  const parsed = {
    raw_query: 'куртка от 3000 до 15000',
    category: 'куртка',
    budget_min: 3000,
    budget_max: 15000,
    budget: 15000,
    search_phrase: 'куртка',
  };
  const out = mergeCriteria(parsed, { size: 'M' }, { priority: true, clear: ['budget_min'] });
  assert.equal(out.budget_min, null);
  assert.equal(out.budget_max, 15000);
  assert.equal(out.size, 'M');
});

test('Яндекс: только нижняя граница → pricefrom без priceto', async () => {
  const yandex = sources.find((s) => s.id === 'yandex_market');
  const out = await linksSearch({
    parsed: { search_phrase: 'бомбер', budget_min: 5000, budget_max: null, budget: null },
    sources: [yandex],
  });
  assert.equal(out.items.length, 1);
  assert.match(out.items[0].url, /pricefrom=5000/);
  assert.ok(!/priceto=/.test(out.items[0].url));
  assert.ok(out.items[0].applied_filters.includes('price_min'));
});

test('Яндекс: диапазон → pricefrom и priceto', async () => {
  const yandex = sources.find((s) => s.id === 'yandex_market');
  const out = await linksSearch({
    parsed: { search_phrase: 'бомбер', budget_min: 5000, budget_max: 15000, budget: 15000 },
    sources: [yandex],
  });
  assert.match(out.items[0].url, /pricefrom=5000/);
  assert.match(out.items[0].url, /priceto=15000/);
});

test('normalizeRange: 0 не отбрасывается как пустое', () => {
  const r = normalizeRange({ budget_min: 0, budget_max: 1000 });
  assert.equal(r.min, 0);
  assert.equal(r.max, 1000);
  assert.equal(r.invalid, false);
});

test('Ozon: без native price — бюджет не пишется в {q}', async () => {
  const ozon = sources.find((s) => s.id === 'ozon');
  assert.equal(ozon.price_filter_verified, false);
  const out = await linksSearch({
    parsed: { search_phrase: 'куртка', budget_min: 5000, budget_max: 15000, budget: 15000 },
    sources: [ozon],
  });
  const item = out.items[0];
  assert.equal(item.price_filter_applied, false);
  assert.ok(!/currency_price=/.test(item.url));
  assert.ok(!(item.applied_filters || []).includes('price_min'));
  assert.ok(!(item.applied_filters || []).includes('price_max'));
  assert.equal(item.budget_in_query, false);
  assert.ok(!(item.in_query_filters || []).includes('price'));
  assert.equal(item.search_phrase_used, 'куртка');
  assert.ok(!/5000|15000|рубл/i.test(item.search_phrase_used || ''));
  assert.ok(
    (item.filter_details || []).some((d) => d && /не подтвержд/i.test(d.text || ''))
  );
});

test('ошибка одного источника не мешает другим', async () => {
  const bad = { id: 'bad', name: 'Bad', type: 'marketplace', verified: true, url_template: null };
  const yandex = sources.find((s) => s.id === 'yandex_market');
  const out = await linksSearch({
    parsed: { search_phrase: 'куртка', budget_max: 10000 },
    sources: [bad, yandex],
  });
  assert.equal(out.items.length, 2);
  assert.ok(out.items.find((i) => i.id === 'yandex_market' && i.url));
});

test('publicCriteria сохраняет совместимые одиночные поля', () => {
  const pub = publicCriteria({
    colors: ['чёрный', 'зелёный'],
    sizes: ['M'],
    budget_min: 0,
    budget_max: 5000,
  });
  assert.equal(pub.color, 'чёрный');
  assert.deepEqual(pub.colors, ['чёрный', 'зелёный']);
  assert.equal(pub.budget_min, 0);
});

test('несколько размеров не теряются в search_phrase', () => {
  const out = mergeCriteria(
    { raw_query: 'куртка', category: 'куртка', search_phrase: 'куртка' },
    { sizes: ['M', 'L'] },
    { priority: true, clear: [] }
  );
  assert.match(out.search_phrase, /размер M/);
  assert.match(out.search_phrase, /размер L/);
});

function snap(partial) {
  return Object.assign(
    {
      categories: [],
      colors: [],
      sizes: [],
      brands: [],
      rest: '',
      budget_min: null,
      budget_max: null,
      budget: null,
      price_sort: 'default',
      prefer_cheaper: false,
      cleared: {},
    },
    partial
  );
}

test('clearPhoto: фото без ручных правок → убрать все признаки только из фото', () => {
  const before = snap({});
  const after = snap({ categories: ['рубашка'], colors: ['чёрный'] });
  const current = snap({ categories: ['рубашка'], colors: ['чёрный'] });
  const out = mergeAfterPhotoClear(before, after, current);
  assert.deepEqual(out.categories, []);
  assert.deepEqual(out.colors, []);
});

test('clearPhoto: изменить только цвет → сохранить цвет, убрать категорию только из фото', () => {
  const before = snap({});
  const after = snap({ categories: ['рубашка'], colors: ['чёрный'] });
  const current = snap({ categories: ['рубашка'], colors: ['синий'] });
  const out = mergeAfterPhotoClear(before, after, current);
  assert.deepEqual(out.categories, []);
  assert.deepEqual(out.colors, ['синий']);
});

test('clearPhoto: явно изменить категорию → сохранить ручную категорию', () => {
  const before = snap({});
  const after = snap({ categories: ['рубашка'], colors: ['чёрный'] });
  const current = snap({ categories: ['куртка'], colors: ['чёрный'] });
  const out = mergeAfterPhotoClear(before, after, current);
  assert.deepEqual(out.categories, ['куртка']);
  assert.deepEqual(out.colors, []);
});

test('clearPhoto: критерии до загрузки фото сохраняются, кроме явно изменённых', () => {
  const before = snap({ categories: ['сумка'], colors: ['красный'], brands: ['Nike'] });
  const after = snap({
    categories: ['рубашка'],
    colors: ['чёрный'],
    brands: ['Nike'],
  });
  // Пользователь оставил brand/category из фото-снимка как есть, сменил только цвет.
  const current = snap({
    categories: ['рубашка'],
    colors: ['синий'],
    brands: ['Nike'],
  });
  const out = mergeAfterPhotoClear(before, after, current);
  assert.deepEqual(out.categories, ['сумка']);
  assert.deepEqual(out.colors, ['синий']);
  assert.deepEqual(out.brands, ['Nike']);
});
