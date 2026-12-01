'use strict';

/**
 * Разделение каталога:
 * — основной catalog.json: без сырых description/params/sales_notes, с product_attrs;
 * — catalog-feed-raw.json: сырые поля по id (не для деплоя).
 *
 * node scripts/split-catalog-feed-raw.js
 */

const fs = require('fs');
const path = require('path');
const { extractProductAttrs } = require('../lib/product-understanding');
const { catalogPublicId } = require('../lib/takprodam-schema');

const ROOT = path.join(__dirname, '..');
const WORK = path.join(ROOT, 'data', 'admitad-feeds', 'catalog.json');
const WORK_B = path.join(ROOT, 'data', 'takprodam-catalog', 'catalog.json');
const RAW_OUT = path.join(ROOT, 'data', 'admitad-feeds', 'catalog-feed-raw.json');
const BACKUP_DIR = path.join(ROOT, 'data', 'admitad-feeds', 'backups');

const ATTR_KEEP = [
  'material',
  'season',
  'insulation',
  'fit',
  'rise',
  'water_protect',
  'stretch',
  'weight_feel',
  'upper_material',
  'bag_format',
  'comfort_signal',
  // price/currency на карточке — в product_attrs не дублируем
];

function slimAttrs(extracted) {
  const out = {};
  for (const id of ATTR_KEEP) {
    const a = extracted.attrs && extracted.attrs[id];
    if (!a || a.confidence === 'unknown' || a.value == null) continue;
    out[id] = {
      id: a.id,
      value: a.value,
      source: a.source,
      confidence: a.confidence,
    };
  }
  return {
    category_id: extracted.category_id,
    category_label: extracted.category_label,
    completeness: extracted.completeness,
    known_attrs: extracted.known_attrs,
    total_attrs: extracted.total_attrs,
    attrs: out,
  };
}

function main() {
  const beforeBytes = fs.statSync(WORK).size;
  const catalog = JSON.parse(fs.readFileSync(WORK, 'utf8'));
  const rawProbe = (catalog.items || []).filter(
    (it) => it && (it.description || (Array.isArray(it.params) && it.params.length) || it.sales_notes)
  ).length;
  if (!rawProbe) {
    console.error(
      'Abort: catalog has no description/params/sales_notes. Restore from backups/ before re-split.'
    );
    process.exit(1);
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.copyFileSync(WORK, path.join(BACKUP_DIR, 'catalog-before-split-' + stamp + '.json'));

  const rawById = {};
  const items = [];
  let withRaw = 0;
  for (const it of catalog.items || []) {
    const pubId = catalogPublicId(it);
    const key = pubId || String(it.id);
    const hasRaw =
      !!(it.description || (Array.isArray(it.params) && it.params.length) || it.sales_notes || it.oldprice);
    if (hasRaw) {
      withRaw += 1;
      rawById[key] = {
        id: key,
        source_record_id: it.source_record_id || it.id,
        marketplace: it.marketplace || it.marketplace_title,
        description: it.description || null,
        params: Array.isArray(it.params) ? it.params : null,
        sales_notes: it.sales_notes || null,
        oldprice: it.oldprice != null ? it.oldprice : null,
      };
    }
    // Извлекаем пока сырые поля ещё на объекте
    const extracted = extractProductAttrs(it);
    const next = { ...it };
    delete next.description;
    delete next.params;
    delete next.sales_notes;
    delete next.oldprice;
    next.product_attrs = slimAttrs(extracted);
    items.push(next);
  }

  const rawDoc = {
    schema: 'vishfind.feed_raw.v1',
    generated_at: new Date().toISOString(),
    note: 'Сырые description/params/sales_notes. Не входит в деплой-набор. Поиск работает без этого файла.',
    item_count: Object.keys(rawById).length,
    by_id: rawById,
  };

  const mainDoc = {
    ...catalog,
    items,
    item_count: items.length,
    feed_raw_split_at: new Date().toISOString(),
    feed_raw_path: 'data/admitad-feeds/catalog-feed-raw.json',
  };

  const mainPayload = JSON.stringify(mainDoc);
  const rawPayload = JSON.stringify(rawDoc);
  fs.writeFileSync(WORK, mainPayload, 'utf8');
  fs.writeFileSync(WORK_B, mainPayload, 'utf8');
  fs.writeFileSync(RAW_OUT, rawPayload, 'utf8');

  console.log(
    JSON.stringify(
      {
        before_bytes: beforeBytes,
        main_bytes: Buffer.byteLength(mainPayload),
        raw_bytes: Buffer.byteLength(rawPayload),
        items: items.length,
        with_raw_fields: withRaw,
        main_path: WORK,
        raw_path: RAW_OUT,
      },
      null,
      2
    )
  );
}

main();
