# VishFind — Final Release Audit (обновление после FINAL IMPLEMENTATION)

Дата: **2026-12-01**.  
Предыдущий диагноз (до правок): **NO-GO** (нет wiring Preselect/Rerank, HTTP 193/210, mono-shop pool).  
Эта редакция фиксирует **завершённую техническую реализацию** перед этапом commit/push/deploy.

Ограничения задачи: **без** commit, push, deploy, import, live AI.

Локальный HEAD отката: **`4f843da`** (`main`).  
Публичная цель: `https://vishfind-vishfind-b98a.twc1.net/` (Timeweb Apps). Amvera — не цель.

---

## 1. Поисковый механизм (исправлено)

### Цепочка в `/api/search` сейчас

```
parseQuery
  → resolveIntent (rules | AI Intent если флаги)
  → hard filters (бюджет / категория / exclude / hard criteria)
  → need-match (объяснения, бейджи)
  → Preselect (pool 50–200 + diversify)
  → Rerank optional (≤30, temp ids cNN) — только если AI_RERANK_ENABLED
  → server validate / shop cap ≤2
  → UI
```

Файлы: `app-server.js` → `lib/ai/partner-search.js` → `preselect-bridge` / `preselect` / `rerank`.

- После успешного Rerank порядок **не** перетирается повторным need-match sort.
- При ошибке / флаге off → программный preselect.
- Второй поисковый контур не создавался.

### Preselect quality (сохранено + diversify)

Из `preselect-quality-3-2026-12-01.md`:

- `price_low` не доминирует score;
- `warmest` требует score > 0;
- jeans title-gate;
- unknown ≠ confirmed;
- hard не ослабляются.

Добавлено: `diversifyScoredPool` (магазины + fingerprint attrs), без random; в финале ≤2/shop.  
Live API (после рестарта): warm jacket — pool 123, shops Sportmaster / Shopping Live / Finn Flare; rerank `rules/rerank_disabled`.

### Rerank

- Подключён к маршруту; дефолт **выключен**.
- Gate: не simple, ≥5 кандидатов, не homogeneous pool.
- Budget/cache/reserve сохранены; fallback на rules.
- Новых live-вызовов в этой задаче **нет**.

---

## 2. HTTP / тесты (исправлено)

| Было | Стало |
|---|---|
| 193/210, 401 Basic Auth | `test/helpers/child-env.js` глушит auth + утечки `.env` (ключи, `AI_BASE_URL`, paid-call) |
| about regex | приведено к актуальному copy + тест |
| intent parallel-budget | согласовано с reserve |
| Timeweb photo 502 «в никуда» | child не ходит на prod URL из родительского `AI_BASE_URL` |

**Прогон final implementation:** **253 / 253 pass**  
(need-match, product-understanding, Intent/budget/rerank/provider, offers/HTTP, photo mocks, validation, cards/saved/compare, content-policy, web-policy).

Локальные API-сценарии (Basic Auth тестового клиента, каталог 18940):

| Сценарий | Результат |
|---|---|
| куртка | preselect, multi-shop |
| джинсы | preselect, pool 134 |
| обувь водостойкая | preselect |
| сумка | preselect |
| сложный + бюджет | preselect, pool 111 |
| жёсткий бюджет до 2000 | fallback need-match (пустой preselect pool) — 2 карточки Befree |
| exclude id | preselect |
| мусорный запрос | 0 карточек |
| тёплая куртка до 15000 | preselect, 5 карточек, multi-shop |

Браузер desktop + ширина 390: выдача и ≤2/shop видны. Не объявлялось «браузер OK» только по unit.

---

## 3. Каталог / enc

| Проверка | Статус |
|---|---|
| `catalog.json.gz.enc` ~1.22 MB | есть |
| enc-boot `prepare-catalog` | да |
| decrypt → RAM 18940 | да (health) |
| ключ только env / local ignored file | `CATALOG_DECRYPT_KEY` |
| plaintext в Git | нет |
| prod без ключа при наличии enc | `fatal` → `process.exit(1)` |
| Lamoda | off / pause |
| import в задаче | не запускался |

---

## 4. Production-конфиг первого релиза

Владелец выставляет в панели Timeweb Apps:

```
AI_ENABLED=false
AI_INTENT_ENABLED=false
AI_RERANK_ENABLED=false
AI_VISION_ENABLED=false
WEB_SEARCH_ENABLED=false
OLLAMA_WEB_FETCH=false
PARTNER_CATALOG_ENABLED=true
CATALOG_DECRYPT_KEY=<секрет, не в чат>
NODE_ENV=production
TRUST_PROXY=true
```

Не переносить с локали: `AI_ENABLED=true`, smoke-лимиты токенов, `PAID_CALL_*` stage, тестовые budget-файлы.  
Basic Auth на production **сохранять**, если уже включён для закрытого теста (решение владельца); код защиты не отключался.

Takprodam API: только подтверждённые разрешённые источники; в health сейчас Takprodam API disabled — Admitad-фиды.

Админ/диагностика наружу не открывались.

---

## 5. Allowlist релиза

См. `docs/audits/release-allowlist-2026-12-01.md`.  
Кратко: код поиска + `lib/ai/**` + enc + tests + lock + `.env.example` + docs релиза.  
Не включать: `.env`, ключи, `ai-token-*`, tmp/smoke, `.tw-data/`, посторонние docx, plaintext catalog.

---

## 6. Что в первом релизе / что за флагами

| Включено в первом релизе | За флагами (код есть, off) |
|---|---|
| parse → rules intent → hard → need-match → preselect → UI | AI Intent |
| Encrypted catalog boot | AI Rerank |
| ≤2/shop, exclude, freshness, cards, saved, compare | AI Vision / photo |
| Content / web policy guards | Live web search |
| Lamoda pause | — |

---

## 7. Переменные Timeweb — проверить владельцу

| Переменная | Ожидание |
|---|---|
| `NODE_ENV` | `production` |
| `CATALOG_DECRYPT_KEY` | задан (32-byte key / тот же, что локальный encrypt) |
| `AI_ENABLED` | `false` |
| `AI_INTENT_ENABLED` | `false` |
| `AI_RERANK_ENABLED` | `false` |
| `AI_VISION_ENABLED` | `false` |
| `WEB_SEARCH_ENABLED` | `false` |
| `PARTNER_CATALOG_ENABLED` | `true` |
| `TRUST_PROXY` | `true` (за прокси Apps) |
| `BASIC_AUTH_*` | по политике закрытого/открытого доступа |
| `AI_API_KEY` / `TIMEWEB_AI_*` | **не нужны** для AI-off релиза |
| `AI_DAILY_TOKEN_LIMIT` | не копировать smoke-лимиты |
| `PORT` / `HOST` | как задаёт Apps |

Панель: app ↔ GitHub `VishFind/vishfind` ↔ ветка `main` ↔ автодеплой/rollback ↔ наличие enc в артефакте.

---

## 8. Юридические и инфраструктурные блокеры (остаются)

1. **Admitad** — типы трафика / хранение признаков по программам (чеклист владельца).  
2. **Takprodam** — акцепт оферты площадки 24991 (approved ≠ акцепт).  
3. **Письмо/ответ** по кэшу JSON и hotlink images (+ Lamoda блок B) — не закрыто автоматически.  
4. **Подтверждение панели Timeweb** (приложение, ветка, диск/enc после redeploy) — из репо не видно.  
5. **Релизный commit ещё не создан** (по запрету задачи) — на origin сейчас только `4f843da`.

Эти пункты блокируют **публикацию**, не отменяют готовность кода к финальной проверке.

---

## 9. Откат

- Чистый baseline: `git checkout 4f843da` / работа от `main` @ `4f843da`.  
- Uncommitted изменения **не** удалять `reset --hard` без явного запроса владельца.  
- Снимок dirty tree: `docs/audits/pre-release-git-status-2026-12-01.txt` (если есть) / `git status`.

---

## 10. Итог

### Техническая реализация этапа: завершена

1. Реальный маршрут поиска с Preselect.  
2. Diversify Preselect.  
3. Rerank подключён, выключен.  
4. HTTP/photo-тесты зелёные (253/253).  
5. Enc/boot hardened для production.  
6. Docs + allowlist обновлены.

### Вердикт для следующего этапа (commit / push / deploy)

**READY FOR FINAL RELEASE** — при условии закрытия владельцем п.8 и явного «да» на commit/push/деплой существующего Timeweb Apps.

Пока п.8 открыт и commit не сделан: **на production не выкатывать**.
