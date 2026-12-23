# Decksterity Frontend

React 19 + Vite SPA. See the repo-level [`README.md`](../README.md) and [`docs/`](../docs) for full project context.

## Commands

- `npm install`
- `npm run dev` — Vite dev server; uses `localStorage` + `src/seed.js`, mock auth, no backend needed
- `npm test` — Vitest/jsdom/Testing Library
- `npm run test:watch`
- `npm run lint`
- `npm run build` — production build (`build:debug` adds sourcemaps); the container image runs this production build and serves it via nginx, which proxies `/api/` and `/lti/`
- `npm run preview`

Requires Node.js 26+ (declared in `package.json` `engines`; CI and container builds use Node 26). Vite 8 itself supports Node >= 20.19 / 22.12 / 24+, and local `npm test` passes under Node 26.15.1.

## Behavior notes

- **Dev vs prod data layer** (`src/store.js`): `import.meta.env.DEV` selects localStorage + seed data; production builds call same-origin `/api`.
- **Auth** (`src/context/AuthProvider.jsx`): dev uses a localStorage mock; production calls `GET /api/me` and hydrates the user from the LTI session (permissions/context from `/api/me` are not consumed by the UI yet).
- **HTTP** (`src/api.js`): dev baseURL is `http://localhost:8000/api`, production is `/api`; requests include `withCredentials`. A bearer token from `localStorage.token` is attached if present, and mutating requests send `X-CSRF-Token` read from the `decksterity_csrf` cookie.
- **Vite proxy** (`vite.config.js`): `/api` and `/lti` proxy to `http://localhost:8000` (the dev `store.js` path uses localStorage and `api.js` still uses an absolute URL in dev).
- **Tests**: 61 Vitest tests cover logic helpers, dev/prod store paths, pages, and components. Runtime browser paths are mostly unverified.
- **Styling**: plain CSS in `src/index.css` with CSS variables and `data-theme`; `src/App.css` is unused.
