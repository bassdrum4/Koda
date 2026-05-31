# Running Koda on Windows

## First-time setup

```
npm install
```

Copy `.env.example` to `.env` and fill in your keys.

## Starting the app (one command)

```
npm run dev
```

This starts Vite and Electron together. An Electron window (not a browser tab) should open automatically.

## If `npm run dev` doesn't work, use two windows

**Window 1** — start Vite:
```
npm run dev:vite
```
Wait until you see `Local: http://localhost:5173/`

**Window 2** — start Electron:
```
npm run dev:electron
```

## What was fixed

The original code used `"type": "module"` in package.json for Vite/React, but Electron on Windows can't load ESM entry points directly. The fix:

- `electron/main.cjs` — new CJS bootstrap that loads dotenv, then dynamically imports `main.js`  
- `electron/preload.cjs` — new CJS preload (Electron preloads must always be CJS)
- `package.json` `"main"` now points to `electron/main.cjs`
- Added `cross-env` so `NODE_ENV=development` works on Windows without the `set` hack
