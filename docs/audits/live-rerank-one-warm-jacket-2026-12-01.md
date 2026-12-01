# Live Rerank ×1 — Тёплая куртка (2026-12-01)

Изолированный процесс. **Ровно 1 HTTP.** Intent/Vision не вызывались. Production/.env сервер не менялись.

## Preflight → OK

| Проверка | Результат |
|---|---|
| Кандидатов | **20** |
| Категория | все `jacket` |
| Hard `warmest` | все score &gt; 0 |
| Unknown как confirmed | 0 |
| Cache | **miss** |
| max_tokens | 96 · t=0 · thinking=false |
| Reserve | **1251** ≤ remaining **3000** |

Прогноз: chars 3695 → prompt≈924 ×1.25 +96 = **1251** tok.

## Вызов

| | |
|---|---|
| model | `dashscope/qwen3.5-flash` |
| finish_reason | **stop** |
| source | **ai** (валидный JSON, без fallback) |
| HTTP | **1** (retry запрещён / не было) |
| order | `c01…c20` — 20 уникальных, все из allow-list |
| rejected | [] |

## Порядок

**Preselect top5 = Rerank top5** (перестановок **0**):

1. c01 Пуховик женский Glissade, Голубой  
2. c02 Пуховик для девочек Outventure, Зеленый  
3. c03 Пуховик женский Glissade, Бежевый  
4. c04 Пальто утепленное детское Outventure, Черный  
5. c05 Пуховик женский Glissade, Мультицвет  

Полный order модели: `c01,c02,…,c20` — **идентичен** входу.

### Качество

Поднялись / опустились: **никто**.

Характеристики у всех 20 почти одинаковы: `insulation=down`, `season=winter`, `water_protect=true`; отличаются price / fit / shop одинаковый (sportmaster).

Новая пятёрка **не лучше и не хуже** preselect по теплу — сигнал для различия слабый. Эхо входного порядка **не засчитывается как улучшение**. Необоснованных предпочтений (бренд/цвет без attrs) нет: модель не переставляла.

## Экономика

| | tok / ₽ |
|---|---|
| Прогноз reserve | 1251 |
| prompt fact | **1198** |
| completion fact | **83** |
| total fact | **1281** |
| cached | **0** |
| Стоимость (14/52 ₽/1M) | **≈0.021 ₽** |
| Бюджет теста после | used **1281** / 3000 · remaining **1719** |

Замечание: fact total 1281 ≈ на 30 tok выше reserve 1251 (оценка chars/4×1.25 чуть ниже провайдера). Вызов уже ушёл; settle записал факт. Скрытых доп. вызовов нет (`http_calls=1`).

## Вердикт

Трубопровод live Rerank работает: preflight → 1 вызов → валидный полный order → usage учтён.  
**Улучшение ранжирования на этом пуле не доказано** (identity reorder при однородных attrs).

Сырые данные: `docs/audits/live-rerank-one-warm-jacket-2026-12-01.json`.
