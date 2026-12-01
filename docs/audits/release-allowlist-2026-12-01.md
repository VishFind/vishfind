# Release allowlist (без commit в этой задаче)

Базовый commit отката: **`4f843da`** (`main`).  
Снимок dirty tree: `docs/audits/pre-release-git-status-2026-12-01.txt`.

## Включать в релизный commit (когда владелец скажет «да»)

### Ядро поиска / подбор
- `app-server.js`
- `lib/ai/**` (intent, preselect, preselect-bridge, rerank, partner-search, budget, cache, provider)
- `lib/need-match.js`, `lib/need-criteria-ai.js`
- `lib/product-understanding/**`
- `lib/parse-query.js`, `lib/config.js`, `lib/takprodam-catalog.js`, `lib/takprodam-schema.js`
- `lib/listen-boot.js`, `scripts/prepare-catalog.js`
- `js/search.js`, `css/site.css`, `about.html` (по необходимости UI)

### Каталог
- `data/admitad-feeds/catalog.json.gz.enc` (~1.22 MB)
- **не** `catalog.json`, **не** `catalog-feed-raw.json`, **не** `CATALOG_DECRYPT_KEY.local`

### Тесты / lock
- `test/**` (включая `test/helpers/child-env.js`)
- `package.json`, `package-lock.json`
- `.env.example`, `.gitignore`

### Документация релиза
- `docs/PROJECT_STATE.md`
- `docs/RELEASE_PREP.md`
- `docs/PRODUCT_UNDERSTANDING.md`
- `docs/CRITERIA_PROPOSALS.md`
- `docs/lamoda-decision.md`
- `docs/audits/final-release-audit-2026-12-01.md`
- `docs/audits/release-allowlist-2026-12-01.md`
- ключевые audits preselect/rerank (по желанию)

## Не включать
- `.env`, любые `*.local`, ключи, `data/ai-token-*.json`
- `scripts/tmp-*`, `scripts/sniff-*`, `scripts/peek-*`, live-smoke скрипты (или оставить только как dev)
- `svgator-work/`, `images/logo-preview/`, посторонние `.docx`
- `.tw-data/`, Amvera-only секреты
- plaintext `data/admitad-feeds/catalog.json` / raw XML

## Feature flags в первом релизе
`AI_ENABLED=false`, `AI_INTENT_ENABLED=false`, `AI_RERANK_ENABLED=false`, `AI_VISION_ENABLED=false`  
Код Intent/Preselect/Rerank **в билде**, платные вызовы **выключены**.
