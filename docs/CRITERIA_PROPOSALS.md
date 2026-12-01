# Предложения по критериям VishFind (черновик)

Дата: 2026-12-01  
Статус: **не в production-реестре**. Только после проверки владельцем.  
Источник покрытия: `docs/audits/criteria-coverage-2026-12-01.json` (каталог **18940**).  
Платных вызовов модели для подготовки **не было**.

## Проблемы из live smoke

| Запрос | Проблема | Вывод |
|--------|----------|--------|
| Чёрный браслет | unsupported | Нет категории/критериев украшений; в каталоге title-hit jewelry ≈ **572**, но нет нормализованного attr |
| Подарок / минимализм | unsupported | Нет критериев стиля (минимализм, неяркий цвет); color в title ≈ **2408**, без схемы |
| Вместительная сумка | критерия нет | capacity-маркеры в title ≈ **13** — для ранжирования **слабо** |
| Кроссовки → `stretch_jeans` | баг rules map `comfort→stretch_jeans` | Исправлено в `lib/ai/intent.js` (не трогали пороги need-match) |

## Таблица: текущий реестр × каталог

| Категория | Критерий | В каталоге (eligible / scope) | Покрытие | Для ранжирования |
|-----------|----------|-------------------------------|----------|------------------|
| common | price_low | 18940 / 18940 | 100% | да |
| common | natural_share_high | 6822 / 18940 | 36% | да |
| common | natural_price | 6822 / 18940 | 36% | да |
| common | delivery_return | — | — | **нет** (disabled) |
| jacket | warmest | 1037 / 1700 | 61% | да |
| jacket | midseason | 414 / 1700 | 24% | да |
| jacket | lightest | 574 / 1700 | 34% | да |
| jacket | water_protect_jacket | 531 / 1700 | 31% | да |
| jeans_pants | stretch_jeans | 1095 / 3677 | 30% | да |
| jeans_pants | high_rise | 983 / 3677 | 27% | да |
| jeans_pants | pants_warm | 618 / 3677 | 17% | да |
| shoes | shoes_water | 317 / 1999 | 16% | да |
| shoes | shoes_warm | 622 / 1999 | 31% | да |
| bag / jewelry | — | — | — | **нет отдельных номинаций в CRITERIA** |
| other (не классиф.) | — | 10744 items | — | вне fashion-пулов |

Известные attrs (extract): material 13096 · season 5189 · insulation 1764 · water 1074 · stretch 2674 · rise 4342 · price+currency 18940.

---

## Предложения по категориям (черновик)

Веса — относительные черновики 0.5–2.0. Поля фида: что нужно / что есть сейчас.

### Одежда (куртки / общий верх)

| Критерий (draft id) | Задача пользователя | Вес | Нужные поля | Есть сейчас | Ограничение |
|---------------------|---------------------|-----|-------------|-------------|-------------|
| warmest (уже есть) | зима / тепло | 1.5 | season, insulation | да, 61% курток | inferred из title помечать |
| midseason | осень/демисезон | 1.3 | season | 24% | |
| water_protect_jacket | дождь | 1.4 | water_protect | 31% | |
| lightest | лёгкая на лето | 1.2 | weight_feel | частично через title | |
| natural_share_high | «натуралка» | 1.2 | material % | 36% all | только feed |
| formal_casual (NEW) | офис / повседнев | 1.0 | style/params | **слабо** | не вводить без param |
| color_neutral (NEW) | неяркий / чёрный | 1.1 | color param | title≈2408, param редко | только explicit feed |

### Обувь

| Критерий | Задача | Вес | Поля | Есть | Ограничение |
|----------|--------|-----|------|------|-------------|
| shoes_warm | зима | 1.4 | season/insulation | 31% | |
| shoes_water | слякоть | 1.4 | water_protect | 16% | мало для сравнения |
| shoes_comfort_walk (NEW) | ежедневная ходьба | 1.5 | cushion/fit params | **нет** нормализованного | не confirmed без фида |
| shoes_natural (в PRODUCT_UNDERSTANDING) | кожа | 1.2 | material | material общий есть | вынести в enabled registry после проверки |
| не stretch_jeans | — | — | — | — | **запретить** map comfort→stretch вне jeans |

### Сумки

| Критерий | Задача | Вес | Поля | Есть | Ограничение |
|----------|--------|-----|------|------|-------------|
| bag_natural / natural_share | кожа | 1.3 | material | общий natural 36% | добавить scope bag в registry |
| bag_capacity (NEW) | поездки / вместительная | 1.5 | volume/литр/отсеки | title≈**13** | **не ранжировать** до роста покрытия |
| bag_format (NEW) | шоппер / кроссбоди | 1.0 | type param | не измерено отдельно | draft |
| price_low | бюджет | 1.0 | price+currency | 100% | ok |

### Аксессуары и украшения

| Критерий | Задача | Вес | Поля | Есть | Ограничение |
|----------|--------|-----|------|------|-------------|
| jewelry_metal (NEW) | металл/позолота | 1.2 | material param | jewelry title≈572 | нужна категория + param |
| jewelry_color (NEW) | чёрный браслет | 1.1 | color | редко в param | unsupported пока нет схемы |
| gift_minimal (NEW) | подарок минималисту | 1.0 | style | нет | semantic-only → unsupported или soft AI без must |

---

## Политика

1. Новые id только через этот документ → review владельца → затем `criteria.js`.  
2. ИИ может предлагать id из черновика в JSON, но `filterCriterionIds` их отбросит, пока нет в registry.  
3. Покрытие < ~5% eligible → не для production ranking.  
4. `bag_capacity` при 13 маркерах — **не** включать сейчас.
