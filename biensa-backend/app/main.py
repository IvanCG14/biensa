import asyncio, logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.api import auth, clinical, subjects, ws, alerts, erasure
from .config import get_settings
from .crypto import PiiCipher
from .db import Pools
from .ingest.hub import Hub
from .ingest.mqtt_consumer import MqttConsumer
from .ingest.service import IngestService

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    app.state.settings, app.state.hub = s, Hub()
    app.state.cipher = PiiCipher.from_b64(s.pii_key_b64.get_secret_value(), s.pii_index_key_b64.get_secret_value())
    app.state.pools = Pools(); await app.state.pools.open(s)
    app.state.consumer = None
    if s.mqtt_enabled:
        app.state.consumer = MqttConsumer(s, IngestService(app.state.pools.ingest, app.state.hub, s))
        app.state.consumer.start(asyncio.get_running_loop())
    yield
    if app.state.consumer:
        await app.state.consumer.stop()
    await app.state.pools.close()


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(title="Biensa API", version="1.0", lifespan=lifespan,
                  docs_url="/docs" if s.docs_enabled else None, redoc_url=None, openapi_url="/openapi.json" if s.docs_enabled else None)
    if s.cors_origins:
        app.add_middleware(CORSMiddleware, allow_origins=s.cors_origins, allow_methods=["GET", "POST", "DELETE"],
                           allow_headers=["Authorization", "Content-Type"], allow_credentials=False)
    for r in (auth.router, subjects.router, clinical.router, clinical.ack_router, ws.router, alerts.router, erasure.router):
        app.include_router(r)

    @app.get("/healthz")
    async def healthz(): return {"ok": True}

    @app.get("/readyz")
    async def readyz():
        await app.state.pools.api.fetchval("SELECT 1")
        c = app.state.consumer
        return {"db": True, "mqtt": (c.connected if c else None)}
    return app


app = create_app()
