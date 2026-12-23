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


# 3. Register LTI API routes before mounting the prototype app so /api/me is reachable.
master_app.include_router(lti_router, prefix="/lti")
master_app.include_router(lti_api_router, prefix="/api")
master_app.mount("/db", db_app)
master_app.mount("/api", model_app)


@master_app.on_event("startup")
def startup():
    try:
        init_db_schema()
    except Exception as exc:
        print(f"DB schema initialization skipped: {exc}")
    try:
        init_lti_schema()
    except Exception as exc:
        print(f"LTI schema initialization skipped: {exc}")


if __name__ == "__main__":
    # 4. Tell Uvicorn to run the 'master_app'
    uvicorn.run("main:master_app", host="0.0.0.0", port=8000, reload=True)

