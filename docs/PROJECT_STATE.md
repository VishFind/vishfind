# VishFind: текущее состояние (Admitad-only release)

Локально: `http://127.0.0.1:3103/`  
Публично: `https://vishfind-vishfind-b98a.twc1.net/`

## Релизный контур

- Источник товаров: **только Admitad** (`data/admitad-feeds`, enc-boot).
- Takprodam API / смешанные срезы — **исключены** из активного поиска.
- Каталог: **18 940** товаров, **13** программ (`urls.local.json`).
- Поиск: parseQuery → Intent → hard → need-match → Preselect → optional Rerank → UI.
- AI production: все флаги **false** (в панели Timeweb проверить — до деплоя публично ещё было `ai_enabled=true`).

## Документы

- `docs/audits/admitad-only-release-inventory-2026-12-01.md`
- `docs/audits/release-allowlist-2026-12-01.md`
- `docs/RELEASE_PREP.md`
