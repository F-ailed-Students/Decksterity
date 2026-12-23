# Decksterity

Spaced-repetition flashcard app using FSRS scheduling: React 19 + Vite SPA, FastAPI backend, Postgres.

## Current status

- **Dev frontend** (`npm run dev`): runs entirely from `localStorage` + demo seed data (`frontend/src/seed.js`); auth is a localStorage mock; no backend or Postgres needed.
- **Production frontend** (`npm run build`): calls same-origin `/api`; auth comes from the LTI 1.3 session cookie (`GET /api/me`).
- **Backend** (`backend/app/main.py`): `master_app` mounts:
  - `/api` — in-memory prototype (`model.py`): decks, cards, FSRS review engine, stats; data resets on restart; no auth.
  - `/db` — Postgres accounts/cards (`db.py`): Argon2 passwords, HS256 JWTs with `exp`, role hierarchy; not used by the UI.
  - `/lti` + `/api/me` — LTI 1.3 Phase 0/1 (`lti.py`): JWKS, OIDC login initiation, signed launch validation, user/context/role upsert, session + CSRF cookies, `/api/me`.
- **Not done yet**: LTI progress persistence per user, NRPS roster, AGS grade passback, Deep Linking, course/deck creation UI, backend tests, CI, schema migrations. Schemas for `/db` and LTI tables are auto-created at startup.
- **LTI testing**: default registration is the Saltire test platform; only a synthetic signed launch has been exercised. Not yet verified in Saltire or Canvas. Full local LTI testing still needs Postgres and a production-style frontend build.
- Details and known issues: [`docs/status.md`](docs/status.md), [`docs/api.md`](docs/api.md), [`docs/architecture.md`](docs/architecture.md), [`docs/lti-canvas.md`](docs/lti-canvas.md). `Specification.txt` is the older aspirational spec.

## Project structure

```text
backend/
  app/
    main.py       master FastAPI app (/lti, /api, /db) + CSRF middleware
    model.py      in-memory /api prototype (decks, FSRS reviews, stats)
    db.py         /db Postgres accounts/cards, JWT + Argon2
    lti.py        LTI 1.3 Phase 0/1 endpoints + tables
  requirements.txt
  Dockerfile
frontend/
  src/
    api.js        Axios client (bearer token + X-CSRF-Token)
    store.js      data layer: dev localStorage vs prod Axios
    context/      AuthProvider (dev mock / prod /api/me), ThemeProvider
    pages/        Login, Dashboard, CourseDetail, Study, Editor, Error404
    components/   shared UI + flashcards
    logic/, hooks/
    seed.js       dev demo courses/cards
  nginx.conf      SPA fallback + /api proxy (no /lti proxy yet)
podman-compose.yml
run.ps1
.env.example      env template (copy to .env; never commit .env)
docs/
```

## Requirements

- Node.js 20.19+ or 22.12+ and npm (Vite 8)
- Python 3 with `backend/requirements.txt`
- Postgres 15 for `/db` and LTI tables
- Podman + Podman Compose for the container stack (optional)

## Local development

1. Install frontend dependencies:

```powershell
cd frontend
npm install
cd ..
```

2. Configure environment (copy `.env.example` to `.env` and replace placeholder values). Never commit `.env` or keys.

3. Run the local runner:

```powershell
.\run.ps1            # Vite :5173 + API :8000
.\run.ps1 -Open      # also open the browser
.\run.ps1 -NoBackend # frontend only (localStorage mode)
.\run.ps1 -Tests     # frontend tests, lint, build, backend import check
```

`run.ps1` does not start Postgres. The dev frontend uses localStorage and does not call the backend. To exercise `/db` or `/lti` against a host-run backend, start Postgres (e.g. `podman compose up -d card_db`) and set `DATABASE_URL` or `POSTGRES_USER` + `POSTGRES_PASSWORD` (optional `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`). There is no hardcoded fallback credential.

## Podman stack

```bash
cp .env.example .env   # set DECKSTERITY_SECRET_KEY and POSTGRES_PASSWORD
podman compose up --build --force-recreate --detach
```

- Frontend: `http://localhost:3000`
- API: `http://localhost:8000`
- Postgres: `localhost:5432`

`podman-compose.yml` reads secrets from the environment/`.env`; compose refuses to start if `DECKSTERITY_SECRET_KEY` or `POSTGRES_PASSWORD` is unset. nginx proxies `/api/` to `card_backend`; `/lti/` is not proxied yet (add a location block before testing LTI through the container stack).

Stop with `podman-compose -f podman-compose.yml down`.

## Configuration

| Variable | Purpose |
| --- | --- |
| `DECKSTERITY_SECRET_KEY` | Required by `db.py` for JWT signing (HMAC) |
| `JWT_TTL_MINUTES` | `/db` JWT lifetime in minutes (default 60) |
| `DATABASE_URL` | Postgres DSN; alternative to `POSTGRES_*` |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB` | Postgres connection parts when `DATABASE_URL` is unset |
| `LTI_PUBLIC_BASE_URL` | Public tool origin used for launch links (default `http://localhost:8000`) |
| `LTI_APP_BASE_URL` / `APP_BASE_URL` | SPA redirect target after launch/logout (default `http://localhost:3000`) |
| `LTI_KEY_ID` | JWK `kid` for the tool signing key |
| `LTI_PRIVATE_KEY_PEM` / `LTI_PRIVATE_KEY_PATH` | Tool RSA private key; unset generates an ephemeral key (warning) |
| `LTI_SESSION_TTL_MINUTES` / `LTI_STATE_TTL_MINUTES` | Session and OIDC state lifetimes (defaults 60 / 10) |
| `LTI_COOKIE_SECURE` | Force `Secure` cookies (otherwise inferred from an https `LTI_PUBLIC_BASE_URL`) |
| `LTI_ALLOWED_TARGET_LINK_URIS` | Comma-separated exact allowed `target_link_uri` values (default `<LTI_PUBLIC_BASE_URL>/lti/launch`) |
| `LTI_ISSUER`, `LTI_CLIENT_ID`, `LTI_DEPLOYMENT_ID`, `LTI_OIDC_AUTH_URL`, `LTI_TOKEN_URL`, `LTI_JWKS_URL` | Platform registration (defaults are Saltire's test platform) |

Generate a local LTI signing key:

```powershell
New-Item -ItemType Directory -Force secrets
py -c "from cryptography.hazmat.primitives.asymmetric import rsa; from cryptography.hazmat.primitives import serialization as s; k=rsa.generate_private_key(public_exponent=65537,key_size=2048); open('secrets/lti_private_key.pem','wb').write(k.private_bytes(s.Encoding.PEM,s.PrivateFormat.PKCS8,s.NoEncryption()))"
```

`secrets/`, `.env`, and key files are gitignored. If you run the backend from `backend/app`, a relative `LTI_PRIVATE_KEY_PATH` is resolved from that directory.

## API overview

Actual routes (see [`docs/api.md`](docs/api.md) for request/response details):

- `/api` (no auth): `GET /decks`, `POST /deck_create`, `GET /decks/{id}/cards`, `POST /decks/{id}/cards/add`, `GET /cards`, `GET /stats`, `GET /decks/{id}/stats`, `POST /review`, `PATCH /decks/{id}/cards/{id}`
- `/api/me` (LTI session cookie): current user, context, role, permissions
- `/db` (JWT where noted): `POST /login`, `POST /cards`, `GET /cards/{id}`, `DELETE /cards/{id}`, `PATCH /cards/{id}/promote`, `POST /users/admin/setup` (bootstrap only), `POST /users`, `DELETE /users/{id}`
- `/lti`: `GET /jwks`, `GET|POST /login`, `POST /launch`, `GET /logout`

## Frontend commands

```bash
cd frontend
npm run dev         # dev server
npm test            # Vitest (requires Node >= 20.19 / 22.12)
npm run lint
npm run build
```

## License

See [`LICENSE`](LICENSE).
