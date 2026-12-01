'use strict';

/**
 * Синтетический каталог только для локальных тестов / UI-регрессий.
 * Не читать из server.js и не писать в data/takprodam-catalog/catalog.json.
 * Не смешивать с рабочим срезом Takprodam на диске.
 */

const SYNTH_NOW = '2026-11-15T12:00:00.000Z';
const SYNTH_FRESH = '2026-11-15T11:00:00.000Z';
const SYNTH_STALE = '2026-11-11T10:00:00.000Z';

function synthItem(partial) {
  return {
    id: 'synthetic:fixture:ozon:1',
    provider: 'synthetic',
    source_id: 0,
    product_id: 1,
    title: 'Синтетическая сумка для тестов',
    price: 1990,
    currency: null,
    price_mode: 'raw_unspecified_currency',
    marketplace: 'SyntheticShop',
    marketplace_key: 'synthetic_shop',
    store_title: 'Synthetic Seller',
    tracking_link: 'https://example.test/t/1',
    product_url: 'https://example.test/p/1',
    image_url: 'https://example.test/img/1.jpg',
    legal_text: 'Синтетическая маркировка для тестов. Не реклама реального продавца.',
    category_title: 'Аксессуары',
    fetched_at: SYNTH_FRESH,
    is_demo: false,
    ...partial,
  };
}

/**
 * Фикстура: свежий «магазин A» + просроченный «магазин B» с сумками/ремнями.
 * Имитирует ситуацию Ozon fresh / Lamoda stale без обращения к реальному API.
 */
function syntheticFreshAndStaleCatalog() {
  return {
    schema_version: 2,
    provider: 'synthetic',
    source_id: 0,
    import_note: 'synthetic fixture — not for live search catalog',
    fetched_at: SYNTH_FRESH,
    marketplaces: {
      synthetic_fresh: {
        marketplace_key: 'synthetic_fresh',
        status: 'ok',
        last_success_at: SYNTH_FRESH,
      },
      synthetic_stale: {
        marketplace_key: 'synthetic_stale',
        status: 'ok',
        last_success_at: SYNTH_STALE,
      },
    },
    items: [
      synthItem({
        id: 'synthetic:fixture:fresh:wallet',
        product_id: 101,
        title: 'Синтетическое портмоне коричневое',
        marketplace: 'SyntheticFresh',
        marketplace_key: 'synthetic_fresh',
        fetched_at: SYNTH_FRESH,
      }),
      synthItem({
        id: 'synthetic:fixture:stale:bag',
        product_id: 201,
        title: 'Синтетическая сумка через плечо',
        marketplace: 'SyntheticStale',
        marketplace_key: 'synthetic_stale',
        fetched_at: SYNTH_STALE,
      }),
      synthItem({
        id: 'synthetic:fixture:stale:belt',
        product_id: 202,
        title: 'Синтетический ремень кожаный',
        marketplace: 'SyntheticStale',
        marketplace_key: 'synthetic_stale',
        fetched_at: SYNTH_STALE,
      }),
    ],
  };
}

/** Фикстура с браслетом для photo→need_match без реального каталога. */
function syntheticBraceletCatalog() {
  return {
    schema_version: 2,
    provider: 'synthetic',
    source_id: 0,
    import_note: 'synthetic bracelet fixture — not live Timeweb response',
    fetched_at: SYNTH_FRESH,
    marketplaces: {
      synthetic_fresh: {
        marketplace_key: 'synthetic_fresh',
        status: 'ok',
        last_success_at: SYNTH_FRESH,
      },
    },
    items: [
      synthItem({
        id: 'synthetic:fixture:fresh:bracelet',
        product_id: 301,
        title: 'Синтетический браслет серебряный тест',
        marketplace: 'SyntheticFresh',
        marketplace_key: 'synthetic_fresh',
        category_title: 'Украшения',
        fetched_at: SYNTH_FRESH,
        price: 2500,
      }),
      synthItem({
        id: 'synthetic:fixture:fresh:bag2',
        product_id: 302,
        title: 'Синтетическая сумка чёрная тест',
        marketplace: 'SyntheticFresh',
        marketplace_key: 'synthetic_fresh',
        fetched_at: SYNTH_FRESH,
        price: 3990,
      }),
    ],
  };
}

module.exports = {
  SYNTH_NOW,
  SYNTH_FRESH,
  SYNTH_STALE,
  synthItem,
  syntheticFreshAndStaleCatalog,
  syntheticBraceletCatalog,
};
