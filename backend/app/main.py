import threading

import uvicorn
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from db import app as db_app
from db import init_schema as init_db_schema
from lti import SESSION_COOKIE, api_router as lti_api_router
from lti import csrf_valid_for_session
from lti import init_schema as init_lti_schema
from lti import lti_router
from model import app as model_app

# 2. Create the Master Application
master_app = FastAPI(title="Master Server")

# Add CORS for local dev. Production uses same-origin /api and /lti.
master_app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}


@master_app.middleware("http")
async def csrf_protect(request: Request, call_next):
    if (
        request.method in _MUTATING_METHODS
        and request.url.path.startswith("/api/")
        and request.cookies.get(SESSION_COOKIE)
    ):
        if not await run_in_threadpool(csrf_valid_for_session, request):
            return JSONResponse(status_code=403, content={"detail": "Invalid CSRF token"})
    return await call_next(request)


_schema_ready = {"db": False, "lti": False}
_schema_lock = threading.Lock()


def ensure_db_schema():
    if _schema_ready["db"]:
        return
    with _schema_lock:
        if _schema_ready["db"]:
            return
        try:
            init_db_schema()
            _schema_ready["db"] = True
        except Exception as exc:
            print(f"DB schema initialization failed (will retry on demand): {exc}")


def ensure_lti_schema():
    if _schema_ready["lti"]:
        return
    with _schema_lock:
        if _schema_ready["lti"]:
            return
        try:
            init_lti_schema()
            _schema_ready["lti"] = True
        except Exception as exc:
            print(f"LTI schema initialization failed (will retry on demand): {exc}")


@master_app.middleware("http")
async def ensure_schemas(request: Request, call_next):
    path = request.url.path
    if path == "/db" or path.startswith("/db/"):
        if not _schema_ready["db"]:
            await run_in_threadpool(ensure_db_schema)
    elif (
        path == "/lti"
        or path.startswith("/lti/")
        or path in ("/api/me", "/api/me/")
        or (path.startswith("/api/") and request.cookies.get(SESSION_COOKIE))
    ):
        if not _schema_ready["lti"]:
            await run_in_threadpool(ensure_lti_schema)
    return await call_next(request)


# 3. Register LTI API routes before mounting the prototype app so /api/me is reachable.
master_app.include_router(lti_router, prefix="/lti")
master_app.include_router(lti_api_router, prefix="/api")
master_app.mount("/db", db_app)
master_app.mount("/api", model_app)


@master_app.on_event("startup")
def startup():
    ensure_db_schema()
    ensure_lti_schema()


if __name__ == "__main__":
    # 4. Tell Uvicorn to run the 'master_app'
    uvicorn.run("main:master_app", host="0.0.0.0", port=8000, reload=True)

