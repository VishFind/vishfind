# VishFind: понимание вещи и объективный отбор

Дата: 2026-11-28  
Границы: **без деплоя**, без сетевого импорта, без отправки писем.  
Код: `lib/product-understanding/*`, `lib/need-match.js`, UI бейджей, `about.html#how-we-choose`.  
Скрипт разделения: `scripts/split-catalog-feed-raw.js`.  
Аудит: `scripts/run-product-understanding-audit.js` → `docs/audits/product-understanding-audit.json`.

## Принцип

1. Отбор только по **проверяемым** признакам (значение + источник + уверенность).  
2. Нет признака → **не оценено** (не средняя оценка, не догадка по бренду/картинке).  
3. Комиссия и бренд не участвуют в score.  
4. Один товар — несколько номинаций (несколько бейджей), без паддинга слабыми.  
5. Пороги полноты **не ослабляем**.

## 1. Данные каталога

| Файл | Содержимое | Деплой |
|------|------------|--------|
| `data/admitad-feeds/catalog.json` (+ зеркало takprodam) | карточки + `product_attrs` | да |
| `data/admitad-feeds/catalog-feed-raw.json` | сырые `description` / `params` / `sales_notes` по id | **нет** |

При импорте / `split-catalog-feed-raw.js` признаки считаются заранее: `material` (fibers, shares, natural_share), `season`, `insulation`, `fit`, `rise`, `water_protect`, `stretch`, …  
Поиск и номинации работают **без** сырого файла (`extractProductAttrs` читает `product_attrs`).

Каждый признак: `{ id, value, source, confidence }` где `confidence ∈ { explicit, inferred, unknown }`, `source ∈ { feed_param, feed_description, title, price, … }`.

### Стрейч

`stretch=true` только при маркерах **стрейч / stretch / эластан / спандекс / лайкра** в params/description/title или при fiber `elastane` в составе.  
Общая «эластичность» ткани **не** считается стрейчем.

## 2. Реестр номинаций (явные правила)

Убраны номинации вида «явный состав / явная посадка» (только факт наличия признака).

### Общие

| id | Подпись | Правило выбора среди допущенных | inferred из title |
|----|---------|----------------------------------|-------------------|
| `price_low` | Ниже по цене | мин. цена при известных price+currency | да (цена из фида) |
| `natural_share_high` | Больше натурального состава | `natural_share ≥ 80` (хлопок/лён/шерсть/кожа/кашемир/замша); материал только из **feed_param / feed_description** | **нет** |
| `natural_price` | Лучшая цена при натуральном составе | среди `natural_share ≥ 80` (фид) — выше score при меньшей цене | **нет** |
| `delivery_return` | — | **выключен** (источник не определён) | — |

### Куртка

| id | Подпись | Правило | inferred |
|----|---------|---------|----------|
| `warmest` | Тёплая | season=winter и/или insulation ∈ {down,synthetic,quilted}; выше score у пуха | да → «по названию» |
| `midseason` | Межсезонье | season ∈ {midseason, allseason} | да |
| `lightest` | Лёгкая | weight_feel=light | да |
| `water_protect_jacket` | С водозащитой | water_protect=true; feed_param выше title | да |

Если среди курток почти нет утеплителя/зимы (`insulated_share < 5%` и `winter_share < 8%`) — в ответе `catalog_note`: «В каталоге нет утеплённых курток».

### Джинсы/брюки

| id | Подпись | Правило | inferred |
|----|---------|---------|----------|
| `stretch_jeans` | Со стрейчем | stretch=true по правилу эластана/стрейча | да → «по названию» |
| `high_rise` | Высокая посадка | rise=high | да |
| `pants_warm` | Тёплые | winter / insulation≠none | да |

### Обувь

| id | Подпись | Правило | inferred |
|----|---------|---------|----------|
| `shoes_water` | С водозащитой | water_protect=true | да |
| `shoes_natural` | Больше натурального состава | natural_share ≥ 80 из фида | **нет** |
| `shoes_warm` | Тёплая | winter / insulation | да |

### Сумка/аксессуар

| id | Подпись | Правило | inferred |
|----|---------|---------|----------|
| `bag_natural` | Больше натурального состава | natural_share ≥ 80 из фида | **нет** |
| `bag_natural_price` | Лучшая цена при натуральном составе | натуральные ≥80% + низкая цена | **нет** |

Общие `natural_*` также применяются к сумкам/обуви через `scope: common` + категорийные дубли где нужно.

## 3. Выбор лидеров

`pickObjectiveLeaders` → `mix.mode = objective_by_attrs`.

- Победитель на номинацию; **один товар** может выиграть несколько → одна карточка, `best_for_list`.  
- **≤ 2** карточки с одного магазина.  
- Слоты **не заполняются** слабыми товарами.  
- Запросы «обувь» / «сумка» / «аксессуар» без уточнений: **пул всей категории** (не поиск слова в title). Пустой пул → честное `category_empty`.

## 4. Файлы

| Путь | Назначение |
|------|------------|
| `lib/product-understanding/schema.js` | Категории и атрибуты |
| `lib/product-understanding/extract.js` | Извлечение / чтение stored attrs |
| `lib/product-understanding/criteria.js` | Номинации и правила |
| `lib/product-understanding/pick.js` | Лидеры, multi-badge, jacket_mix |
| `scripts/split-catalog-feed-raw.js` | attrs в основной каталог, raw aside |
| `test/product-understanding.test.js` | Юнит-тесты |
