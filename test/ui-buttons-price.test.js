'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'js/search.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'css/site.css'), 'utf8');

test('Фото в search-actions; действия запроса вне строки поиска', () => {
  const actionsMatch = html.match(/class="search-actions"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/);
  assert.ok(actionsMatch, 'search-actions block');
  const actions = actionsMatch[0];
  assert.match(actions, /id="btn-photo"/);
  assert.match(actions, /id="btn-submit"/);
  assert.doesNotMatch(actions, /id="btn-new-query"/);
  assert.doesNotMatch(actions, /id="btn-save-query"/);
  assert.match(html, /id="btn-new-query"/);
  assert.match(html, /id="btn-save-query"/);
  assert.match(html, /id="query-actions"/);
  assert.match(html, /id="file-input"/);
  assert.equal((html.match(/id="file-input"/g) || []).length, 1);
});

test('Новый/Сохранить: скрыты до поиска, outline-кнопки, сброс скрывает', () => {
  assert.match(html, /id="query-actions"[^>]*hidden|hidden[^>]*id="query-actions"/);
  assert.match(html, /btn btn-outline[^>]*id="btn-save-query"|id="btn-save-query"[^>]*btn-outline/);
  assert.match(html, /btn btn-neutral[^>]*id="btn-new-query"|id="btn-new-query"[^>]*btn-neutral/);
  assert.match(js, /setQueryActionsVisible/);
  assert.match(js, /setNewQueryVisible\(false\)/);
  assert.match(js, /setNewQueryVisible\(true\)/);
  assert.match(js, /function resetCurrentSearch/);
  assert.match(js, /saveCurrentQuery/);
  assert.doesNotMatch(js, /resultsBody\.appendChild\(newQueryRow\)/);
  assert.doesNotMatch(js, /localStorage\.clear\(/);
  assert.doesNotMatch(js, /location\.reload\(/);
  assert.match(css, /\.btn-outline\s*\{/);
  assert.match(css, /\.btn-neutral\s*\{/);
  assert.match(css, /\.btn-outline:focus-visible/);
  assert.match(css, /\.btn-neutral:focus-visible/);
  assert.match(css, /\.query-actions/);
});

test('пояснение о сторонних сайтах — свёрнутый блок внизу выдачи', () => {
  assert.match(js, /О предложениях и продавцах/);
  assert.match(js, /results-offers-note/);
  assert.match(js, /VishFind подбирает ссылки на сторонние сайты/);
  assert.match(css, /\.results-offers-note/);
});
