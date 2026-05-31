# koda — desktop

Koda migrated from terminal REPL to Electron + React desktop app.
All core modules (`memory.js`, `llm.js`, `tools.js`, `godel.js`, etc.) are unchanged.

## Stack

- **Electron 29** — main process owns Node.js, IPC, file system
- **Vite 5 + React 18** — renderer (chat UI)
- **CSS Modules** — scoped styles, no Tailwind
- **Supabase** — memory/episodes/DNA (unchanged from terminal version)

## Setup

```bash
cp .env.example .env
# fill in your keys

npm install
npm run dev
```

`npm run dev` starts Vite on :5173 then launches Electron pointing at it.
Hot reload works for the React renderer. Changes to `electron/main.js` or
the core `.js` modules require an Electron restart (`Ctrl+R` in the app, or
re-run `npm run dev`).

## Build

```bash
npm run build
# outputs to dist/ + builds platform installer
```

## What changed from the terminal version

| Was | Now |
|-----|-----|
| `readline` input loop in `index.js` | React textarea → IPC |
| `process.stdout.write` + ANSI colors | IPC events → React state |
| `stdin` y/n confirmation for tools | `ConfirmModal` dialog |
| `/slash` commands parsed in loop | Sidebar buttons + typed slash in input |
| Startup insights printed on boot | `InitCard` with `InsightBanner` |
| Autodream on `rl.close()` | Runs on window close via `app:closing` event |

## What did NOT change

- `memory.js`, `llm.js`, `tools.js`, `godel.js`, `thinking.js`,
  `embeddings.js`, `files.js`, `search.js`, `logger.js` — all identical.
- Supabase schema — no migrations needed.
- `.env` format — same keys.

## Architecture

```
electron/
  main.js      ← Electron main process
               ← imports all koda modules directly
               ← handles IPC: koda:init, koda:send, koda:slash, koda:exit
               ← emits: system, tool:confirm, app:closing
  preload.js   ← contextBridge — exposes window.koda to renderer

src/
  App.jsx              ← root state, IPC listeners, layout
  components/
    TitleBar.jsx        ← custom titlebar (macOS traffic lights friendly)
    Sidebar.jsx         ← /memory /status /dream /godel nav
    ChatWindow.jsx      ← message list + input + system events
    MessageBubble.jsx   ← user/assistant/error message rendering
    SystemLine.jsx      ← dim warm/cold/files/tool/mem event lines
    InitCard.jsx        ← startup stats + last-session insights
    Panel.jsx           ← slide-in overlay for all slash commands
    GodelResult.jsx     ← proposal/verdict display (shared)
    ConfirmModal.jsx    ← replaces stdin y/n for tool confirmation
```

## Slash commands

Type in input or click sidebar:

| Command | What it does |
|---------|-------------|
| `/memory [query]` | Browse/search memories |
| `/status` | Current LLM provider + DB stats |
| `/dream` | Manually trigger autodream (episode + consolidation + gödel) |
| `/godel` | Run just the Gödel loop |
| `/model [provider] [model]` | Switch LLM provider |
| `/model auto` | Reset to auto-fallback |
