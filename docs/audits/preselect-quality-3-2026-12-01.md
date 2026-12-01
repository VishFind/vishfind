# Preselect quality audit — 3 сценария (2026-12-01)

Без live AI. JSON: `docs/audits/preselect-quality-3-2026-12-01.json`.

---

## Выявленные ошибки (до правки)

1. **`price_low` забивал preselect-score** (`1e6/(p+1)` ≫ warmest 0–8) → в top шли дешёвые «не тёплые» куртки; сильные пуховики вытеснялись из пула.
2. **Hard `warmest` пропускал score ≤ 0** (insulation=none → −1.5) → «лёгкая куртка Demix» проходила жёсткий фильтр «тёплая».
3. **Запрос «джинсы»** тянул леггинсы/брюки категории `jeans_pants` без слова «джинс» в title.
4. Overlap с need-match top20 = 0: need-match топ слабее/зашумлён (цепочка, юбка, подпятники, шлёпанцы); preselect после hard чище по смыслу запроса.

Пороги need-match / реестр критериев **не ослаблялись**.

---

## Исправления

| Место | Что |
|---|---|
| `lib/ai/preselect.js` | `price_low` не суммируется в score/hits; цена только tie-break; score≤0 не hit |
| `lib/ai/preselect-bridge.js` | hard: `s > 0`; title-gate: query с «джинс» → title с «джинс» |
| `lib/ai/budget.js` | reserve = `ceil(prompt×1.25) + max_out` (`AI_BUDGET_RESERVE_FACTOR`, лимит дня не трогали) |

Тесты: **28/28** (`test/ai-rerank.test.js` + budget/intent), в т.ч. новые на price_low, hard≤0, джинс-gate, reserve factor.

---

## Выборки после правки (top-20 → модель)

### 1) Тёплая куртка — **готов к первому live Rerank**

Воронка: 1700 → hard **1000** → pool 150 → wire 20.  
Hard fail / unknown-as-confirmed / off-category: **0**.

| tid | title | cat | shop | score | критерии |
|---|---|---|---|---:|---|
| c01 | Пуховик женский Glissade, Голубой | jacket | sportmaster | 8.51 | warmest:7.5, water:1 |
| c02 | Пуховик для девочек Outventure, Зеленый | jacket | sportmaster | 8.51 | warmest:7.5, water:1 |
| c03 | Пуховик женский Glissade, Бежевый | jacket | sportmaster | 8.51 | warmest:7.5, water:1 |
| c04 | Пальто утепленное детское Outventure | jacket | sportmaster | 8.51 | warmest:7.5, water:1 |
| c05–c20 | пуховики Columbia / Outventure / FILA / Volkl… | jacket | sportmaster | 8.51 | warmest:7.5, water:1 |

Confirmed (wire): insulation=down/synthetic, season=winter, water_protect где есть.  
Need-match top: кожаная фактура / утеплённая на кулиске / драп / GORE-TEX — категория ок, но слабее по явному «пуховик+зима»; preselect сильнее по warmest.

Остаточный риск: все 20 из одного shop до AI; shop≤2 сработает на sanitize после ответа модели.

**Reserve:** chars/4≈968 → ×1.25 + 96 ≈ **1259** tok. Три таких &lt; 10k.

### 2) Джинсы с эластичностью

Воронка: 3677 → hard **363** (было 1095) → 20.  
Леггинсы убраны. Top: Finn Flare / Golden-line / Shopping Live джинсы + stretch + high_rise.

Need-match всё ещё показывает цепочку/юбку — preselect чище за счёт hard+title-gate.

### 3) Обувь с защитой от воды

Воронка: 1999 → hard **317** → 20.  
Nordman / Outventure / Northland / дутики с water_protect + winter.  
Need-match: подпятники, шлёпанцы — слабее; preselect релевантнее.

---

## Бюджет

| | |
|---|---|
| Оценка входа | `ceil(chars/4)` |
| Запас | **×1.25** (не меняет `AI_DAILY_TOKEN_LIMIT`) |
| + выход | `AI_RERANK_MAX_COMPLETION_TOKENS` (96) |
| Если actual &gt; reserve | `settle` дописывает разницу; следующий вызов видит больший used; при нехватке — block |
| Параллель | `withLock` + reserve: два need≈7000 при limit 10k → один HTTP |

chars/3 ≈ на ~30% выше chars/4; фактор 1.25 закрывает типичное занижение без поднятия дневного лимита.

---

## Готовность к live

| Сценарий | К live |
|---|---|
| **Тёплая куртка** | **Да — первый одиночный live Rerank** |
| Джинсы + эластичность | Да после куртки (выборка ок) |
| Обувь + вода | Да после куртки |

Живые вызовы в этом шаге **не делались**.
