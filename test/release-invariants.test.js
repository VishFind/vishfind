'use strict';

/**
 * Инварианты релиза без внешних AI и без импорта.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { DEFAULT_PAUSED, isMarketplacePaused } = require('../lib/takprodam-marketplace-pause');
const { publicStatus } = require('../lib/paid-call-counter');

const root = path.join(__dirname, '..');

test('Lamoda по умолчанию на паузе', () => {
  assert.deepEqual([...DEFAULT_PAUSED], ['lamoda']);
  assert.equal(isMarketplacePaused('lamoda', {}), true);
  assert.equal(isMarketplacePaused('ozon', {}), false);
});

test('клиент: пустая выдача и фото-доступность для релиза', () => {
  const js = fs.readFileSync(path.join(root, 'js/search.js'), 'utf8');
  assert.match(js, /catalogEmptyTitle/);
  assert.match(js, /устаревших данных/);
  assert.match(js, /Поиск на сайтах магазинов/);
  assert.match(js, /appendFilterHints/);
  assert.match(js, /photoVisionAvailable/);
  assert.match(js, /Фото временно недоступно/);
  assert.match(js, /не значит, что товара нет в продаже/);
  assert.doesNotMatch(js, /товара нет в продаже навсегда/);
});

test('деплой-конфиг Amvera на месте; локальные paid-профили не в amvera.yml', () => {
  const yml = fs.readFileSync(path.join(root, 'amvera.yml'), 'utf8');
  assert.match(yml, /persistenceMount:\s*\/data/);
  assert.match(yml, /containerPort:\s*"80"/);
  assert.match(yml, /command:\s*npm run start/);
  assert.doesNotMatch(yml, /PAID_CALL_|PHOTO_ONE_SHOT|timeweb1/);
  assert.ok(fs.existsSync(path.join(root, 'docs/RELEASE_PREP.md')));
  assert.ok(fs.existsSync(path.join(root, 'docs/lamoda-decision.md')));
});

test('рабочий счётчик этапа не обязан быть в git; путь по умолчанию локальный', () => {
  const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
  assert.match(gitignore, /paid-call-stage\.json/);
  // publicStatus без env не включает учёт
  const st = publicStatus({ PAID_CALL_STAGE: '', PAID_CALL_LIMIT: '0' });
  assert.equal(st.enabled, false);
});
