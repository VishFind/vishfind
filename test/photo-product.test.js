'use strict';

/**
 * Синтетические ответы модели — не восстановленные ответы Timeweb.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validatePhotoProduct,
  applyProductTypeNormalization,
  resolveProductType,
} = require('../lib/photo-product');
const { normalizeCriteria } = require('../lib/criteria-model');
const { buildNeedModel, matchNeeds } = require('../lib/need-match');
const { syntheticBraceletCatalog } = require('./fixtures/synthetic-catalog');

function fields(partial) {
  return Object.assign(
    {
      garment_type: null,
      subtype: null,
      color_primary: null,
      color_extra: [],
      material: null,
      description: null,
      brand: null,
      model_name: null,
    },
    partial
  );
}

test('браслет: пустой garment_type + описание аксессуара → ok, категория браслет', () => {
  const raw = fields({
    garment_type: null,
    description: 'На фото нет одежды, виден серебряный браслет с подвесками',
    color_primary: 'серебристый',
    material: 'серебро',
  });
  const v = validatePhotoProduct(raw);
  assert.equal(v.ok, true);
  assert.equal(v.category, 'браслет');
  assert.equal(v.validation, 'supported_product');
  const n = applyProductTypeNormalization(raw);
  assert.equal(n.garment_type, 'браслет');
  assert.equal(resolveProductType(raw), 'браслет');
});

test('сумка: garment_type сумка → ok', () => {
  const v = validatePhotoProduct(
    fields({ garment_type: 'сумка', color_primary: 'чёрный', description: 'чёрная сумка через плечо' })
  );
  assert.equal(v.ok, true);
  assert.equal(v.category, 'сумка');
});

test('портмоне: тип из description → ok', () => {
  const v = validatePhotoProduct(
    fields({ garment_type: null, description: 'коричневое кожаное портмоне', material: 'кожа' })
  );
  assert.equal(v.ok, true);
  assert.equal(v.category, 'портмоне');
});

test('рубашка: регрессия одежды → ok', () => {
  const v = validatePhotoProduct(
    fields({
      garment_type: 'рубашка',
      color_primary: 'синий',
      description: 'синяя рубашка',
    })
  );
  assert.equal(v.ok, true);
  assert.equal(v.category, 'рубашка');
});

test('явное отсутствие предмета → PHOTO_NO_SUBJECT', () => {
  const v = validatePhotoProduct(
    fields({ garment_type: null, description: 'На фото нет подходящего предмета для поиска' })
  );
  assert.equal(v.ok, false);
  assert.equal(v.code, 'PHOTO_NO_SUBJECT');
  assert.doesNotMatch(String(v.message), /одежд/i);
});

test('неопределённый ответ → PHOTO_UNCLEAR', () => {
  const v = validatePhotoProduct(
    fields({ garment_type: null, description: 'Размытое неясное изображение, предмет неразборчив' })
  );
  assert.equal(v.ok, false);
  assert.equal(v.code, 'PHOTO_UNCLEAR');
});

test('неподдерживаемый объект (телефон) → PHOTO_UNSUPPORTED', () => {
  const v = validatePhotoProduct(
    fields({ garment_type: null, description: 'На фото смартфон на столе' })
  );
  assert.equal(v.ok, false);
  assert.equal(v.code, 'PHOTO_UNSUPPORTED');
});

test('битый/пустой ответ → invalid', () => {
  const v = validatePhotoProduct(null);
  assert.equal(v.ok, false);
  assert.equal(v.code, 'PHOTO_INVALID');
});

test('противоречивые поля (рубашка vs браслет) → PHOTO_UNCLEAR', () => {
  const v = validatePhotoProduct(
    fields({
      garment_type: 'рубашка',
      description: 'серебряный браслет на руке',
    })
  );
  assert.equal(v.ok, false);
  assert.equal(v.code, 'PHOTO_UNCLEAR');
  assert.equal(v.validation, 'contradictory_fields');
});

test('критерии в поиск: браслет уходит как category/search, не как «одежда»', () => {
  const analysis = applyProductTypeNormalization(
    fields({
      garment_type: null,
      color_primary: 'серебристый',
      description: 'серебряный браслет',
    })
  );
  assert.equal(analysis.garment_type, 'браслет');
  const phrase = [analysis.color_primary, analysis.garment_type].filter(Boolean).join(' ');
  const parsed = normalizeCriteria({
    category: analysis.garment_type,
    color: analysis.color_primary,
    search_phrase: phrase,
  });
  assert.equal(parsed.category, 'браслет');
  assert.match(phrase, /браслет/i);
  assert.doesNotMatch(parsed.category || '', /одежд/i);
});

test('интеграция фикстуры: ответ «браслет» → карточка в synthetic catalog', () => {
  const catalog = syntheticBraceletCatalog();
  const parsed = {
    category: 'браслет',
    categories: ['браслет'],
    color: null,
    search_phrase: 'браслет',
  };
  const model = buildNeedModel(parsed, '');
  assert.equal(model.category, 'браслет');
  const hit = matchNeeds(catalog, parsed, {
    max: 5,
    isProd: true,
    maxAgeHours: 72,
    nowMs: Date.parse('2026-11-15T12:00:00.000Z'),
    raw_query: '',
  });
  assert.ok(Array.isArray(hit.items));
  assert.ok(
    hit.items.some((it) => /браслет/i.test(it.title)),
    'ожидалась карточка браслета из synthetic fixture'
  );
  assert.equal(hit.items.length, 1);
});
