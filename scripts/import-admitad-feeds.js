'use strict';

/**
 * Импорт локальных Admitad YML/XML → data/admitad-feeds/catalog.json
 * в схеме, совместимой с takprodam-catalog (выдача / need-match / сравнение).
 *
 * Источник: data/admitad-feeds/urls.local.json + raw/*.xml
 * Секреты/фиды не коммитятся (.gitignore).
 */

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const {
  normalizeEntry,
  migrateCatalogToV2,
  SCHEMA_VERSION,
} = require('../lib/takprodam-schema');
const {
  mapRawProduct,
  validateForPublic,
  stripPrivate,
  isFashionRelevantTitle,
} = require('../lib/takprodam-catalog');

const ROOT = path.join(__dirname, '..');
const FEEDS_DIR = path.join(ROOT, 'data', 'admitad-feeds');
const MANIFEST = path.join(FEEDS_DIR, 'urls.local.json');
const OUT = path.join(FEEDS_DIR, 'catalog.json');
const MAX_PER_FEED = Number(process.env.ADMITAD_MAX_PER_FEED || 2500);
const ASSUMED_CURRENCY = 'RUB';

function tag(text, name) {
  const re = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i');
  const m = text.match(re);
  return m ? m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : '';
}

function attr(text, name) {
  const re = new RegExp('\\b' + name + '\\s*=\\s*"([^"]*)"', 'i');
  const m = text.match(re);
  return m ? m[1] : '';
}

function firstPicture(offerXml) {
  const pics = [...offerXml.matchAll(/<picture(?:\s[^>]*)?>([\s\S]*?)<\/picture>/gi)].map((m) =>
    m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim()
  );
  return pics.find((u) => /^https?:\/\//i.test(u)) || '';
}

function decodeEntities(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

async function* iterOffers(filePath) {
  const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  let buf = '';
  let inOffer = false;
  for await (const line of rl) {
    if (!inOffer) {
      const start = line.indexOf('<offer');
      if (start === -1) continue;
      inOffer = true;
      buf = line.slice(start);
      if (buf.includes('</offer>')) {
        const end = buf.indexOf('</offer>') + 8;
        yield buf.slice(0, end);
        buf = '';
        inOffer = false;
      }
      continue;
    }
    buf += '\n' + line;
    const end = buf.indexOf('</offer>');
    if (end !== -1) {
      yield buf.slice(0, end + 8);
      buf = '';
      inOffer = false;
    }
    if (buf.length > 2_000_000) {
      buf = '';
      inOffer = false;
    }
  }
}

function parseParams(offerXml) {
  const out = [];
  for (const m of offerXml.matchAll(/<param\b([^>]*)>([\s\S]*?)<\/param>/gi)) {
    const nameAttr = attr('<' + m[1] + '>', 'name') || attr(m[1], 'name');
    const name = decodeEntities(nameAttr || '').trim();
    const value = decodeEntities(
      String(m[2] || '')
        .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
        .trim()
    );
    if (!name && !value) continue;
    out.push({ name, value });
  }
  return out;
}

function offerToRaw(offerXml, feed) {
  const id = attr(offerXml, 'id') || tag(offerXml, 'vendorCode') || null;
  const name = decodeEntities(tag(offerXml, 'name') || tag(offerXml, 'model'));
  const price = Number(String(tag(offerXml, 'price') || '').replace(/\s/g, '').replace(',', '.'));
  const currency = (tag(offerXml, 'currencyId') || ASSUMED_CURRENCY).toUpperCase();
  const url = decodeEntities(tag(offerXml, 'url'));
  const picture = decodeEntities(firstPicture(offerXml));
  const vendor = decodeEntities(tag(offerXml, 'vendor'));
  const categoryId = tag(offerXml, 'categoryId') || null;
  const description = decodeEntities(tag(offerXml, 'description'));
  const salesNotes = decodeEntities(tag(offerXml, 'sales_notes'));
  const oldpriceRaw = String(tag(offerXml, 'oldprice') || '').replace(/\s/g, '').replace(',', '.');
  const oldpriceNum = Number(oldpriceRaw);
  // 0 / пустой тег не считаем скидкой
  const oldprice = Number.isFinite(oldpriceNum) && oldpriceNum > 0 ? oldpriceNum : null;
  const params = parseParams(offerXml);
  const available = attr(offerXml, 'available');
  if (available && /^false$/i.test(available)) return null;
  if (!name || !url || !picture) return null;
  if (!Number.isFinite(price)) return null;

  return {
    id: id != null ? String(id) : null,
    product_id: id != null ? String(id) : null,
    title: name,
    price,
    currency_id: currency,
    image_url: picture,
    tracking_link: url,
    external_link: url,
    legal_text: feed.legal_text,
    marketplace_title: feed.brand,
    store_title: vendor || feed.brand,
    category_title: null,
    category_id: categoryId,
    // Этап 2: только добавление полей (существующий маппинг не менялся).
    description: description || null,
    params: params.length ? params : null,
    sales_notes: salesNotes || null,
    oldprice,
  };
}

function isClothingOrFashion(title, categoryTitle) {
  if (isFashionRelevantTitle(title, categoryTitle)) return true;
  const hay = String(title || '') + ' ' + String(categoryTitle || '');
  return /плать|юбк|брюк|джинс|куртк|пальто|плащ|ветровк|пуховик|свитер|кардиган|футболк|майк|рубашк|блуз|пиджак|костюм|комбинезон|худи|толстов|свитшот|леггинс|шорт|сарафан|жилет|боди|белье|бель[её]|обув|кроссов|кед[ыа]|ботин|туфл|сапог|босонож|лофер|мокасин|слипон|одежд|верхн\w*\s+одежд|женск|мужск|детск/i.test(
    hay
  );
}

async function importFeed(feed, fetchedAt) {
  const fileRel = feed.file;
  const filePath = path.isAbsolute(fileRel) ? fileRel : path.join(FEEDS_DIR, fileRel);
  if (!fs.existsSync(filePath)) {
    return { brand: feed.brand, ok: false, error: 'file_missing', path: filePath, kept: 0 };
  }

  const kept = [];
  let seen = 0;
  let skipped = 0;
  for await (const offerXml of iterOffers(filePath)) {
    seen += 1;
    const raw = offerToRaw(offerXml, feed);
    if (!raw) {
      skipped += 1;
      continue;
    }
    if (!isClothingOrFashion(raw.title, raw.category_title)) {
      skipped += 1;
      continue;
    }
    const mapped = mapRawProduct(raw, {
      sourceId: 0,
      fetchedAt,
      assumedCurrency: ASSUMED_CURRENCY,
      assumedCurrencyBasis: 'admitad_feed_rub',
      categoryTitle: raw.category_title,
    });
    mapped.source = 'admitad';
    const entry = normalizeEntry(mapped, { marketplaceSlug: feed.brand });
    entry.provider = 'admitad';
    entry.source = 'admitad';
    entry.field_origin = {
      ...(entry.field_origin || {}),
      legal_text: 'admitad_manifest.legal_text',
      tracking_link: 'admitad_yml.offer.url',
      marketplace_title: 'admitad_manifest.brand',
    };

    // Для публичной выдачи: одежда/обувь допускаем даже если старый fashion-фильтр узкий.
    const v = validateForPublic(entry);
    const onlyFashionBlock =
      v.reasons && v.reasons.length === 1 && v.reasons[0] === 'not_fashion_relevant';
    if (!v.ok && !onlyFashionBlock) {
      skipped += 1;
      continue;
    }
    kept.push(stripPrivate(entry));
    if (kept.length >= MAX_PER_FEED) break;
  }

  return {
    brand: feed.brand,
    ok: true,
    path: filePath,
    seen,
    skipped,
    kept: kept.length,
    items: kept,
  };
}

function fieldPresenceByShop(items) {
  const by = Object.create(null);
  for (const it of items || []) {
    const shop = String(it.marketplace || it.marketplace_title || it.store_title || 'unknown');
    if (!by[shop]) {
      by[shop] = { n: 0, description: 0, params: 0, sales_notes: 0, oldprice: 0 };
    }
    const b = by[shop];
    b.n += 1;
    if (it.description) b.description += 1;
    if (Array.isArray(it.params) && it.params.length) b.params += 1;
    if (it.sales_notes) b.sales_notes += 1;
    if (it.oldprice != null) b.oldprice += 1;
  }
  const out = {};
  for (const [shop, b] of Object.entries(by)) {
    out[shop] = {
      items: b.n,
      description_share: b.n ? +(b.description / b.n).toFixed(3) : 0,
      params_share: b.n ? +(b.params / b.n).toFixed(3) : 0,
      sales_notes_share: b.n ? +(b.sales_notes / b.n).toFixed(3) : 0,
      oldprice_share: b.n ? +(b.oldprice / b.n).toFixed(3) : 0,
    };
  }
  return out;
}

function compareCatalogs(beforeItems, afterItems) {
  const beforeByKey = new Map();
  for (const it of beforeItems || []) {
    const key = String(it.id || '') + '|' + String(it.marketplace || it.marketplace_title || '');
    beforeByKey.set(key, it);
  }
  let matched = 0;
  let priceMatch = 0;
  let urlMatch = 0;
  let missingInAfter = 0;
  for (const it of afterItems || []) {
    const key = String(it.id || '') + '|' + String(it.marketplace || it.marketplace_title || '');
    const prev = beforeByKey.get(key);
    if (!prev) continue;
    matched += 1;
    if (Number(prev.price) === Number(it.price)) priceMatch += 1;
    const u1 = prev.tracking_link || prev.external_link || '';
    const u2 = it.tracking_link || it.external_link || '';
    if (u1 && u1 === u2) urlMatch += 1;
  }
  const afterKeys = new Set(
    (afterItems || []).map(
      (it) => String(it.id || '') + '|' + String(it.marketplace || it.marketplace_title || '')
    )
  );
  for (const key of beforeByKey.keys()) {
    if (!afterKeys.has(key)) missingInAfter += 1;
  }
  return {
    before_count: (beforeItems || []).length,
    after_count: (afterItems || []).length,
    matched_ids: matched,
    price_match: priceMatch,
    price_match_share: matched ? +(priceMatch / matched).toFixed(4) : 0,
    url_match: urlMatch,
    url_match_share: matched ? +(urlMatch / matched).toFixed(4) : 0,
    missing_in_after: missingInAfter,
  };
}

async function main() {
  const apply =
    process.argv.includes('--apply') ||
    process.env.ADMITAD_APPLY === '1' ||
    process.env.ADMITAD_APPLY === 'true';
  const dryRun =
    !apply &&
    (process.argv.includes('--dry-run') ||
      process.env.ADMITAD_DRY_RUN === '1' ||
      process.env.ADMITAD_DRY_RUN === 'true');
  const outArgIdx = process.argv.indexOf('--out');
  const outPath =
    (outArgIdx >= 0 && process.argv[outArgIdx + 1]) ||
    process.env.ADMITAD_OUT ||
    (dryRun
      ? path.join(ROOT, 'data', 'admitad-feeds', 'dry-run', 'catalog-stage2.json')
      : OUT);

  if (!apply && !dryRun) {
    console.error(
      'Отказ: укажите --dry-run (пробный файл) или --apply (запись в рабочий catalog.json с бэкапом).'
    );
    process.exit(2);
  }

  if (!fs.existsSync(MANIFEST)) {
    console.error('missing', MANIFEST);
    process.exit(1);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
  const feeds = Array.isArray(manifest.feeds) ? manifest.feeds : [];
  if (!feeds.length) {
    console.error('no feeds in manifest');
    process.exit(1);
  }

  const beforePath = fs.existsSync(OUT) ? OUT : path.join(ROOT, 'data', 'takprodam-catalog', 'catalog.json');
  const beforeCatalog = fs.existsSync(beforePath)
    ? JSON.parse(fs.readFileSync(beforePath, 'utf8'))
    : { items: [] };
  const beforeBytes = fs.existsSync(beforePath) ? fs.statSync(beforePath).size : 0;

  const fetchedAt = new Date().toISOString();
  const all = [];
  const report = [];
  for (const feed of feeds) {
    if (!feed || !feed.file || !feed.legal_text) {
      report.push({ brand: feed && feed.brand, ok: false, error: 'incomplete_manifest' });
      continue;
    }
    console.log('import', feed.brand, '...');
    const res = await importFeed(feed, fetchedAt);
    report.push({
      brand: res.brand,
      ok: res.ok,
      error: res.error || null,
      seen: res.seen,
      skipped: res.skipped,
      kept: res.kept,
    });
    if (res.ok && res.items) all.push(...res.items);
  }

  const catalog = {
    schema_version: SCHEMA_VERSION,
    provider: 'admitad',
    source_id: 0,
    generated_at: fetchedAt,
    fetched_at: fetchedAt,
    item_count: all.length,
    items: all,
    marketplaces: {},
    dry_run: !apply,
  };
  const migrated = migrateCatalogToV2(catalog);

  let backupPath = null;
  if (apply && fs.existsSync(OUT)) {
    const backupDir = path.join(FEEDS_DIR, 'backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    backupPath = path.join(backupDir, 'catalog-before-import-' + stamp + '.json');
    fs.copyFileSync(OUT, backupPath);
  }

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const payload = JSON.stringify(migrated.catalog);
  fs.writeFileSync(outPath, payload, 'utf8');
  if (apply) {
    const mirror = path.join(ROOT, 'data', 'takprodam-catalog', 'catalog.json');
    fs.mkdirSync(path.dirname(mirror), { recursive: true });
    fs.writeFileSync(mirror, payload, 'utf8');
  }

  const compare = compareCatalogs(beforeCatalog.items || [], migrated.catalog.items || []);
  const fields = fieldPresenceByShop(migrated.catalog.items || []);
  const summary = {
    mode: apply ? 'apply' : 'dry-run',
    out: outPath,
    backup: backupPath,
    before_path: beforePath,
    before_bytes: beforeBytes,
    after_bytes: Buffer.byteLength(payload),
    bytes_delta: Buffer.byteLength(payload) - beforeBytes,
    bytes_delta_share: beforeBytes
      ? +((Buffer.byteLength(payload) - beforeBytes) / beforeBytes).toFixed(3)
      : null,
    compare,
    field_presence_by_shop: fields,
    feed_report: report,
    note: apply
      ? 'Рабочий catalog.json перезаписан (description/params сохранены). Дальше: split-catalog-feed-raw → slim-catalog-main → encrypt-catalog.'
      : 'Рабочий catalog.json не перезаписан. Для записи: --apply.',
  };
  const summaryPath = apply
    ? path.join(FEEDS_DIR, 'import-apply-summary.json')
    : path.join(path.dirname(outPath), 'stage2-dry-run-summary.json');
  fs.writeFileSync(summaryPath, JSON.stringify(summary, null, 2), 'utf8');
  console.log(JSON.stringify(summary, null, 2));
}

module.exports = { offerToRaw, parseParams, fieldPresenceByShop, compareCatalogs };

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
