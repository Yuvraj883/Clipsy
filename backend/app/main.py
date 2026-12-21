from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_config
from app.db import init_db
from app.routers import auth, billing, clips, jobs, media, overview, settings, storage, styles, usage, videos, worker, youtube
from app.security.hosts import allowed_hosts, hostname_of, is_host_allowed
from app.services.worker import WorkerRunner

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s [%(name)s] %(message)s")
logger = logging.getLogger("cleepsy.api")

_runner: WorkerRunner | None = None


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global _runner
    cfg = get_config()
    try:
        init_db()
    except Exception as exc:
        logger.warning("Database init skipped on startup: %s", exc)

    if cfg.cleepsy_worker != "external":
        _runner = WorkerRunner()
        _runner.start()
        logger.info("Inline background worker started.")

    yield

    if _runner:
        _runner.stop()
        _runner.join(timeout=10)
        logger.info("Inline background worker stopped.")


def create_app() -> FastAPI:
    cfg = get_config()
    app = FastAPI(title="Cleepsy API", version="1.0.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.frontend_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def host_allowlist_middleware(request: Request, call_next):
        host = hostname_of(request.headers.get("host"))
        allow = allowed_hosts(cfg.allowed_hosts, cfg.app_url, cfg.backend_url)
        if host and not is_host_allowed(host, allow):
            return JSONResponse({"error": "This host is not allowed."}, status_code=403)
        response = await call_next(request)
        return response

    @app.exception_handler(HTTPException)
    async def http_exception_handler(_request: Request, exc: HTTPException):
        message = exc.detail if isinstance(exc.detail, str) else "Request failed."
        return JSONResponse({"error": message, "detail": exc.detail}, status_code=exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def validation_exception_handler(_request: Request, exc: RequestValidationError):
        return JSONResponse({"error": "Invalid request payload.", "detail": exc.errors()}, status_code=422)

    @app.get("/health", tags=["health"])
    def health():
        return {"ok": True, "service": "cleepsy-fastapi"}

    for mod in (auth, overview, videos, clips, jobs, styles, media, settings, storage, usage, billing, youtube, worker):
        app.include_router(mod.router)

    return app


app = create_app()
