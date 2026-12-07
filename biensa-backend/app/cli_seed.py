"""Datos de prueba para E2E/integración. SOLO entornos de prueba: exige BIENSA_ALLOW_SEED=1. Idempotente (reaplica contraseñas).
  docker compose exec -e BIENSA_ALLOW_SEED=1 -e E2E_PROMOTOR_PASSWORD=... -e E2E_PROMOTOR2_PASSWORD=... backend python -m app.cli_seed
Crea: comunidades E2E-01 y E2E-02; e2e.promotor (E2E-01, con permiso de supresión) y e2e.promotor2 (E2E-02, sin él)."""
import asyncio, os, sys
import asyncpg
from .passwords import validate_new_password
from .security import hash_password
from .text import norm

COMMUNITIES = [("E2E-01", "E2E Comunidad Uno"), ("E2E-02", "E2E Comunidad Dos")]
USERS = [("e2e.promotor", "E2E_PROMOTOR_PASSWORD", "E2E-01", True), ("e2e.promotor2", "E2E_PROMOTOR2_PASSWORD", "E2E-02", False)]


async def main():
    if os.environ.get("BIENSA_ALLOW_SEED") != "1":
        sys.exit("cli_seed solo para entornos de prueba: define BIENSA_ALLOW_SEED=1")
    dsn = os.environ.get("DB_ADMIN_DSN") or "postgresql://biensa_owner:%s@%s/biensa" % (os.environ["DB_OWNER_PASSWORD"], os.environ.get("DB_HOST", "db"))
    conn = await asyncpg.connect(dsn)
    for code, name in COMMUNITIES:
        await conn.execute("INSERT INTO clinical.community(code,name,parish,canton,province,name_norm,parish_norm) VALUES($1,$2,'E2E Parroquia','Quito','Pichincha',$3,$4) ON CONFLICT (code) DO NOTHING",
                           code, name, norm(name), norm("E2E Parroquia"))
    for username, env, community, can_erase in USERS:
        pw = os.environ.get(env, "")
        err = validate_new_password(pw, username, "promotor")
        if err:
            sys.exit(f"{env} inválida: {err}")
        await conn.execute(
            "INSERT INTO auth.app_user(username,password_hash,role,can_erase) VALUES($1,$2,'promotor',$3) "
            "ON CONFLICT (username) DO UPDATE SET password_hash=EXCLUDED.password_hash, can_erase=EXCLUDED.can_erase, is_active=true, failed_attempts=0, locked_until=NULL",
            username, hash_password(pw), can_erase)
        await conn.execute("INSERT INTO auth.promotor_community(user_id, community_code) SELECT id,$2 FROM auth.app_user WHERE username=$1 ON CONFLICT DO NOTHING", username, community)
    print("seed de pruebas listo:", ", ".join(u[0] for u in USERS))
    await conn.close()

asyncio.run(main())
