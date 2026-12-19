from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes.auth import router as auth_router
from app.api.routes.consumers import router as consumers_router
from app.api.routes.dashboard import router as dashboard_router
from app.api.routes.dataset import router as dataset_router
from app.api.routes.detection import router as detection_router
from app.api.routes.early_warning import router as early_warning_router
from app.api.routes.geographic import router as geographic_router
from app.api.routes.health import router as health_router
from app.api.routes.investigations import router as investigations_router
from app.api.routes.models import router as models_router
from app.api.routes.profiles import router as profiles_router
from app.api.routes.reports import router as reports_router
from app.core.config import get_settings
from app.core.logging import logger


@asynccontextmanager
async def lifespan(_: FastAPI):
    settings = get_settings()
    logger.info(
        "Starting %s v%s (env=%s, supabase_configured=%s, db_configured=%s)",
        settings.app_name,
        settings.app_version,
        settings.app_env,
        settings.is_supabase_configured,
        settings.is_database_configured,
    )
    yield
    logger.info("Shutting down %s", settings.app_name)


def create_application() -> FastAPI:
    settings = get_settings()

    application = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description=(
            "FastAPI backend for VoltGuard AI — software-only electricity theft detection "
            "using historical CSV consumption datasets and Supabase."
        ),
        lifespan=lifespan,
    )

    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(health_router, prefix="/api")
    application.include_router(auth_router, prefix="/api")
    application.include_router(profiles_router, prefix="/api")
    application.include_router(dashboard_router, prefix="/api")
    application.include_router(dataset_router, prefix="/api")
    application.include_router(consumers_router, prefix="/api")
    application.include_router(geographic_router, prefix="/api")
    application.include_router(detection_router, prefix="/api")
    application.include_router(early_warning_router, prefix="/api")
    application.include_router(models_router, prefix="/api")
    application.include_router(investigations_router, prefix="/api")
    application.include_router(reports_router, prefix="/api")

    @application.get("/", tags=["Root"])
    def read_root() -> dict[str, str]:
        return {
            "service": settings.app_name,
            "version": settings.app_version,
            "health": "/api/health",
            "docs": "/docs",
        }

    return application


app = create_application()
