"""Alta de usuarios (bootstrap). Usa DB_ADMIN_DSN (o, si falta, DB_OWNER_PASSWORD + DB_HOST); NUNCA el rol de la API.
  python -m app.cli create-user --username promotor.01 --role promotor
  python -m app.cli create-user --username v01 --role paciente --subject V01 --locale qu
  python -m app.cli create-community --code SJ-01 --name "San Juan" --parish Calderón --canton Quito --province Pichincha
  python -m app.cli grant-community --username promotor.01 --code SJ-01
  python -m app.cli list-communities"""
import argparse, asyncio, getpass, os
import asyncpg
from .passwords import MIN_LEN
from .security import hash_password
from .text import norm


async def main():
    ap = argparse.ArgumentParser(); sp = ap.add_subparsers(dest="cmd", required=True)
    c = sp.add_parser("create-user"); c.add_argument("--username", required=True); c.add_argument("--role", choices=["promotor", "paciente"], required=True)
    c.add_argument("--subject"); c.add_argument("--locale", choices=["es", "qu"], default="es")
    cc = sp.add_parser("create-community")
    for k in ("code", "name", "parish", "canton", "province"): cc.add_argument(f"--{k}", required=True)
    gc = sp.add_parser("grant-community"); gc.add_argument("--username", required=True); gc.add_argument("--code", required=True)
    sp.add_parser("list-communities")
    a = ap.parse_args()
    dsn = os.environ.get("DB_ADMIN_DSN") or "postgresql://biensa_owner:%s@%s/biensa" % (os.environ["DB_OWNER_PASSWORD"], os.environ.get("DB_HOST", "db"))
    conn = await asyncpg.connect(dsn)
    if a.cmd == "create-community":
        await conn.execute("INSERT INTO clinical.community(code, name, parish, canton, province, name_norm, parish_norm) VALUES($1,$2,$3,$4,$5,$6,$7)",
                           a.code.upper(), a.name.strip(), a.parish.strip(), a.canton.strip(), a.province.strip(), norm(a.name), norm(a.parish))
        print("comunidad creada"); await conn.close(); return
    if a.cmd == "grant-community":
        n = await conn.execute("INSERT INTO auth.promotor_community(user_id, community_code) SELECT id, $2 FROM auth.app_user WHERE username=$1 AND role='promotor' ON CONFLICT DO NOTHING",
                               a.username.lower(), a.code.upper())
        print("alcance concedido" if n.endswith("1") else "usuario promotor no encontrado o ya concedido"); await conn.close(); return
    if a.cmd == "list-communities":
        for r in await conn.fetch("SELECT code, name, parish, canton, province, active FROM clinical.community ORDER BY province, canton, parish, name"): print(dict(r))
        await conn.close(); return
    pw = getpass.getpass(f"Contraseña (mín. {MIN_LEN[a.role]}): ")
    if len(pw) < MIN_LEN[a.role] or pw != getpass.getpass("Repetir: "):
        raise SystemExit("contraseña débil o no coincide")
    await conn.execute("INSERT INTO auth.app_user(username, password_hash, role, subject_code, locale) VALUES($1,$2,$3,$4,$5)",
                       a.username.lower(), hash_password(pw), a.role, a.subject, a.locale)
    print("usuario creado"); await conn.close()

asyncio.run(main())
