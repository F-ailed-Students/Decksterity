# API Reference (actual behavior)

Snapshot: 2026-12-16. Derived from `backend/app/main.py`, `model.py`, `db.py`, and `lti.py`. This file is authoritative over `Specification.txt`; `README.md` lists the same actual routes.

Base URL: `http://localhost:8000` in local dev. In the Podman stack, use same-origin `/api` on `http://localhost:3000`; nginx proxies it to `card_backend` (nginx does not proxy `/lti/` yet). The master app mounts:

- `/api` — in-memory decks/cards/FSRS prototype, **no auth**, plus `/api/me` from `lti.py`
- `/lti` — LTI 1.3 Phase 0/1 endpoints from `lti.py`
- `/db` — Postgres accounts/cards, **JWT auth** on some routes

Errors are FastAPI’s standard `{"detail": "..."}`. Validation failures are `422` with a detail array. There is no versioning and no OpenAPI customization per sub-app.

`main.py` adds a middleware: mutating (`POST`, `PUT`, `PATCH`, `DELETE`) requests under `/api/` that carry the `decksterity_session` cookie must also send `X-CSRF-Token` matching the session’s CSRF token, otherwise `403 {"detail":"Invalid CSRF token"}`. Requests without a session cookie are not checked.

## `/api` endpoints

| Method | Path | Auth | Purpose | Notes |
| --- | --- | --- | --- | --- |
| GET | `/api/decks` | none | List decks | Only `{"id","name"}`; starts with `default` |
| POST | `/api/deck_create` | none | Create deck | Returns a message string containing the generated id, not JSON fields |
| GET | `/api/decks/{deck_id}/cards` | none | List cards in a deck | Card shape below |
| POST | `/api/decks/{deck_id}/cards/add` | none | Add card | `created_by` is accepted from the body |
| GET | `/api/cards` | none | All cards across decks | Return annotation is `List[Flashcard]` while the handler returns dicts; output shape is unreliable |
| GET | `/api/stats` | none | Global counts | `{due,new,reviewedToday}` |
| GET | `/api/decks/{deck_id}/stats` | none | Per-deck counts | Missing deck raises `KeyError` → 500 |
| POST | `/api/review` | none | Apply FSRS review | `rating` must be 1–4; invalid values silently become Good |
| PATCH | `/api/decks/{deck_id}/cards/{card_id}` | none | Edit card fields | Uses deprecated Pydantic `.dict()` |
| GET | `/api/me` | LTI session cookie | Current user, context, role, permissions | Defined in `lti.py` (see below) |

Data resets whenever the backend process restarts.

### Card shape (`/api`)

`GET /decks/{id}/cards` returns, per card:

```json
{
  "id": 1,
  "front": "Question text",
  "back": "Answer text",
  "subject": null,
  "Created By": "",
  "due": 1760000000000,
  "stability": 1.2931,
  "difficulty": 5.0
}
```

- `due` is epoch **milliseconds**.
- There is no `new` field; `getNewCards()` in the frontend therefore never sees new cards in prod.
- `Created By` has a space and is derived from `created_by.display_name`.
- `stability`/`difficulty` may be `null`.

### Requests

`POST /api/deck_create`

```json
{ "name": "Neuroanatomy" }
```

Response:

```json
{ "message": "Deck Neuroanatomy created, id: Neuroana_ab12Cd" }
```

`POST /api/decks/{deck_id}/cards/add`

```json
{
  "front": "What is the blood supply to the head of the femur?",
  "back": "Medial circumflex femoral artery...",
  "subject": "Anatomy",
  "is_public": false,
  "created_by": { "id": 7, "email": "teacher@example.edu", "display_name": "Dr. Lee", "account_type": "Teacher" }
}
```

`created_by` is optional but entirely client-controlled; treat it as untrusted and remove it when auth lands.

`POST /api/review`

```json
{ "deck_id": "default", "card_id": 1, "rating": 3 }
```

Response: `{ "next_review": 1760000000000 }`. Rating mapping is `1=Again, 2=Hard, 3=Good, 4=Easy` (`model.py:82-95`). Anything else becomes Good.

`PATCH /api/decks/{deck_id}/cards/{card_id}` accepts any subset of `front`, `back`, `subject`, `is_public`.

### Example

```bash
curl http://localhost:8000/api/decks
curl -X POST http://localhost:8000/api/deck_create -H "Content-Type: application/json" -d "{\"name\":\"Test\"}"
curl http://localhost:8000/api/decks/default/cards
curl -X POST http://localhost:8000/api/review -H "Content-Type: application/json" -d "{\"deck_id\":\"default\",\"card_id\":1,\"rating\":3}"
```

## `/db` endpoints

All routes below are under `/db`. Most accept an optional `X-Database-Name` header; only `mydb` is allowed.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| POST | `/db/login` | none | Email/password → HS256 JWT |
| POST | `/db/cards` | Bearer | Create card owned by current user |
| GET | `/db/cards/{card_id}` | none | Read one card |
| DELETE | `/db/cards/{card_id}` | Bearer | Delete own card |
| PATCH | `/db/cards/{card_id}/promote` | Bearer, role `Teacher` | Set `is_public = true` |
| POST | `/db/users/admin/setup` | none | Create the initial `GlobalAdmin` (bootstrap only; 403 once one exists) |
| POST | `/db/users` | Bearer | Create Student/Teacher (GlobalAdmin only for Teacher) |
| DELETE | `/db/users/{target_user_id}` | Bearer | Delete a user below the requester’s role |

Notes:

- `POST /db/login` body: `{"email_address":"...","password":"..."}`. Response: `{"message":"Login successful","access_token":"...","token_type":"bearer"}`.
- The JWT payload is `{"sub": account_id, "role": type, "iat": ..., "exp": ...}`; lifetime is `JWT_TTL_MINUTES` (default 60) and decode requires `exp`, `iat`, `sub`, `role`. There is no refresh/revocation list.
- `POST /db/cards` body: `{"course_id":1,"tag":"...","is_public":false,"front_text":"...","back_text":"..."}`. The `accounts`, `courses`, and `cards` tables are auto-created at startup (`db.py:init_schema`); not migration-managed.
- `POST /db/users/admin/setup` body: `{"email":"...","password":"...","display_name":"...","role":"..."}`; `role` is ignored and `GlobalAdmin` is always used. It is bootstrap-only: it locks `accounts` and returns 403 if a `GlobalAdmin` already exists.
- `PATCH /db/cards/{id}/promote` checks `role != "Teacher"`, so `GlobalAdmin` gets 403.
- Database config comes from `DATABASE_URL`, or from `POSTGRES_USER` + `POSTGRES_PASSWORD` (plus optional `POSTGRES_HOST` default `localhost`, `POSTGRES_PORT` default `5432`, `POSTGRES_DB` default `mydb`). There is no hardcoded `user`/`password` fallback; a missing config raises an error. Compose requires `POSTGRES_PASSWORD` from `.env`.

### Example

```bash
curl -X POST http://localhost:8000/db/login -H "Content-Type: application/json" -d "{\"email_address\":\"a@b.c\",\"password\":\"secret\"}"
curl -X POST http://localhost:8000/db/cards -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" -d "{\"course_id\":1,\"tag\":\"x\",\"is_public\":false,\"front_text\":\"Q\",\"back_text\":\"A\"}"
```

## LTI 1.3 endpoints (Phase 0/1, implemented)

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/lti/jwks` | none | Tool public JWK for the platform |
| GET, POST | `/lti/login` | none | OIDC login initiation (302 to platform auth URL) |
| POST | `/lti/launch` | none (state/nonce + signed JWT) | Validate launch JWT, create session, redirect to SPA (303) |
| GET | `/lti/logout` | session cookie | Delete session row, clear cookies, redirect to SPA |
| GET | `/api/me` | session cookie | Current identity, context, role, and permissions |

Implementation details:

- Config env vars: `LTI_PUBLIC_BASE_URL`, `LTI_APP_BASE_URL`/`APP_BASE_URL`, `LTI_ISSUER`, `LTI_CLIENT_ID`, `LTI_DEPLOYMENT_ID`, `LTI_OIDC_AUTH_URL`, `LTI_TOKEN_URL`, `LTI_JWKS_URL`, `LTI_KEY_ID`, `LTI_PRIVATE_KEY_PEM`/`LTI_PRIVATE_KEY_PATH`, `LTI_SESSION_TTL_MINUTES`, `LTI_STATE_TTL_MINUTES`, `LTI_COOKIE_SECURE`, `LTI_ALLOWED_TARGET_LINK_URIS`. Default registration is Saltire's test platform; stored registrations live in `lti_platforms`.
- `/lti/login` looks up a registration by `(iss, client_id)` and requires `target_link_uri` to exactly match `<LTI_PUBLIC_BASE_URL>/lti/launch` or an entry in `LTI_ALLOWED_TARGET_LINK_URIS` (trailing slash ignored). It stores a single-use `state` + `nonce` (expiry `LTI_STATE_TTL_MINUTES`, default 10) in `lti_auth_states`.
- `/lti/launch` validates: state unused/unexpired (deleted atomically), RS256 signature via the stored platform’s JWKS URL, `iss`, `aud`, required `exp`/`iat`/`aud`/`iss`/`sub` (leeway 60s), `azp == client_id` when `aud` has multiple values, `nonce`, `target_link_uri` claim (allowlist and matches the state record), `deployment_id`, `message_type` (`LtiResourceLinkRequest` or `LtiDeepLinkingRequest`), `version == "1.3.0"`, non-empty `sub`, and `context.id`. Deep Linking requests are accepted but not handled beyond session creation.
- Role mapping uses context-membership URIs only: TA sub-role or standalone TA → `TA`; `Instructor` → `Teacher`; `Learner` → `Student`; anything else defaults to `Student`.
- On success it upserts `lti_users`/`lti_contexts`/`lti_memberships`, creates a hashed opaque session in `lti_sessions`, sets HttpOnly `decksterity_session` and readable `decksterity_csrf` cookies (`Secure` when configured/https `LTI_PUBLIC_BASE_URL`, `SameSite=None` when secure else `Lax`), and redirects 303 to the app base URL. Logout clears both cookies.
- `/api/me` response:

```json
{
  "authenticated": true,
  "user": {"id": "<sub>", "name": "...", "email": "...", "role": "Teacher"},
  "context": {"id": "...", "label": "...", "title": "..."},
  "permissions": {"canStudy": true, "canAuthor": true, "canViewRoster": true, "canSyncGrades": true}
}
```

  Missing/expired session → 401. `canAuthor`/`canViewRoster`/`canSyncGrades` are true for `TA`/`Teacher`; `canStudy` is always true.
- The frontend calls `/api/me` only in production builds, uses only `user`, and does not yet gate UI on `permissions`.
- The LTI tables (`lti_platforms`, `lti_contexts`, `lti_users`, `lti_memberships`, `lti_auth_states`, `lti_sessions`) are auto-created at startup in the same Postgres DB as `/db`. Canvas/Saltire have not yet verified the flow end-to-end; only a synthetic signed launch was exercised (2026-11-20, before the 2026-12-16 hardening).

### Planned LTI endpoints (not implemented)

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/lti/deep-link` | Return deep-linking content-item form |
| GET | `/api/courses` | Courses visible to the current identity |
| POST | `/api/reviews` | Persist a review for the current identity |
| GET | `/api/courses/{id}/roster` | Teacher/TA-only NRPS roster |
| POST | `/api/courses/{id}/grade-sync` | Push aggregate score via AGS |

## Frontend usage matrix

| `store.js` function | Dev path | Prod path | Status |
| --- | --- | --- | --- |
| `fetchCourses` | localStorage (seed fallback) → `coursesCache` | `GET /api/decks` | Prod only ever sees the `default` deck |
| `fetchCards` | seeds filtered by `courseId` | `GET /api/decks/{id}/cards` | Per-course in-flight promise; not runtime-tested |
| `addCard` | localStorage via `dev_getCards()` | `POST /api/decks/{id}/cards/add` | Editor requires both sides; saving not runtime-tested |
| `rateCard` | local SM-2 with 0–3 | `POST /api/review` with 1–4 | UI 0–3 mapped to API 1–4; unit-tested |
| `getCourseStatistics` | local counts | `GET /api/decks/{id}/stats` | Unwraps `{due,new}`; unit-tested, not backend-tested |
| `fetchStats` | local counts | `GET /api/stats` | Used by `Sidebar` |

Nothing in the frontend calls `/db`, and nothing calls `PATCH /api/decks/{id}/cards/{id}`, `POST /api/deck_create`, `GET /api/cards`, or `/lti/*` directly. `api.js` sends `X-CSRF-Token` from the `decksterity_csrf` cookie on mutating requests.

## Documented elsewhere but not implemented

`Specification.txt` describes a different product surface than the code. These do **not** exist:

| Documented | Closest reality |
| --- | --- |
| `POST /register` | `POST /db/users/admin/setup` or `POST /db/users`; mock signup in the SPA |
| `POST /auto-login` | Nothing; JWT is returned by `POST /db/login` |
| `POST /courses`, `POST /courses/join` | No course endpoints at all |
| `PUT /cards/{id}` | `PATCH /api/decks/{deck_id}/cards/{card_id}` or `/db` promote |
| `POST /cards/{id}/promote` | `PATCH /db/cards/{card_id}/promote` |
| cookie-based sessions (password auth) | JWT in a response body for `/db`; LTI session cookie for `/api/me` only |

## Development notes

- `api.js` uses `http://localhost:8000/api` in dev and same-origin `/api` in production. nginx proxies `/api/` to `card_backend` without stripping the prefix, but does not proxy `/lti/`.
- `main.py` CORS allows only `http://localhost:5173` and `http://127.0.0.1:5173`; requests with credentials are permitted for those origins.
- The frontend and backend are separate origins in dev. Vite proxies `/api` and `/lti` to `:8000`, though `api.js` still uses an absolute URL in dev; for cross-origin cookies, use HTTPS plus `SameSite=None; Secure` (plain-HTTP cookies are not `Secure`).
- Local backend `/db` and `/lti` need Postgres and DB env config (`DATABASE_URL` or `POSTGRES_*`); `run.ps1` does not start Postgres.
- FastAPI’s generated docs are available at `/docs` and `/api/docs`; the `/db` docs are at `/db/docs`.
