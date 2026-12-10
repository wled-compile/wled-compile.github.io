# wled-compile.github.io

WLED Online-Compiler (Neubau, lokal bis zur Freigabe). Stack wie alle WLED-Werkzeuge: Vite + React 19 + TypeScript strict, Bootstrap 5.3, i18next; gemeinsame Bausteine aus `wled-tools-template` (`src/shared/`, nicht von Hand ändern).

Anforderungen: `docs/anforderungen/30-compile.md`, Plan: `docs/04-roadmap.md` „Phase 4 Compile“ (Arbeitsbereich).

## Befehle

```
npm run dev          # Entwicklungsserver
npm run check        # tsc, eslint, prettier, actionlint, src/shared unverändert
npm test             # Vitest inkl. Paritätstests
npm run build        # Produktions-Build nach dist/
npm run e2e          # Playwright headless
npm run sync-shared -- ../wled-tools-template   # src/shared aus der Vorlage übernehmen
```
