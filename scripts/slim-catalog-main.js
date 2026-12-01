'use strict';

/**
 * Сжать основной catalog.json: убрать дубли URL/полей и служебное,
 * не нужное поиску и номинациям. Сырой фид не трогает.
 *
 * node scripts/slim-catalog-main.js
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const WORK = path.join(ROOT, 'data', 'admitad-feeds', 'catalog.json');
const WORK_B = path.join(ROOT, 'data', 'takprodam-catalog', 'catalog.json');
const BACKUP_DIR = path.join(ROOT, 'data', 'admitad-feeds', 'backups');

/** Поля, нужные поиску / номинациям / публичной карточке / id. */
const KEEP = new Set([
  'provider',
  'source_id',
  'marketplace_key',
  'marketplace_title',
  'store_title',
  'seller_known',
  'source_record_id',
  'product_id',
  'sku',
  'title',
  'variant_key',
  'image_url',
  'price',
  'currency',
  'category_id',
  'category_title',
  'product_url',
  'affiliate_url',
  'legal_text',
  'source_updated_at',
  'fetched_at',
  'product_attrs',
  // совместимость id для старых ссылок/исключений
  'id',
]);

function slimProductAttrs(pa) {
  if (!pa || !pa.attrs) return pa || null;
  const attrs = {};
  for (const [k, v] of Object.entries(pa.attrs)) {
    if (k === 'price' || k === 'currency') continue; // уже на карточке
    if (!v || v.confidence === 'unknown' || v.value == null) continue;
    attrs[k] = {
      id: v.id || k,
      value: v.value,
      source: v.source,
      confidence: v.confidence,
    };
  }
  return {
    category_id: pa.category_id || null,
    category_label: pa.category_label || null,
    completeness: pa.completeness,
    known_attrs: pa.known_attrs,
    total_attrs: pa.total_attrs,
    attrs,
  };
}

function slimItem(it) {
  const out = {};
  for (const k of KEEP) {
    if (it[k] == null) continue;
    out[k] = it[k];
  }
  // URL: один product + один affiliate (дубли external/tracking убраны)
  if (!out.product_url && it.external_link) out.product_url = it.external_link;
  if (!out.affiliate_url && it.tracking_link) out.affiliate_url = it.tracking_link;
  if (!out.id && it.source_record_id) out.id = it.source_record_id;
  if (out.product_attrs) out.product_attrs = slimProductAttrs(out.product_attrs);
  return out;
}

function main() {
  const before = fs.statSync(WORK).size;
  const catalog = JSON.parse(fs.readFileSync(WORK, 'utf8'));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.copyFileSync(WORK, path.join(BACKUP_DIR, 'catalog-before-slim-' + stamp + '.json'));

  const items = (catalog.items || []).map(slimItem);
  const mainDoc = {
    schema_version: catalog.schema_version,
    provider: catalog.provider,
    source_id: catalog.source_id,
    generated_at: catalog.generated_at,
    fetched_at: catalog.fetched_at,
    item_count: items.length,
    marketplaces: catalog.marketplaces || {},
    feed_raw_split_at: catalog.feed_raw_split_at || null,
    feed_raw_path: catalog.feed_raw_path || 'data/admitad-feeds/catalog-feed-raw.json',
    catalog_slimmed_at: new Date().toISOString(),
    items,
  };
  const payload = JSON.stringify(mainDoc);
  fs.writeFileSync(WORK, payload, 'utf8');
  fs.writeFileSync(WORK_B, payload, 'utf8');

  // field breakdown after
  const fieldBytes = {};
  for (const it of items) {
    for (const [k, v] of Object.entries(it)) {
      if (v == null) continue;
      fieldBytes[k] = (fieldBytes[k] || 0) + Buffer.byteLength(JSON.stringify(v), 'utf8');
    }
  }
  const sorted = Object.entries(fieldBytes)
    .sort((a, b) => b[1] - a[1])
    .map(([field, bytes]) => ({
      field,
      bytes,
      mb: +(bytes / 1e6).toFixed(3),
    }));

  console.log(
    JSON.stringify(
      {
        before_bytes: before,
        after_bytes: Buffer.byteLength(payload),
        saved_bytes: before - Buffer.byteLength(payload),
        items: items.length,
        field_breakdown: sorted,
        dropped_examples: [
          'field_origin',
          'external_link(=product_url)',
          'tracking_link(=affiliate_url)',
          'marketplace(=marketplace_title)',
          'marketplace_slug_requested',
          'source(=provider)',
          'currency_basis',
          'external_host',
          'image_host',
          'seller_title(=store_title)',
          'seller_note',
          'product_attrs.attrs.price/currency',
        ],
      },
      null,
      2
    )
  );
}

main();
