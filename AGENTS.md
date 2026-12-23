# AGENTS.md

Decksterity is a spaced-repetition flashcard app (FSRS scheduling): React 19 + Vite SPA, FastAPI backend, Postgres. This file is the shared briefing for humans and AI agents. Keep it short; put detail in `docs/` and update `docs/status.md` whenever work lands.

## Read first

- `docs/architecture.md` — how the pieces actually fit together
- `docs/api.md` — the real API (authoritative over the aspirational `Specification.txt`)
- `docs/status.md` — dated snapshot, known breakage, next steps, ownership
- `docs/lti-canvas.md` — Canvas LTI 1.3 identity/roster/grade integration research and current Phase 0/1 status

`Specification.txt` describes an intended product, not current behavior. When it disagrees with the code, the code wins; `docs/api.md` records the truth. `README.md` is kept aligned with current behavior.

## Commands

Run from the repo root unless noted. Windows/PowerShell examples.

Frontend (`frontend/`):

- `npm install`
- `npm run dev` — Vite; dev mode uses localStorage + `src/seed.js`, no backend needed
- `npm test` — Vitest/jsdom/Testing Library (requires Node.js >= 20.19 or >= 22.12; Vite 8)
- `npm run test:watch`
- `npm run lint`
- `npm run build` — production build (`build:debug` adds sourcemaps)

Backend (`backend/app/`):

- `$env:DECKSTERITY_SECRET_KEY='dev-only'; python main.py` — serves `:8000` with reload
- Import check: `$env:DECKSTERITY_SECRET_KEY='dev-only'; python -c "import main"`
- If `python` resolves to the Windows Store alias, use `py` instead of `python`.
- DB config comes from `DATABASE_URL` or both `POSTGRES_USER` and `POSTGRES_PASSWORD` (optional `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`). There is no hardcoded `user`/`password` fallback; `/db` and `/lti` need a reachable Postgres. Schemas are auto-created at startup, not migration-managed.
- LTI signing key: `LTI_PRIVATE_KEY_PEM` or `LTI_PRIVATE_KEY_PATH` (local key lives in gitignored `secrets/lti_private_key.pem`; unset uses an ephemeral key with a warning).

Full stack:

- Copy `.env.example` to `.env` and set `DECKSTERITY_SECRET_KEY` and `POSTGRES_PASSWORD` before using compose; `.env` is gitignored.
- `.\run.ps1` — local dev: Vite `:5173` + API `:8000`; flags `-Tests`, `-NoBackend`, `-Open`. Does not start Postgres.
- `podman compose up --build --force-recreate --detach` — Podman stack; requires the `.env` values above; verified 2026-11-20 (before secrets were moved out of compose).
- Ports: frontend `:3000`, API `:8000`, Postgres `:5432`

There is a frontend Vitest suite (61 tests), no backend tests, and no CI. Do not claim runtime behavior is verified based on lint/build/unit tests alone.

## Repo map

```text
backend/app/main.py      master FastAPI app; mounts /lti, /api, /db; CSRF middleware for /api
backend/app/model.py     /api: in-memory decks + FSRS review engine, no auth, no DB
backend/app/db.py        /db: Postgres accounts/cards, JWT (exp) + Argon2, role hierarchy
backend/app/lti.py       LTI 1.3 Phase 0/1: JWKS, /lti/login, /lti/launch, /lti/logout, /api/me
frontend/src/store.js    data layer: dev localStorage path vs prod Axios path
frontend/src/api.js      Axios baseURL (dev localhost:8000, prod /api), bearer + X-CSRF-Token
frontend/src/context/    AuthProvider (dev mock auth; prod GET /api/me) + ThemeProvider
frontend/src/logic/      pure scheduling/counting/rating helpers + tests
frontend/src/hooks/      useStudySession
frontend/src/pages/      Login, Dashboard, CourseDetail, Study, Editor, Error404
frontend/src/components/ shared layout/header/stats/rating/summary + cards
frontend/src/test/       Vitest setup (jest-dom + cleanup)
frontend/vitest.config.js jsdom test config
frontend/src/seed.js     demo courses/cards for dev
frontend/src/index.css   real styling (927 lines); App.css is unused
frontend/nginx.conf      SPA fallback + /api proxy to card_backend (no /lti proxy yet)
podman-compose.yml       card_db, card_backend, card_frontend
run.ps1                  local Vite + API runner; -Tests, -NoBackend, -Open
.env.example             env template (no real secrets); copy to .env
secrets/                 gitignored local LTI private key
docs/                    architecture, API, status, Canvas LTI research
```

## Data-layer truth

- Vite dev (`import.meta.env.DEV`) → `store.js` uses `localStorage` + seeds; `AuthProvider` is a localStorage mock and never calls `/api/me`. Production build → Axios to `/api`; `AuthProvider` calls `GET /api/me` and uses only the returned user (permissions/context are not yet consumed by UI).
- `main.py` mounts two **independent** apps: `/api` = `model.py`, `/db` = `db.py`. Their schemas and auth models are incompatible. `/lti` + `/api/me` come from `lti.py` and store LTI tables in the same Postgres database.
- The current UI only calls `/api` (plus `/api/me` in prod). Nothing in the frontend calls `/db`.
- Treat `/db` + Postgres as the intended persistence path and `/api` as the prototype. Do not casually merge their models; unify deliberately (architecture.md has a proposal).
- `db.py` raises at import if `DECKSTERITY_SECRET_KEY` is unset; `model.py` data resets on restart.
- LTI users/contexts/roles/sessions live in Postgres (`lti_platforms`, `lti_contexts`, `lti_users`, `lti_memberships`, `lti_auth_states`, `lti_sessions`). Study progress/reviews are not yet persisted per LTI user.

## Conventions

- Frontend: JS/JSX, function components + hooks, no TypeScript. Icons via `lucide-react`. HTTP only through `src/api.js`. Styling is plain CSS in `index.css` using CSS variables; theme via `data-theme`. Keep tests near the code they cover; use Vitest/Testing Library. Do not add dependencies without a concrete need.
- Backend: FastAPI, Pydantic v2 (`model_dump()`, not `.dict()`), timezone-aware UTC datetimes. Never log secrets, tokens, or launch JWTs.
- Identity is `(issuer, client_id, sub)` — never email. Course roles come from the signed LTI launch or NRPS, never from a request body or the frontend.
- Config/secrets via environment variables only. Never commit `.env`, private keys, tokens, or DB dumps.
- State-changing `/api/*` requests made with an LTI session cookie must send `X-CSRF-Token` matching the `decksterity_csrf` cookie / session token; `api.js` handles this automatically.
- Do not add comments to code unless the surrounding file already relies on them.

## Agent safety protocol

Permission rules are not enforced per command under T3 (its session overrides `opencode.json`), so these are self-imposed:

- Ask the user before editing `AGENTS.md` or any other agent/config policy file.
- Ask before deleting anything (no recursive delete, `git clean`, or untracked/ignored removal), and before force-push, history rewrites, publish/deploy, or dependency installs/upgrades.
- Prefer reversible actions: move instead of delete, `git restore` instead of overwrite, and a commit or worktree before risky changes.
- Plan first on destructive or wide-reaching work: list the exact commands and targets, then wait.
- Stay in the workspace: no `~/.ssh`, external `.env` or credential files, registry, services, or system settings.
- Dry-run (`-WhatIf`, `--dry-run`), verify paths with `Test-Path`, work in small batches, run lint/build after changes.
- When in doubt, ask.

## Known landmines (details in docs/status.md)

1. `/db` and LTI schemas are auto-created at startup and are not migration-managed. `/db/users/admin/setup` is now bootstrap-only (403 once a GlobalAdmin exists) but needs runtime verification.
2. `/api` still has no auth and accepts a client-supplied `created_by`. `/db` JWTs now have `iat`/`exp` (`JWT_TTL_MINUTES`, default 60) with no revocation list. CSRF enforcement on `/api` only applies when a valid LTI session cookie is present.
3. `Specification.txt` claims `/register`, `/auto-login`, `/courses`, `PUT /cards/{id}` — they do not exist. `docs/api.md` is authoritative; `README.md` now lists actual routes.
4. Prod `/api` has no `new` flag and only a `default` deck, so new-card counts and multi-course UX are dev-only (`model.py`, `store.js`).
5. Frontend fixes are unit/component-tested but not browser-verified: dev persistence, direct `/study/:id`, add-card saving, and prod review/stats calls.
6. Auth is a localStorage mock in Vite dev; production reads `/api/me` from the LTI session. LTI Phase 0/1 (Saltire defaults) is implemented and was smoke-tested with a synthetic signed launch, but not verified in Saltire or Canvas; permissions/context from `/api/me` are ignored by the UI; nginx does not proxy `/lti/`.
7. Podman compose now requires `.env` (`DECKSTERITY_SECRET_KEY`, `POSTGRES_PASSWORD`); backend on host requires `DATABASE_URL` or `POSTGRES_USER`/`POSTGRES_PASSWORD`. There is no weak default DB credential fallback.
8. No backend tests and no CI workflow. Frontend `npm test` fails under Node 20.17 (`jsdom`/ESM worker error); use Node >= 20.19 or >= 22.12.

## Definition of done

- Frontend: `npm test`, `npm run lint`, and `npm run build` pass.
- Backend: import check passes and the touched endpoint works (TestClient or curl).
- Data/API change: update `docs/api.md`; add a dated line to `docs/status.md`.
- LTI change: verify in Canvas beta/test (or Saltire) with at least one teacher and one student; update `docs/lti-canvas.md`.
- Do not mark a known issue fixed without exercising the actual path.

## Working with other agents

- Read `docs/status.md` before starting; claim files/areas there if working in parallel.
- Keep changes scoped. Do not rewrite unrelated modules or “clean up” the CSS/data models in the same PR.
- Record decisions and gotchas in `docs/`, not only in chat.
- Only commit when the user asks.
