# Подготовка релиза VishFind — Admitad only

Дата: **2026-12-01**.

## Куда деплой

| | |
|--|--|
| Платформа | **Timeweb Cloud Apps (App Platform)** |
| Публичный URL | `https://vishfind-vishfind-b98a.twc1.net/` |
| Код | GitHub `https://github.com/VishFind/vishfind.git`, ветка `main` |
| Запуск | `npm start` → `node server.js` |
| Источник товаров | **только Admitad** (`catalog.json.gz.enc` + enc-boot) |

Amvera — **не** цель. Takprodam API / старые срезы Takprodam — **не** в релизе.

## Обязательные env (панель Timeweb)

```
NODE_ENV=production
TRUST_PROXY=true
PARTNER_CATALOG_ENABLED=true
CATALOG_DECRYPT_KEY=<секрет>
AI_ENABLED=false
AI_INTENT_ENABLED=false
AI_RERANK_ENABLED=false
AI_VISION_ENABLED=false
WEB_SEARCH_ENABLED=false
OLLAMA_WEB_FETCH=false
```

`BASIC_AUTH_*` — сохранить действующую политику.  
**Не** включать `TAKPRODAM_ENABLED`, токены Takprodam, локальные AI-лимиты.

На момент проверки до деплоя публичный `/api/health` ещё показывал `ai_enabled: true` и каталог **6215** — панель нужно выровнять под флаги выше и выкатить новый enc (~18940).

## Публикация

1. Commit по allowlist → `git push origin main` (автодеплой Apps, если включён) **или** ручной Deploy выбранного commit.  
2. Проверить `/api/health`: `ai_enabled=false`, `partner_catalog.items` ≈ 18940, `takprodam.enabled=false`.  
3. Откат: предыдущий деплой/commit в панели; локальный baseline `4f843da`.
