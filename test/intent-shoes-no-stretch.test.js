'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const intent = require('../lib/ai/intent');
const { parseQuery } = require('../lib/parse-query');

describe('shoes intent mapping', () => {
  it('кроссовки не получают stretch_jeans', () => {
    const q = 'Нужны удобные кроссовки для ежедневной ходьбы';
    const res = intent.rulesIntent(q, parseQuery(q));
    assert.equal(res.category_id, 'shoes');
    assert.equal(res.criterion_ids.includes('stretch_jeans'), false);
    assert.ok(res.criterion_ids.includes('shoes_warm') || res.criterion_ids.includes('shoes_water'));
  });
});
