# Decksterity

Spaced-repetition flashcard app using FSRS scheduling: React 19 + Vite SPA, FastAPI backend, Postgres.

## Current status

- **Dev frontend** (`npm run dev`): runs entirely from `localStorage` + demo seed data (`frontend/src/seed.js`); auth is a localStorage mock; no backend or Postgres needed.
- **Production frontend** (`npm run build`): calls same-origin `/api`; auth comes from the LTI 1.3 session cookie (`GET /api/me`).
- **Backend** (`backend/app/main.py`): `master_app` mounts:
  - `/api` — in-memory prototype (`model.py`): decks, cards, FSRS review engine, stats; data resets on restart; no auth.
  - `/db` — Postgres accounts/cards (`db.py`): Argon2 passwords, HS256 JWTs with `exp`, role hierarchy; not used by the UI.
  - `/lti` + `/api/me` — LTI 1.3 Phase 0/1 (`lti.py`): JWKS, OIDC login initiation, signed launch validation, user/context/role upsert, session + CSRF cookies, `/api/me`.
- **Not done yet**: LTI progress persistence per user, NRPS roster, AGS grade passback, Deep Linking, course/deck creation UI, backend test suite, schema migrations. Schemas for `/db` and LTI tables are auto-created at startup. CI and container image publish workflows (Docker Hub + GHCR) are defined in `.github/workflows/`; their first GitHub run is still pending.
- **LTI testing**: default registration is the Saltire test platform; only a synthetic signed launch has been exercised. Not yet verified in Saltire or Canvas. For remote LTI testing, deploy the published images to the team server behind HTTPS (see [Container images and server deployment](#container-images-and-server-deployment)).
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
  nginx.conf      SPA fallback + /api and /lti proxies
.github/workflows/
  ci.yml          lint/test/build, backend import + smoke, container build check
  publish.yml     build and push backend/frontend images to Docker Hub (when configured) and GHCR
podman-compose.yml
podman-compose.prod.yml  server stack pulling registry images (Docker Hub or GHCR)
run.ps1
.env.example      env template (copy to .env; never commit .env)
docs/
```

## Requirements

- Node.js 26+ and npm (Vite 8; CI and the frontend image use Node 26)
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

`run.ps1` loads `.env` into the process environment when present (existing environment variables take precedence) but does not start Postgres. The dev frontend uses localStorage and does not call the backend. To exercise `/db` or `/lti` against a host-run backend, start Postgres (e.g. `podman compose up -d card_db`) and set `DATABASE_URL` or `POSTGRES_USER` + `POSTGRES_PASSWORD` (optional `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DB`), either in `.env` or in the environment. There is no hardcoded fallback credential.

## Podman stack (local)

```bash
cp .env.example .env   # set DECKSTERITY_SECRET_KEY and POSTGRES_PASSWORD
podman compose -f podman-compose.yml up --build --force-recreate --detach
```

- Frontend: `http://localhost:3000`
- API: `http://localhost:8000`
- Postgres: `localhost:5432`

`podman-compose.yml` builds the images locally and reads secrets from the environment/`.env`; compose refuses to start if `DECKSTERITY_SECRET_KEY` or `POSTGRES_PASSWORD` is unset. nginx proxies `/api/` and `/lti/` to `card_backend`. The local stack mounts `./secrets` read-only at `/run/secrets`; if `secrets/lti_private_key.pem` is missing, the backend warns and uses an ephemeral key.

Stop with `podman compose -f podman-compose.yml down`.

## Container images and server deployment

GitHub Actions publishes images on pushes to `main`, `v*` tags, and manual dispatch (`.github/workflows/publish.yml`):

- **Docker Hub** (when repository secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` are set):

  - `docker.io/<dockerhub-user>/<repo>-backend`
  - `docker.io/<dockerhub-user>/<repo>-frontend`

- **GHCR** (always, using the built-in token):

  - `ghcr.io/<owner>/<repo>-backend`
  - `ghcr.io/<owner>/<repo>-frontend`

Image names use the lowercase repository name. For Docker Hub, the namespace defaults to `DOCKERHUB_USERNAME`; set the repository variable `DOCKERHUB_NAMESPACE` to push to a Docker Hub organization instead. Tags are the branch/tag name, `sha-<short>`, and `latest` (default branch only). Docker Hub publishing is skipped with a workflow notice when its secrets are missing, while GHCR still publishes. Add `DOCKERHUB_USERNAME` and a Docker Hub access token with Read & Write permissions as `DOCKERHUB_TOKEN` under repository Settings → Secrets and variables → Actions; never commit them. Create the `decksterity-backend` and `decksterity-frontend` repositories on Docker Hub if your account does not auto-create them on first push. `GITHUB_TOKEN` with `packages: write` is used for GHCR. If the package/repository is private, authenticate on the server before pulling (`podman login docker.io` or `podman login ghcr.io`).

The publish workflow only runs on trusted repository events (`push` to `main`/`v*` and `workflow_dispatch`), never on pull requests, so registry secrets are not exposed to fork PRs. Build contexts exclude `.env*`, private keys, local secrets, SQL/DB dumps, editor folders, and logs via `frontend/.dockerignore` and `backend/.dockerignore`; the backend image copies only `app/`, and the frontend image copies only the built `dist/` into nginx.

CI (`.github/workflows/ci.yml`) runs on pushes to `main`, pull requests, and manual dispatch: frontend lint/test/build (Node 26), backend compile/import plus a smoke run against a Postgres 15 service, and a container build check for both images. Actions use current Node 24 runtimes (`actions/checkout@v7`, `setup-node@v7`, `setup-python@v7`, and Docker actions v4/v6/v7).

### Publish manually with Podman

`podman-compose.prod.yml` pulls published images, so push them from CI or build and push them from a workstation:

```bash
podman login docker.io
podman build --platform linux/amd64 -t docker.io/<dockerhub-user>/decksterity-backend:latest ./backend
podman build --platform linux/amd64 -t docker.io/<dockerhub-user>/decksterity-frontend:latest ./frontend
podman push docker.io/<dockerhub-user>/decksterity-backend:latest
podman push docker.io/<dockerhub-user>/decksterity-frontend:latest
```

Use the same lowercase names in `.env` (`IMAGE_PREFIX=docker.io/<dockerhub-user>/decksterity`). Podman-built images are standard OCI/Docker images and can be pulled by Podman or Docker. Build for the server's architecture (`linux/amd64` here); omit `--platform` only when building natively for the target host.

### Deploy on the team server

1. Generate the stable LTI RSA key locally (see [Configuration](#configuration)), copy `secrets/lti_private_key.pem` to the server's `secrets/lti_private_key.pem`, and create the server `.env` from `.env.example`.
2. Set server values in `.env`:

   ```dotenv
   IMAGE_PREFIX=docker.io/<dockerhub-user>/decksterity
   IMAGE_TAG=latest
   DECKSTERITY_SECRET_KEY=<long random value>
   POSTGRES_PASSWORD=<strong password>
   LTI_PUBLIC_BASE_URL=https://lti.example.edu
   LTI_APP_BASE_URL=https://lti.example.edu
   LTI_COOKIE_SECURE=true
   ```

   Use `IMAGE_PREFIX=ghcr.io/<owner>/<repo>` instead to pull GHCR images. Put the public HTTPS origin (your domain) in both `LTI_PUBLIC_BASE_URL` and `LTI_APP_BASE_URL`. Keep `LTI_ALLOWED_TARGET_LINK_URIS` unset to default to `<LTI_PUBLIC_BASE_URL>/lti/launch`, or set it if Saltire/Canvas uses a different target link URI.

3. Place a TLS-terminating reverse proxy (Caddy, nginx, Traefik, etc.) in front of the frontend container. `podman-compose.prod.yml` binds the frontend to `127.0.0.1:${FRONTEND_PORT:-3000}` by default; the proxy should send `Host` and `X-Forwarded-Proto: https` to it. Only `/` (SPA, `/api/`, `/lti/`) is served; Postgres and the backend are not published to the host.

4. Pull and start (or update) the stack:

   ```bash
   podman login docker.io   # skip if the image is public and anonymous pulls are acceptable
   podman compose -f podman-compose.prod.yml pull
   podman compose -f podman-compose.prod.yml up -d
   ```

   Update by changing `IMAGE_TAG` (for example to `sha-<short>`) or keeping `latest` and re-running pull + up. Postgres data lives in the `db_data` volume.

5. Register the platform developer key / tool URLs against your domain:
   - OIDC login initiation: `https://lti.example.edu/lti/login`
   - Launch / target link URI: `https://lti.example.edu/lti/launch`
   - JWKS: `https://lti.example.edu/lti/jwks`

   `podman-compose.prod.yml` defaults to the Saltire test registration values in `.env.example`; override `LTI_ISSUER`, `LTI_CLIENT_ID`, `LTI_DEPLOYMENT_ID`, `LTI_OIDC_AUTH_URL`, `LTI_TOKEN_URL`, and `LTI_JWKS_URL` in `.env` for another platform. Put the server's `LTI_PRIVATE_KEY_HOST_PATH` in `.env` if the key is not at `./secrets/lti_private_key.pem`.

The production stack passes the LTI key only as a read-only mount at `/run/secrets/lti_private_key.pem`; `.env` and `secrets/` remain gitignored and are excluded from Docker build contexts. The backend runs as UID `10001`, so the mounted key must be readable by that UID (for example `chown 10001:10001 secrets/lti_private_key.pem` or an equivalent group/ACL on the server copy). On SELinux hosts, relabel the key directory for container access (`chcon -Rt container_file_t secrets/`) or use a `:ro,Z` mount override. The compose file uses no legacy `version` key, so it works with current `podman compose` and Docker Compose v2.

## Configuration

ENV variables:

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
| `IMAGE_PREFIX`, `IMAGE_TAG` | Registry image prefix (`docker.io/<user>/<repo>` or `ghcr.io/<owner>/<repo>`) and tag used by `podman-compose.prod.yml` |
| `FRONTEND_BIND`, `FRONTEND_PORT` | Host bind address/port for the production frontend container (defaults `127.0.0.1:3000`) |
| `LTI_PRIVATE_KEY_HOST_PATH` | Host path to the LTI private key mounted by `podman-compose.prod.yml` |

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
npm test            # Vitest (Node 26)
npm run lint
npm run build
```

## License

See [`LICENSE`](LICENSE).
