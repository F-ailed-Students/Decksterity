# Status

**Snapshot:** 2026-12-26 · working tree (Docker Hub publishing + build-context hardening; branch `main`) · Last verified 2026-12-26 on Node 26.15.1: 61 Vitest tests pass, frontend lint/build pass, backend syntax/import pass. Compose, workflow runs, and image pulls remain unverified. LTI Phase 0/1 is implemented and hardened with Saltire defaults, smoke-tested only with a synthetic launch; `/db` and LTI schemas auto-created, not migration-managed.
Update this file whenever work lands. Add a dated line under “Log”, and do not remove unresolved items without exercising the real path.

## Verified this snapshot

| Check | Command | Result |
| --- | --- | --- |
| Frontend lint | `npm run lint` (in `frontend/`) | **Passes** (2026-12-26 on Node 26.15.1) — 0 errors |
| Frontend build | `npm run build` (in `frontend/`) | **Passes** (2026-12-26 on Node 26.15.1) — 556.37 kB JS (174.03 kB gzip), chunk-size warning |
| Frontend tests | `npm test` (in `frontend/`) | **Passes** (2026-12-26 on Node 26.15.1) — 17 files, 61 tests. Previously failed to start workers under Node 20.17 (`html-encoding-sniffer`/`@exodus/bytes` `ERR_REQUIRE_ESM`) |
| Backend syntax | `py -m py_compile main.py db.py lti.py model.py` (in `backend/app/`) | **Passes** (2026-12-26) |
| Backend import | `$env:DECKSTERITY_SECRET_KEY='dev-only'; py -c "import main"` (in `backend/app/`) | **Passes** (2026-12-26) — warns and uses an ephemeral LTI key because the local key path is unset |
| Backend runtime / `/db` | curl or TestClient | Passed **2026-11-20** — schema auto-created; admin setup and login 200. Not re-run after JWT expiry/bootstrap/DB-config changes |
| Compose stack | `podman compose up --build --force-recreate --detach` | Passed **2026-11-20**; now requires `.env` (`DECKSTERITY_SECRET_KEY`, `POSTGRES_PASSWORD`) and needs re-verification |
| Local runner | `.\run.ps1 -Tests` | Passed **2026-11-20** (61 tests, lint, build, backend import); not re-run 2026-12-16 |
| LTI Phase 0/1 | synthetic signed launch + `/api/me` | Passed **2026-11-20** for Student/Teacher role mapping and session cookie; hardened 2026-12-16 but not re-tested; not tested in Saltire or Canvas |
| CI / image publish | `.github/workflows/ci.yml`, `.github/workflows/publish.yml` | Added **2026-12-23**; Docker Hub publishing support added **2026-12-26**; not yet run on GitHub; no images published or pulled yet |
| Production compose | `podman compose -f podman-compose.prod.yml config` | Added **2026-12-23**; `IMAGE_PREFIX`/Docker Hub + no-`version` updates **2026-12-26**; syntax/render check pending; not deployed on a server |

Dev persistence, `addCard`, direct `/study/:id`, and production API mapping are covered by unit/component tests, but the real browser paths are not exercised. `/db` and LTI tables are auto-created at startup; production still lacks migrations.

## What exists

- SPA with Dashboard, CourseDetail, Study, Editor, Login, 404, theme toggle, KaTeX flashcards.
- `/api` prototype: in-memory decks, FSRS reviews, statistics. Works until restart; no auth.
- `/db`: Postgres accounts/cards, Argon2, HS256 JWTs with `exp`, role hierarchy. Not wired to the UI; auto-creates schema.
- `/lti` + `/api/me`: LTI 1.3 Phase 0/1 (JWKS, OIDC login, launch validation, role upsert, session + CSRF cookies, `/api/me`). Defaults to Saltire's test platform. Auto-creates LTI tables.
- Dev seed data for three medical courses.
- Podman stack for frontend/backend/Postgres; compose requires `.env` secrets. nginx now proxies both `/api/` and `/lti/` and forwards `X-Forwarded-Proto`/`X-Forwarded-For`; container re-verification pending.
- CI workflow (frontend lint/test/build on Node 26, backend compile/import + smoke against Postgres 15, container build check) and image publish workflow (Docker Hub `docker.io/<user>/<repo>-backend` / `-frontend` when `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN` repo secrets are set, plus GHCR `ghcr.io/<owner>/<repo>-backend` / `-frontend`; on `main`/`v*` tags/manual). Actions use current Node 24 runtimes (`checkout@v7`, `setup-node@v7`, `setup-python@v7`, Docker actions v4/v6/v7); green run after the 2026-12-23 upgrade pending.
- Production compose (`podman-compose.prod.yml`) pulls images via `IMAGE_PREFIX` (Docker Hub or GHCR), keeps Postgres/backend internal, mounts the LTI key read-only, and binds the frontend to loopback for a host TLS reverse proxy. Docker build contexts exclude env files, keys, local secrets, SQL/DB dumps, logs, and editor folders; the backend image copies only `app/` and the frontend image copies only built `dist/`.
- Security cleanup: `.env.example`, gitignored `.env`/`secrets/`, local LTI key in `secrets/lti_private_key.pem` (previously untracked `rsa.txt`).

No per-user progress persistence, no course membership UI, no UI persistence in prod beyond `/api` memory, no backend test suite, no migrations, no NRPS/AGS/Deep Linking.

## Known issues

Severity: P0 = blocks running/security-critical, P1 = core feature broken, P2 = correctness/robustness, P3 = cleanliness. Issue numbers are stable IDs; resolved entries are removed.

### P0 — broken or dangerous

| # | Issue | Evidence |
| --- | --- | --- |
| 1 | `POST /db/users/admin/setup` is now bootstrap-only (403 once a GlobalAdmin exists); needs runtime verification | `db.py:setup_global_admin` |
| 2 | `/api` has no authentication; anyone can create/review cards, and `created_by` is spoofable | `model.py:198-203`, `model.py:239-252` |
| 3 | `/db` JWTs now include `iat`/`exp` (default 60 min) and require them on decode; no revocation list; needs runtime verification | `db.py` |
| 4 | `/db` and LTI schemas are auto-created at startup but are not migration-managed; production still needs Alembic/SQL migrations | `db.py:init_schema`, `lti.py:init_schema` |

### P1 — core behavior

| # | Issue | Evidence |
| --- | --- | --- |
| 7 | Dev `load()` double-parsed JSON; code now parses once, but reload persistence is not runtime-tested | `store.js:10-19` |
| 8 | `addCard()` called undefined `getCards()`; code now uses `dev_getCards()`, but saving is not runtime-tested | `store.js:125-148` |
| 9 | Rating scale is now mapped in `store.rateCard` (UI/dev 0–3 → `/api` 1–4); production path is unit-tested, browser path is not | `FlashCard.jsx:57-72`, `store.js:160-168`, `model.py:82-95` |
| 10 | Direct `/study/:id` crashed because `getCourse()` assumed `coursesCache` was populated; `Study` now awaits `fetchCourses`/`fetchCards`, but direct navigation is not runtime-tested | `Study.jsx:22-58`, `Editor.jsx:15-22`, `store.js:103-111` |
| 11 | Prod stats now unwrap the Axios response; unit-tested with a mocked API, not exercised against a running backend | `store.js:216-229`, `CourseCard.jsx:9-14` |
| 12 | Prod dashboard shows only the backend `default` deck; seed courses are dev-only and there is no course creation/join UI | `model.py:221`, `store.js:37-64` |
| 13 | Auth is a localStorage mock in dev; prod fetches `/api/me` but uses only user identity and discards permissions/context. No UI logout/account page wired to `/lti/logout` | `AuthProvider.jsx`, `AccountMenu.jsx`, `api.js` |
| 14 | CI exists; actions upgraded 2026-12-23 to `checkout@v7`, `setup-node@v7`, `setup-python@v7`, Docker actions v4/v6/v7 (Node 24 action runtimes) after a GitHub Node 20 deprecation warning. Workflow frontend uses Node 26; a green Actions run after the upgrade is still unverified | `.github/workflows/ci.yml`, `.github/workflows/publish.yml` |

### P2 — correctness/robustness

| # | Issue | Evidence |
| --- | --- | --- |
| 16 | Seed cards still use `dueDate`; `getDueTime` falls back to it, with dev tests covering the seeded data | `seed.js:33`, `store.js`, `logic/scheduling.js` |
| 17 | `/api` cards have no `new` flag, so `getNewCards()` is empty in prod | `model.py:145-158`, `store.js:127-129` |
| 18 | Card fetches deduped per course; concurrent-course test added | `store.js:75-100` |
| 19 | `GET /api/cards` annotates `List[Flashcard]` but returns dicts; shape is unreliable | `model.py:263-266` |
| 20 | `PATCH` now uses Pydantic v2 `model_dump(exclude_unset=True)`; runtime not yet re-verified | `model.py:350` |
| 21 | `promote` requires exactly `Teacher`; `GlobalAdmin` gets 403 | `db.py` |
| 22 | CORS is now allowlisted to localhost:5173 origins, and mutating `/api/*` requests with an LTI session cookie require `X-CSRF-Token`; still no rate limiting, and CSRF is skipped when no valid session cookie is present | `main.py` |
| 23 | Dev `fetchCourses` preloads cards by real course id; seed tests cover due/new counts | `store.js:37-45` |
| 24 | `README.md` now lists actual routes/behavior; `Specification.txt` still documents endpoints (`/register`, `/auto-login`, `/courses`, `PUT /cards/{id}`) that do not exist | `Specification.txt` |
| 29 | nginx now proxies `/lti/` in addition to `/api/` and forwards proxy headers (2026-12-23); container stack not re-verified since the change | `frontend/nginx.conf` |
| 30 | LTI `LtiDeepLinkingRequest` passes validation but is not handled (session created + redirect); unknown context roles fall back to `Student` | `lti.py:launch`, `upsert_launch` |
| 31 | LTI identity is not wired to cards/reviews: decks/cards/reviews still use unauthenticated in-memory `/api`; no per-user progress tables or local course mapping | `lti.py`, `model.py` |
| 32 | Local LTI testing is incomplete: Vite dev never calls `/api/me` (localStorage/mock auth), `run.ps1` does not start Postgres, and no local synthetic platform/harness exists | `AuthProvider.jsx`, `run.ps1` |
| 33 | Image publish workflow (Docker Hub + GHCR) and `podman-compose.prod.yml` are unexercised: no image has been pushed/pulled and no server deployment/TLS reverse proxy has been tested | `.github/workflows/publish.yml`, `podman-compose.prod.yml` |

### P3 — cleanliness

| # | Issue | Evidence |
| --- | --- | --- |
| 25 | `ThemeProvider` mounted once in `App`; `main.jsx` only renders `App` | `main.jsx`, `App.jsx` |
| 26 | Course/card debug logs removed from `store.js` and `CourseDetail.jsx`; remaining `console.error` calls are error paths | `store.js`, `CourseDetail.jsx` |
| 27 | `App.css` unused; styling is all in `index.css` | `frontend/src/App.css` |
| 28 | `StudyService` and account models in `model.py` are unused | `model.py:70-104` |

## Active work / ownership

Claim areas here before parallel work:

| Area | Owner | State |
| --- | --- | --- |
| Project docs (`AGENTS.md`, `docs/*`, `README.md`) | this session | Updated 2026-12-16 to current state |
| Security hardening | this session | Secrets moved/env-only config, JWT expiry, bootstrap admin, LTI allowlist/azp/version, CSRF middleware; syntax checked, runtime unverified |
| Infra (compose, nginx, env, CI) | this session | Local compose requires `.env`; nginx `/api` + `/lti` + headers added; production compose + CI/image workflows added 2026-12-23; Docker Hub publish + `IMAGE_PREFIX` + build-context hardening added 2026-12-26; first Actions run and deployment pending |
| Persistence/auth unification | unclaimed | Not started |
| Frontend refactor/tests | this session | 61 tests pass on Node 26.15.1 (2026-12-23); lint/build pass; runtime untested |
| Frontend data layer fixes | this session | Unit/component-tested; runtime untested |
| LTI integration | this session | Phase 0/1 implemented + hardened (Saltire defaults); synthetic smoke test only; local testing and Saltire/Canvas verification pending |

## Next steps (recommended order)

1. **Push and run CI/publish:** push the action-version/Node 26 update and verify the frontend/backend/container jobs pass with no Node 20 runtime warning, then add `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN` repository secrets (optional `DOCKERHUB_NAMESPACE` variable) and confirm both images appear on Docker Hub and GHCR. Add a minimal `pytest` suite with synthetic `id_token`s (roles, bad signature/nonce/state/deployment/target_link/azp/version, CSRF header, JWT expiry, bootstrap admin) and run it against `/db` + LTI tables in Postgres.
2. **Deploy to the team server:** follow README's container section (`podman-compose.prod.yml`, server `.env` with `IMAGE_PREFIX` pointing at Docker Hub or GHCR, stable LTI key, TLS reverse proxy on the domain), then verify `/lti/jwks`, `/api/me` 401, and launch URLs through the public HTTPS domain.
3. **Verify in Saltire, then Canvas:** set `LTI_PUBLIC_BASE_URL`/`LTI_APP_BASE_URL`, HTTPS + `LTI_COOKIE_SECURE`, test Teacher/TA/Student launches, logout, and state replay.
4. **Enable local LTI testing:** add a dev-only launch/session bypass (gated by env) and/or local mock platform; let Vite dev consume `/api/me` (or use the production-style build); start Postgres via a `run.ps1` flag or document `podman compose up card_db`; verify container `/lti/` proxy.
5. **Finish LTI Phase 1/2:** consume `/api/me` permissions/context in the UI and gate routes; persist review state per `(platform, sub, card)`; map contexts to decks/courses.
6. **Unify persistence:** Postgres + `/db` as source of truth, migrations (Alembic/SQL), decide `/api` prototype retirement, remove spoofable `created_by`.
7. **Then LTI Advantage & guardrails:** NRPS roster, AGS grade passback, Deep Linking; backend tests; rate limiting and audit logging.

## Open questions

- What is the public HTTPS URL/domain for the tool (needed for Canvas developer key, redirect URIs, cookies, Saltire testing)?
- Which Canvas environment is available for testing (Free-for-Teacher, beta, institution)? Who can create the developer key?
- Should TA and Professor both edit cards, or should TA be read-only/grade-only? LTI role mapping has Student/TA/Teacher; `/db` role hierarchy has Student/Teacher/GlobalAdmin.
- Grade passback policy: one grade per course or per deck? Based on completion, accuracy, or FSRS mastery?
- Is third-party-cookie behavior in the Canvas iframe acceptable, or should the app open top-level/new tab?
- For local testing, is a dev-only login bypass acceptable, or should there be a local mock LTI platform?

## Log

- **2026-11-19** — Added `AGENTS.md` and `docs/architecture.md`, `docs/api.md`, `docs/status.md`, `docs/lti-canvas.md`. Recorded build/lint/import results. No application code changed.
- **2026-11-19** — Canvas LTI 1.3 research completed; chose LTI Advantage (NRPS + AGS) and `(iss, client_id, sub)` identity. Canvas cloud endpoints: OIDC `sso.canvaslms.com/api/lti/authorize_redirect`, JWKS `.../api/lti/security/jwks`, token `.../login/oauth2/token`; `iss` remains `canvas.instructure.com`.
- **2026-11-19** — Fixed all 21 lint errors and 2 warnings. Removed dead imports/state/params, split `AuthContext`/`ThemeContext` out of provider files, made `Study` load data asynchronously, fixed `load()`/`addCard()`, and corrected the LaTeX regex escape. `npm run lint` and `npm run build` pass. Runtime not exercised.
- **2026-11-19** — Added Vitest/jsdom/Testing Library characterization tests, extracted scheduling logic, fixed dev due/new counts, production stats unwrapping, rating mapping, per-course fetch dedupe, and study-session progress. `npm test` and lint pass.
- **2026-11-19** — Refactored frontend pages around shared layout/header/stat/rating/summary components and `useStudySession`; fixed loading/error states, duplicate `ThemeProvider`, account label, empty-card save, and card-stat failures. Added tests for error/empty states. 61 tests, lint, and build pass; browser/runtime paths still unverified.
- **2026-11-19** — Cleaned `store.js`: unified API error handling, normalized API paths, returned prod `addCard`/`rateCard` requests, parallelized dev aggregate stats, and added prod-store tests.
- **2026-11-20** — Added root `__pycache__` ignore rules, removed the tracked `.pyc`, and added `run.ps1` for local Vite + API. Verified default startup, `-NoBackend`, and `-Tests` (61 tests, lint, build, backend import).
- **2026-11-20** — Fixed Podman deployment wiring: compose service names/`DATABASE_URL`, nginx upstream and `/api` prefix, same-origin production API calls, env-driven DB config, non-reload container command, `npm ci`, and Docker build ignores. `podman compose up --build --force-recreate --detach` succeeds; `:3000`, `:3000/api/decks`, and Postgres connectivity verified. `/db` needs schema before its endpoints work.
- **2026-11-20** — Implemented LTI 1.3 Phase 0/1 in `backend/app/lti.py`: RSA JWKS, OIDC login initiation, signed launch validation, user/context/role upsert, session cookie, `/api/me`, and role permissions. Frontend now reads `/api/me` in production and uses same-origin `/api`/`/lti`. Verified a synthetic signed launch for both Student and Teacher roles locally; not yet verified in Canvas.
- **2026-11-20** — Added automatic `/db` schema creation for `accounts`, `courses`, and `cards`; verified admin setup and login return 200 against Postgres.
- **2026-12-16** — Security cleanup: moved the untracked local LTI private key from `rsa.txt` to gitignored `secrets/lti_private_key.pem`; extended `.gitignore` for env/secret files; added `.env.example`; removed the committed `DECKSTERITY_SECRET_KEY` and Postgres password from `podman-compose.yml` (now required from `.env`).
- **2026-12-16** — Security hardening: `/db` JWTs now include `iat`/`exp` (default 60 min, `JWT_TTL_MINUTES`) and decode requires them; `/db/users/admin/setup` is bootstrap-only (403 once a GlobalAdmin exists); removed hardcoded `user`/`password` Postgres fallback (now `DATABASE_URL` or `POSTGRES_*` env); LTI login enforces an exact `target_link_uri` allowlist, launch requires `version=1.3.0`, checks `azp` for multi-audience tokens, uses stored platform URLs, and enforces `X-CSRF-Token` against the session on mutating `/api/*` calls. `py_compile` and `npm run lint`/`build` pass; backend import/runtime not re-verified in current env; endpoint paths not yet exercised.
- **2026-12-16** — Updated all markdown docs (`AGENTS.md`, `README.md`, `frontend/README.md`, `docs/architecture.md`, `docs/api.md`, `docs/status.md`, `docs/lti-canvas.md`) to match the code: LTI Phase 0/1 + hardening, env-only config, security changes, current issues/next steps.
- **2026-12-23** — Added GitHub Actions workflows (`.github/workflows/ci.yml`: frontend lint/test/build on Node 24, backend compile/import/smoke against Postgres 15, container build check; `.github/workflows/publish.yml`: GHCR publish of `ghcr.io/<owner>/<repo>-backend`/`-frontend` on `main`, `v*` tags, manual dispatch). Frontend image now builds `npm run build` (not debug) with a `/healthz` check; backend image runs non-root with a healthcheck. nginx proxies `/lti/` and forwards `X-Forwarded-Proto`/`X-Forwarded-For`. Added `podman-compose.prod.yml` pulling GHCR images with loopback-only frontend port, internal DB/backend, restart policies, healthchecks, and read-only LTI key mount; `.env.example`, `.dockerignore` secret exclusions, and docs updated. Workflows and prod stack not yet run/pulled.
- **2026-12-23** — Upgraded GitHub Actions to current majors (`actions/checkout@v7`, `actions/setup-node@v7`, `actions/setup-python@v7`, `docker/setup-buildx-action@v4`, `docker/login-action@v4`, `docker/metadata-action@v6`, `docker/build-push-action@v7`) to clear the Node 20 action-runtime deprecation warning. Set frontend CI and Docker build to Node 26, added `"engines": {"node": ">=26"}` to `frontend/package.json`/lockfile, and updated docs. Verified `npm test` (61 tests), `npm run lint`, and `npm run build` pass on Node 26.15.1 / npm 11.21.3.
- **2026-12-25** — Source-review bug-fix pass (code-only; tests/lint/build/runtime intentionally not run per user request). Backend: independent UTC-aware stats counts and 404 for missing deck stats, `difficulty` null handling, sanitized deck ids, Pydantic v2 `model_dump()`, JWT `sub` string encoding/decoding and DB connection rollback cleanup, user-creation role checks, private-card read authorization, deletion cleanup/`ON DELETE SET NULL`, lazy retried schema init, LTI POST/query login parsing, deployment-aware registration lookup, guarded `custom`/`lis` claims and `name`-only display name, trailing-slash target comparison. Frontend: safe React-node LaTeX rendering, fresh seed clones, cache updates after dev card add/rate, cold-cache aggregate stats, awaited save/review flows with error/disabled states, study loading/error UI, and `CourseCard` stats loading state. Infra/docs: compose Postgres healthcheck, `run.ps1` `.env` loading, README and `docs/api.md`/`docs/status.md` updates. Pending runtime verification.
- **2026-12-26** — Docker Hub publishing support: `.github/workflows/publish.yml` pushes to Docker Hub when `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN` repo secrets are set (optional `DOCKERHUB_NAMESPACE` variable) while keeping GHCR always-on; compose uses registry-neutral `IMAGE_PREFIX` instead of `GHCR_IMAGE_PREFIX`; `.env.example` and README/docs updated with Docker Hub/Podman publish/deploy instructions. Removed obsolete compose `version` keys, limited backend Docker build copy to `app/`, and hardened `frontend/.dockerignore`/`backend/.dockerignore` for env files, keys, secrets, SQL/DB dumps, logs, and editor folders. Compose/workflow/image runtime checks pending (no Podman/Docker in this environment).
