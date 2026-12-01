# Admitad-only release inventory (2026-12-01)

Локально, без сетевого импорта.

## Папка

`data/admitad-feeds/` (+ `raw/`, `backups/`, `dry-run/`).

## Файлы фидов (XML в raw/)

| Файл | В `urls.local.json` (подтверждённый mapping) | Программа |
|---|---|---|
| katalog-waistline_products_20261124_192301.xml | да | Waistline RU |
| osnovnoi_products_20261125_205100.xml | да | Shopping Live |
| osnovnoi_products_20261125_205251.xml | да | 2MOOD |
| fid_osnovnoi_products_20261125_205158.xml | да | Rieker |
| osnovnoi_products_20261125_205223.xml | да | Finn Flare |
| osnovnoi_products_20261201_185202.xml | да | Befree |
| sportmaster-osnovnoi_products_20261201_185657.xml | да | Sportmaster |
| new_products_20261201_185506.xml | да | Incanto |
| osnovnoi_products_20261201_185522.xml | да | LAKESTONE |
| shushafeed_products_20261201_185619.xml | да | SHU SHA |
| osnovnoi_products_20261201_185420.xml | да | GATE31 |
| osnovnoi_products_20261201_185322.xml | да | DPAM |
| main_products_20261201_185445.xml | да | GOLDEN-LINE |
| osnovnoi_products_20261201_185226.xml | **нет** | Birota (вело) — на диске, **не** в release mapping |
| osnovnoi_products_20261201_185354.xml | **нет** | fablestore.ru — крошечный фид, не в mapping |
| osnovnoi_products_20261201_185543.xml | **нет** | дубль LAKESTONE |
| osnovnoi_products_20261201_185641.xml | **нет** | ВелоДрайв — не в mapping |

**Итого XML на диске:** 17.  
**Подтверждённых программ в `urls.local.json`:** **13**.  
Заявки ≠ фиды: считать только mapping + import-apply.

## Каталог после последнего local apply

Источник: `import-apply-summary.json` (2026-12-01).

- Товаров в каталоге: **18 940** (все `provider=admitad`)
- Seen по фидам: **127 481**; skipped (кап/валидация): **108 541**; kept: **18 940**
- Public-id дублей: **0** (сырые `id` поля иногда повторяются внутри фида — не публичные ID)
- Невалидных без title/price: **0**
- Магазины (`marketplace_key`): waistline_ru, shopping_live, 2mood, rieker, finn_flare, befree, sportmaster, incanto, lakestone, shu_sha, gate31, dpam, golden_line

Файлы вне mapping (Birota / fablestore / Velodrive / дубль LAKESTONE) **не импортировались** — статус одобрения в репо не зафиксирован; не выдумываем.

## Enc

`catalog.json.gz.enc` ~1 223 885 bytes — артефакт релиза.
