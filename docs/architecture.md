# Architecture

Snapshot: 2026-12-26 (working tree; recent security, LTI, and container-publishing changes are not yet runtime-verified). This describes the code as it exists, then the intended direction. For bugs and current work see `status.md`.

## System context

```text
┌──────────────────────────────┐
│ Browser                      │
│ React 19 SPA (Vite build)    │
│  localStorage: theme, mock   │
│  auth, dev courses/cards     │
│  cookies: LTI session (prod) │
└──────────────┬───────────────┘
               │ HTTP (Axios)
               │ dev: :5173, API at :8000/api (localStorage for data)
               │ prod: same-origin /api and /lti (nginx)
┌──────────────▼───────────────┐        ┌────────────────────────────┐
│ FastAPI master app (:8000)   │        │ Postgres 15                │
│  /api  → model.py            │        │  card_db:5432 (mydb)       │
│         in-memory FSRS decks │        │  /db: accounts,courses,    │
│  /lti  → lti.py (Phase 0/1)  │───────▶│       cards                │
│         + /api/me            │        │  /lti: platforms, contexts,│
│  /db   → db.py               │        │        users, memberships, │
│         accounts + cards     │        │        auth_states,sessions│
└──────────────────────────────┘        └────────────────────────────┘
```

LTI 1.3 Phase 0/1 exists in `backend/app/lti.py` with Saltire defaults as the registration. Progress persistence (Phase 2), NRPS, AGS, and Deep Linking are not implemented. `lti-canvas.md` is the design.

## Runtime topology

| Mode | Frontend | Backend | Postgres |
| --- | --- | --- | --- |
| Vite dev (`npm run dev`) | Vite dev server, default `:5173` | Optional; only needed for prod-style API/LTI calls | Needed for `/db` and `/lti` |
| Local backend (`run.ps1` / `python main.py`) | `npm run dev` on `:5173` | `:8000` | Not started by `run.ps1`; needs `DATABASE_URL` or `POSTGRES_*` |
| Compose (local) | nginx `:3000` → `:80` | `:8000` | `card_db:5432` (`:5432` published) |
| Compose (server images) | nginx bound to `127.0.0.1:3000` behind host TLS proxy | internal `card_backend:8000` | internal `card_db:5432` |

The local Podman stack builds and runs with `podman compose -f podman-compose.yml up --build --force-recreate --detach` (last verified 2026-11-20, before the 2026-12-16/23 changes). `DECKSTERITY_SECRET_KEY` and `POSTGRES_PASSWORD` are required from `.env`/environment and are not committed. nginx proxies `/api/` and `/lti/` to `card_backend` and forwards `Host`/`X-Real-IP`/`X-Forwarded-For`/`X-Forwarded-Host`/`X-Forwarded-Proto`; runtime re-verification is pending. CORS is limited to `http://localhost:5173` and `http://127.0.0.1:5173`.

GitHub Actions `.github/workflows/publish.yml` builds both Dockerfiles and pushes to Docker Hub (`docker.io/<namespace>/<repo>-backend` / `-frontend`, when `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` repository secrets are set; optional `DOCKERHUB_NAMESPACE` variable) and always to GHCR (`ghcr.io/<owner>/<repo>-backend` / `-frontend`, using `GITHUB_TOKEN` with `packages: write`) on pushes to `main`, `v*` tags, and manual dispatch. `.github/workflows/ci.yml` runs frontend lint/test/build (Node 26), backend compile/import + smoke against Postgres 15, and a container build check. `podman-compose.prod.yml` pulls the published images via `IMAGE_PREFIX` (Docker Hub or GHCR) for the team server: Postgres/backend stay internal, the LTI key is mounted read-only at `/run/secrets/lti_private_key.pem`, and the frontend binds loopback for a TLS-terminating reverse proxy. `frontend/.dockerignore`/`backend/.dockerignore` exclude env files, keys, local secrets, SQL/DB dumps, logs, and editor folders; the backend image copies only `app/`, and the frontend image copies only built `dist/` into nginx. Workflows and the prod stack have not yet been exercised on GitHub or a server.

## Backend

### `backend/app/main.py`

- Creates `master_app` and includes `lti_router` at `/lti`, `lti_api_router` at `/api` (`/api/me`), then mounts two complete FastAPI apps at `/db` and `/api` (`main.py`). Each sub-app has its own OpenAPI schema, models, and error behavior.
- HTTP middleware protects mutating (`POST`/`PUT`/`PATCH`/`DELETE`) requests under `/api/` when the request carries the LTI session cookie: it reloads the session (in a threadpool) and requires `X-CSRF-Token` matching the session's `csrf_token`, returning `403 {"detail":"Invalid CSRF token"}` otherwise. Requests without a session cookie are unaffected.
- Runs `init_schema()` for `/db` and `/lti` at startup; each catches and prints failures.
- Runs with `uvicorn.run("main:master_app", host="0.0.0.0", port=8000, reload=True)` when executed directly; the container uses `uvicorn main:master_app` without reload.
- Imports `db.py`, which requires `DECKSTERITY_SECRET_KEY` at import time; `model.py` and `lti.py` do not.

### `/api` — `model.py` (prototype)

- In-memory `decks: Dict[str, Deck]` seeded with one `"default"` deck; all data is lost on restart (`model.py:221`).
- Uses the `fsrs` package (`Scheduler`, `Card`, `Rating`, `ReviewLog`) with 21 custom parameters, 0.9 desired retention, learning steps, fuzzing (`model.py:38-67`).
- Cards are `Flashcard` dataclasses holding Pydantic `AccountPublic` creator data; responses expose `due` as epoch milliseconds and FSRS `stability`/`difficulty` (`model.py:145-158`).
- No authentication, no users, no course membership, no persistence.
- Rating is 1–4 in the endpoint/scheduler; unknown values silently become `Rating.Good` (`model.py:82-95`).
- `StudyService` (`model.py:70-104`) is unused; endpoints call `Flashcard.process_review` with the module-level scheduler.
- `CardCreate.created_by` is accepted from the request body (`model.py:198-203`), so creator attribution is spoofable.
- `PATCH /decks/{deck_id}/cards/{card_id}` still calls Pydantic v1 `.dict()` (`model.py:342`).

### `/db` — `db.py` (intended persistence path)

- Postgres via `psycopg2.pool.SimpleConnectionPool`; pool created lazily per database name. Connection config is `DATABASE_URL` or `POSTGRES_USER` + `POSTGRES_PASSWORD` (optional `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`); there is no hardcoded credential fallback. Only `mydb` is allowed (`ALLOWED_DATABASES`). Clients choose the DB with `X-Database-Name` (default `mydb`).
- Auth: email/password login, Argon2 hashing, HS256 JWT with payload `{sub, role, iat, exp}`; lifetime is `JWT_TTL_MINUTES` (default 60); decode requires `exp`, `iat`, `sub`, `role`. No refresh/revocation list.
- Roles: `Student` (1), `Teacher` (2), `GlobalAdmin` (3).
- Schema is auto-created at startup by `init_schema()` (creates `accounts`, `courses`, `cards` when missing); not migration-managed.
- The UI does not call this app. `frontend/src/api.js` points only at `/api`.
- Endpoint behavior: `/login`, card create/get/delete/promote, admin setup, user create/delete. There is no `/register`, no `/auto-login`, and no course or review endpoint.
- `POST /users/admin/setup` is bootstrap-only: locks `accounts`, returns 403 if any `GlobalAdmin` exists, otherwise creates one. `promote` requires exactly `Teacher`, so `GlobalAdmin` is denied.

### `/lti` — `lti.py` (LTI 1.3 Phase 0/1)

- Registration: env-driven single fallback `REGISTRATION` (defaults are Saltire's test platform: issuer `https://saltire.lti.app/platform`, client_id `saltire.lti.app`, deployment_id `cLWwj9cbmkSrCNsckEFBmA`, plus Saltire OIDC/token/JWKS URLs). Additional platforms stored in `lti_platforms` can be found by `(issuer, client_id)`.
- Signing key: `LTI_PRIVATE_KEY_PEM` or `LTI_PRIVATE_KEY_PATH`; if both are unset/missing an ephemeral 2048-bit RSA key is generated at import with a warning. `GET /lti/jwks` publishes one public JWK with `kid = LTI_KEY_ID` (single key, no rotation overlap yet).
- Tables auto-created at startup: `lti_platforms`, `lti_contexts`, `lti_users`, `lti_memberships` (role + `raw_roles` JSONB + status), `lti_auth_states`, `lti_sessions`. No `lti_line_items`, `study_progress`, or `review_log` tables yet; `lti_contexts` has no `course_id` mapping to local courses.
- `GET|POST /lti/login`: looks up registration by `iss` + `client_id`; validates `target_link_uri` against an exact allowlist (`LTI_ALLOWED_TARGET_LINK_URIS`, default `{LTI_PUBLIC_BASE_URL}/lti/launch`); stores single-use `state` + `nonce` with TTL (`LTI_STATE_TTL_MINUTES`, default 10); redirects 302 to the platform's OIDC auth URL with `scope=openid`, `response_type=id_token`, `response_mode=form_post`, `prompt=none`, optional `login_hint`/`lti_message_hint`.
- `POST /lti/launch`: consumes state (single-use, expiry), loads platform row (including OIDC/token/JWKS URLs), fetches JWKS from the stored URL, verifies RS256 JWT with audience/issuer and required `exp`,`iat`,`aud`,`iss`,`sub` (leeway 60s); checks `nonce`, `azp` when `aud` is a multi-value list, `target_link_uri` claim (allowlist + matches state), `deployment_id`, `message_type` in `LtiResourceLinkRequest`/`LtiDeepLinkingRequest`, `version == "1.3.0"`, `sub`, `context.id`. Deep Linking is accepted but not handled (just creates a session/redirect). Roles are normalized from context-membership URIs: TA sub-role / standalone TA → `TA`, `Instructor` → `Teacher`, `Learner` → `Student`, otherwise `Student`.
- Upserts `lti_users`, `lti_contexts`, `lti_memberships`. Creates `lti_sessions` (stores SHA-256 hash of opaque session id, `csrf_token`, expiry; `LTI_SESSION_TTL_MINUTES`, default 60). Sets HttpOnly `decksterity_session` cookie and readable `decksterity_csrf` cookie (`Secure` when `LTI_COOKIE_SECURE` or https `LTI_PUBLIC_BASE_URL`; `SameSite=None` when secure, else `Lax`). Redirects 303 to `LTI_APP_BASE_URL`/`APP_BASE_URL` (default `http://localhost:3000`).
- `GET /lti/logout`: deletes the session row, clears both cookies, redirects 303 to the app base URL.
- `GET /api/me`: requires a valid session cookie; returns `authenticated`, `user {id=sub, name, email, role}`, `context {id, label, title}`, and `permissions {canStudy, canAuthor, canViewRoster, canSyncGrades}` (`canStudy` always true; others true for TA/Teacher). No session → 401.
- No NRPS, AGS, Deep Linking response, roster, or grade-sync endpoints. No audit logging of launches. No CSRF validation on `/lti/launch` beyond state/nonce.

### Model mismatch

The two sub-apps do not share models; the LTI tables are separate:

| Concern | `/api` | `/db` |
| --- | --- | --- |
| Card fields | `front`, `back`, `subject`, `is_public`, `created_by`, `due`, `stability`, `difficulty` | `front_text`, `back_text`, `tag`, `course_id`, `is_public`, `created_by`, `date_created` |
| Identity | none (LTI session only via `/api/me`) | `accounts.id` + JWT |
| Scheduling | FSRS package state | none |
| Decks/courses | in-memory `Deck` | `courses` table (auto-created) |
| Ratings | 1–4 | no review endpoint |

Do not merge these incrementally. Pick `/db` + Postgres as the source of truth, define the review model deliberately, and keep `/api` only as a compatibility shim if needed.

## Frontend

### Composition

- `main.jsx` renders `App` directly; `App.jsx` mounts `ThemeProvider` and `AuthProvider` once.
- Providers: `ThemeProvider` (`sr_theme`, `data-theme` on `<html>`) and `AuthProvider` (`sr_account_profile`). Their contexts/hooks live in `ThemeContext.js`/`AuthContext.js` so the provider files export only components.
- Routes (`App.jsx`): `/login`, `/`, `/courses/:id`, `/courses/:id/edit`, `/study/:id`, `/404`, fallback redirect.
- `AccountMenu` is rendered globally, shows the mock/current user's name when signed in, and always links to `/login`; there is no UI logout link to `/lti/logout`.

### Data layer (`store.js`)

Two completely separate paths selected by `import.meta.env.DEV`:

- Dev: `localStorage` keys `sr_courses`/`sr_cards`, seeded from `seed.js`. A module-level `coursesCache` and `cardCache` mirror data in memory.
- Prod: Axios calls through `api.js` to same-origin `/api` (nginx proxies to `card_backend`); caches are still module-level. `fetchPromise` dedupes the deck request, and a per-course `cardFetchPromises` map dedupes card requests.

Current effective behavior:

- `load()` reads and parses `localStorage` once and falls back to seeds only when the key is missing or parsing fails (`store.js:10-19`). Dev persistence is still not runtime-tested.
- `fetchCourses()` dev preloads each course's cards by real course id; dev-store tests cover the resulting due/new counts (`store.js:31-45`).
- `getCourse()` assumes `coursesCache` is populated. `Study` awaits `fetchCourses`/`fetchCards` before calling it; `Editor`/`CourseDetail` do the same and render errors when the course is missing (`store.js`, `useStudySession.js`).
- `getDueTime()` in `logic/scheduling.js` falls back to legacy `dueDate`, so seeded cards are classified correctly. Dev tests cover seed due/new counts.
- `getNewCards()` reads `card.new`; the `/api` response never includes `new`, so it is still empty in prod.
- `addCard()` uses `dev_getCards()` and saves the updated array in dev (`store.js:125-148`); saving is not runtime-tested. The editor disables saving until both sides are non-empty.
- `rateCard()` maps the UI's 0–3 rating to `/api`'s 1–4 scale; dev uses its own scheduler with 0–3 (`store.js:157-205`, `logic/scheduling.js`).
- `getCourseStatistics()` awaits cards in dev, computes `{due,new,reviewedToday}`, and unwraps the Axios response in prod (`store.js:216-229`, `CourseCard.jsx`). Failure falls back to a caught-up card.
- `fetchStats()` (`store.js:231-257`) feeds `Sidebar`; it is also used by tests.

### Auth and CSRF

- `AuthProvider` is a localStorage mock in Vite dev. `signIn` assigns `Student` if a password was typed, otherwise `Guest`; `signUp` assigns `Member` (`AuthProvider.jsx`).
- In production builds, `AuthProvider` calls `GET /api/me` and hydrates only `user` (id/name/email/role); `permissions` and `context` are discarded. No backend password login is called and `localStorage.token` is never written.
- `/db` login exists but is unreachable from the UI.
- `api.js` uses `withCredentials: true`, attaches `Authorization: Bearer <localStorage.token>` if present, and reads the `decksterity_csrf` cookie to send `X-CSRF-Token` on mutating requests.
- `vite.config.js` proxies `/api` and `/lti` to `http://localhost:8000`, but `api.js` still hardcodes `http://localhost:8000/api` in dev, so dev requests bypass the proxy.

### UI behavior

- `Dashboard` fetches courses and renders `CourseCard`s; “Clear all memory” is dev-only and calls `resetData()`.
- `CourseDetail` fetches courses and cards, shows due/new/total, starts study with a limit. It does not render a card list.
- `Study` uses `useStudySession` to load/queue cards and `StudyHeader`/`StudySummary` for layout; it builds a shuffle of due + new cards and calls `rateCard` per rating. Direct navigation is not runtime-tested.
- `Editor` only adds cards; there is no edit/delete/promote UI. It has loading/error states and requires both sides before saving.
- Shared page UI lives in `PageLayout`, `BackButton`, `CourseHeader`, `CourseStats`, `RatingButtons`, `StudyHeader`, and `StudySummary`.
- `FlashCard` renders KaTeX via `utils/latex.jsx` and collects an optional typed answer.
- Styling lives in `index.css` (927 lines, CSS variables, dark/light via `data-theme`); `App.css` is unused.

## Intended direction

A single, deliberately unified backend:

```text
Browser (same origin)
  ├── /api/*      app API, session-cookie auth, Postgres
  ├── /lti/*      OIDC login, launch, JWKS, deep linking, AGS/NRPS helpers
  └── /           SPA fallback
FastAPI
  ├── auth sessions (HttpOnly cookie) or dev mock
  ├── courses/decks + cards + reviews (FSRS state per user)
  ├── LTI platform/deployment config + identity mapping
  └── Postgres (migrations checked in)
```

Principles:

1. `(issuer, client_id, sub)` is the durable identity for LTI users. Course role is per `(platform, context, user)`.
2. Postgres is the only durable store; `model.py` is retired or reduced to a thin adapter over it.
3. The SPA calls one API origin. Remove the localhost base URL and mock auth for production.
4. Keep the seeded dev mode behind `import.meta.env.DEV`; verify the fixed `load()` persistence in a browser before relying on it.
5. LTI progress is stored in detail locally; gradebook passback is a separate, rate-limited projection (see `lti-canvas.md`).
6. Add schema migrations (Alembic or plain SQL files) before extending `/db`/LTI tables further; there is no migration tool today.

## Cross-cutting concerns

- Configuration: all config is via env vars (see `.env.example`): `DECKSTERITY_SECRET_KEY`, `JWT_TTL_MINUTES`, `DATABASE_URL`/`POSTGRES_*`, `LTI_*`. Local LTI key lives in gitignored `secrets/lti_private_key.pem`.
- Security: CORS allowlist (localhost 5173), CSRF double-submit header for mutating `/api/*` when an LTI session cookie is present, JWT expiry on `/db`, bootstrap-only admin setup, no rate limiting, no `/api` auth. `/lti/login` uses an exact target-link allowlist; `/lti/launch` validates signature/alg/iss/aud/azp/nonce/deployment/version/message type/target link.
- Errors: `/api` raises `HTTPException` with `detail`; the frontend often logs and swallows. Standardize one error envelope if the API is rewritten.
- Observability: `print()` pool logs remain in the backend; frontend course/card debug logs were removed, with `console.error` left on error paths. Do not add PII/token logging.
- Testing: frontend Vitest/jsdom tests cover logic, dev store, production store mapping, and page/component flows (61 tests; pass on Node 26.15.1, 2026-12-23). CI workflows exist (actions upgraded 2026-12-23 to Node 24 action runtimes, frontend job Node 26) but a green run after the upgrade is unverified; there is still no backend test suite. Use FastAPI `TestClient` (needs `httpx`, not installed) or curl for backend changes. `py_compile` passes on the modified backend files; runtime endpoints not yet re-exercised.
- Privacy: LTI adds PII (sub/email/name, memberships) in Postgres; define retention/access rules with any deployment.

## Decision log

- 2026-11-19: Documented `/api` as prototype and `/db` as intended persistence; no code unification yet.
- 2026-11-19: Chose LTI 1.3 + LTI Advantage (NRPS/AGS) over LTI 1.1; see `lti-canvas.md`.
- 2026-11-19: Keep Canvas role detection server-side from signed launch/NRPS only.
- 2026-11-19: Refactored frontend pages around shared components/hooks; added Vitest/jsdom/Testing Library and 61 tests; fixed loading/error states and data-layer count/rating/stats issues.
- 2026-12-16: Moved local LTI private key out of `rsa.txt` into gitignored `secrets/`; added `.env.example`; moved compose secrets out of the committed file.
- 2026-12-16: Hardened auth/LTI: JWT `exp`, bootstrap-only admin setup, env-only DB config, exact launch allowlist, required LTI 1.3 version, `azp` check, CSRF cookie + `X-CSRF-Token` middleware on `/api`.
- 2026-12-23: Added CI + GHCR publish workflows, production frontend build/non-root/healthchecks, nginx `/lti` proxy + forwarded headers, and `podman-compose.prod.yml` for team-server deployment behind a TLS reverse proxy.
- 2026-12-26: Added Docker Hub publishing to `publish.yml` (conditional on `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN` secrets; GHCR remains always-on), renamed compose `GHCR_IMAGE_PREFIX` to registry-neutral `IMAGE_PREFIX`, removed the obsolete compose `version` key, made the backend Dockerfile copy only `app/`, and hardened both `.dockerignore` files against env files, keys, secrets, SQL/DB dumps, logs, and editor folders.
