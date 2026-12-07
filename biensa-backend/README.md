# Biensa – Fase 3: modelo de datos y backend consumidor

## Arranque
```bash
cp .env.example .env && nano .env                     # generar secretos (ver comentarios)
docker compose up -d --build                          # PostgreSQL 16 + backend (8000 solo en 127.0.0.1)
docker compose exec -e DB_ADMIN_DSN=postgresql://biensa_owner:$DB_OWNER_PASSWORD@db/biensa backend \
   python -m app.cli create-user --username promotor.01 --role promotor
# broker (Fase 2) debe estar arriba en 8883; en /etc/hosts del host: broker.biensa.local -> IP del broker
```
Pruebas sin infraestructura: `python3 -m unittest discover -s tests` (21 pruebas: protocolo, tiempo, flags, AES-GCM, cédula).

## Mapa
| Ruta | Responsabilidad |
|---|---|
| `db/initdb.d/001_schema.sql` | esquemas identity / clinical / device / auth / audit / ops |
| `db/initdb.d/002_roles.sh` | 3 roles de mínimo privilegio (ingest, api, identity) |
| `app/ingest/protocol.py` | contrato v1: tópicos, validación, flags, resolución de hora |
| `app/ingest/service.py` | persistencia idempotente, sujeto por asignación, alertas derivadas de /sync |
| `app/ingest/mqtt_consumer.py` | TLS 8883, sesión persistente, ACK manual tras commit |
| `app/api/*` | login/refresh/logout, sujetos, dispositivos, mediciones, alertas, WebSocket |
