import asyncpg
from .config import Settings


class Pools:
    """Tres pools, tres roles de PostgreSQL: una inyección SQL en la API clínica no alcanza la tabla de identidad."""
    ingest: asyncpg.Pool; api: asyncpg.Pool; identity: asyncpg.Pool

    async def open(self, s: Settings):
        self.ingest = await asyncpg.create_pool(s.db_ingest_dsn, min_size=1, max_size=4, command_timeout=15)
        self.api = await asyncpg.create_pool(s.db_api_dsn, min_size=1, max_size=8, command_timeout=15)
        self.identity = await asyncpg.create_pool(s.db_identity_dsn, min_size=1, max_size=2, command_timeout=15)

    async def close(self):
        for p in (self.ingest, self.api, self.identity):
            await p.close()
