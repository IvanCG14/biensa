"""Permisos administrativos (DSN del propietario):
  python -m app.cli_admin grant-erase  --username promotor.01     # designa "promotor coordinador" (puede ejecutar supresión LOPDP)
  python -m app.cli_admin revoke-erase --username promotor.01
  python -m app.cli_admin list-erasers"""
import argparse, asyncio, os
import asyncpg


async def main():
    ap = argparse.ArgumentParser(); sp = ap.add_subparsers(dest="cmd", required=True)
    for n in ("grant-erase", "revoke-erase"): sp.add_parser(n).add_argument("--username", required=True)
    sp.add_parser("list-erasers")
    a = ap.parse_args()
    dsn = os.environ.get("DB_ADMIN_DSN") or "postgresql://biensa_owner:%s@%s/biensa" % (os.environ["DB_OWNER_PASSWORD"], os.environ.get("DB_HOST", "db"))
    conn = await asyncpg.connect(dsn)
    if a.cmd == "list-erasers":
        for r in await conn.fetch("SELECT username FROM auth.app_user WHERE can_erase AND is_active ORDER BY 1"): print(r["username"])
    else:
        n = await conn.execute("UPDATE auth.app_user SET can_erase=$2 WHERE username=$1 AND role='promotor'", a.username.lower(), a.cmd == "grant-erase")
        print("hecho" if n.endswith("1") else "usuario promotor no encontrado")
    await conn.close()

asyncio.run(main())
