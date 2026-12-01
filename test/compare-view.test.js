'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  cellValue,
  knownEqual,
  knownDiffer,
  comparablePriceLabel,
  buildCompareSpec,
  filterDiffRows,
  canShowDetailedDiffs,
} = require('../js/compare-view');
const { synthItem } = require('./fixtures/synthetic-catalog');

test('два неизвестных не считаются совпадением', () => {
  assert.equal(knownEqual(null, null), false);
  assert.equal(knownEqual('', 'Нет данных'), false);
  assert.equal(knownDiffer(null, null), false);
  assert.equal(cellValue(null), 'Нет данных');
});

test('неизвестная валюта — не сравниваем числа', () => {
  const a = comparablePriceLabel(
    synthItem({ price: 100, currency: '', price_mode: 'raw_unspecified_currency' })
  );
  assert.equal(a.comparable, false);
  assert.equal(a.label, 'Уточнить цену');
});

test('только различия: одинаковый цвет скрыт, разный бренд виден', () => {
  const items = [
    synthItem({
      id: 'a',
      brand: 'Alpha',
      color: 'чёрный',
      category: 'сумка',
      match_notes: [{ field: 'color', label: 'чёрный', basis: 'указано в названии источника' }],
    }),
    synthItem({
      id: 'b',
      brand: 'Beta',
      color: 'чёрный',
      category: 'сумка',
      match_notes: [{ field: 'color', label: 'чёрный', basis: 'указано в названии источника' }],
    }),
  ];
  const spec = buildCompareSpec(items);
  const brand = spec.rows.find((r) => r.key === 'brand');
  const color = spec.rows.find((r) => r.key === 'color');
  assert.equal(brand.differs, true);
  assert.equal(color.differs, false);
  const only = filterDiffRows(spec, true);
  assert.ok(only.some((r) => r.key === 'brand'));
  assert.ok(!only.some((r) => r.key === 'color'));
  assert.equal(canShowDetailedDiffs(only), true);
});

test('все неизвестные — недостаточно данных для подробного сравнения', () => {
  const items = [
    synthItem({ brand: '', color: '', size: '', category: '', condition: '' }),
    synthItem({
      id: 'x2',
      product_id: 2,
      brand: '',
      color: '',
      size: '',
      category: '',
      condition: '',
    }),
  ];
  const spec = buildCompareSpec(items);
  const only = filterDiffRows(spec, true);
  assert.equal(canShowDetailedDiffs(only), false);
});

test('происхождение из названия сохраняется в origins', () => {
  const items = [
    synthItem({
      color: 'красный',
      match_notes: [{ field: 'color', label: 'красный', basis: 'указано в названии источника' }],
    }),
    synthItem({
      id: 'c2',
      product_id: 3,
      color: 'синий',
      match_notes: [{ field: 'color', label: 'синий', basis: 'указано в названии источника' }],
    }),
  ];
  const row = buildCompareSpec(items).rows.find((r) => r.key === 'color');
  assert.equal(row.differs, true);
  assert.ok(row.origins.every((o) => /назван/i.test(o || '')));
});
