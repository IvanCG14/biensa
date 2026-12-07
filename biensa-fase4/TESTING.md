# Biensa – Entrega 4.6: pruebas integrales

Todo se ejecuta contra TU stack local levantado (`docker compose up -d` en `biensa-fase4`). Estructura (hermanas de las demás carpetas):

```
biensa-backend/app/cli_seed.py            datos de prueba (solo con BIENSA_ALLOW_SEED=1)
biensa-backend/integration/               aislamiento por rol + privilegios de PostgreSQL   (Python, solo stdlib)
biensa-broker/scripts/add-devices.sh      alta ADITIVA de dispositivos (no toca a backend)
biensa-fase4/e2e/                         Playwright: flujos, redacción, accesibilidad (axe), teclado, supresión
biensa-fase4/load/                        carga 15–20 equipos + reinicio de BD y broker
```

## 0. Datos de prueba (una vez)
```bash
export E2E_PROMOTOR_PASSWORD='...(≥12)...'  E2E_PROMOTOR2_PASSWORD='...(≥12, distinta)...'
docker compose exec -e BIENSA_ALLOW_SEED=1 -e E2E_PROMOTOR_PASSWORD -e E2E_PROMOTOR2_PASSWORD backend python -m app.cli_seed
```
Crea las comunidades `E2E-01`/`E2E-02`, `e2e.promotor` (coordinador: puede suprimir) y `e2e.promotor2` (no puede). **No lo ejecutes en producción.**

## Equipo dedicado a pruebas (IMPORTANTE)
Usa un equipo que NO uses a mano, p. ej. `BIENSA-9020` (provisionado con `add-devices.sh`). Si el equipo ya está asignado a un participante fuera del alcance de `e2e.promotor`
(p. ej. uno creado a mano), el selector «Elegir equipo» no aparece (la interfaz muestra «No hay equipos disponibles») y el paso 02 expira.
```bash
export E2E_DEVICE=BIENSA-9020      # lo usan los E2E (también como --user del simulador) y las pruebas de integración
```
Las pruebas liberan el equipo al empezar y al terminar. La carga usa 9001…90NN: evita elegir un equipo dentro de ese rango.

## 1. Seguridad automatizada (rápida, sin navegador)
```bash
cd biensa-backend
python -m unittest integration.test_db_privileges -v        # privilegios por rol de PostgreSQL
python -m unittest integration.test_rbac_matrix -v          # matriz por rol contra el API
```
Para que también se pruebe la redacción **con datos reales**, define `E2E_SIM_CMD` (con `{boot}` y `{device}`), p. ej.:
```bash
export E2E_SIM_CMD='python ../biensa-broker/tools/sim_device.py --port 8883 --tls --ca ../biensa-broker/mosquitto/certs/ca.crt --user {device} --cred-file ../biensa-broker/secrets/credentials.txt --boot {boot} --tachy-from 2 --tachy-to 10 live --count 14'
```
Sin esa variable esas pruebas se **omiten** (*skipped*). Si la defines y no se pueden preparar los datos, **fallan** con el motivo (no se omiten en silencio).
Si ves un `405`, el mensaje indica qué métodos acepta esa ruta. Para listar las rutas que sirve TU backend:
`docker compose exec backend python -c "from app.main import app; [print(sorted(r.methods), r.path) for r in app.routes if hasattr(r, 'methods')]"`

## 2. E2E + accesibilidad + teclado (Playwright)
```bash
cd biensa-fase4/e2e && npm install && npx playwright install chromium
export E2E_PROMOTOR_PASSWORD=...   # el mismo del seed
npm test                           # corre 01…07 en ORDEN (comparten el participante creado en 02)
npm run report                     # informe HTML; los informes axe quedan adjuntos a cada prueba
```
`07-erase` suprime al participante de las pruebas: ejecútala siempre al final. Los selectores usan los textos en español de la interfaz (si cambias un texto, ajusta la prueba).

## 3. Carga y resiliencia
```bash
# a) dispositivos de prueba BIENSA-9001..9020 (aditivo; recarga el broker)
biensa-broker/scripts/add-devices.sh --range 9001 9020
# b) ejecutar (desde biensa-fase4/load; requiere Python con paho-mqtt, Node ≥ 22 y docker en el PATH)
export LOAD_PROMOTOR_PASSWORD=...
python load_test.py --devices 15 --seconds 180 --restart-db-at 60 --restart-broker-at 110 --cleanup
python -m unittest test_analysis                    # lógica de análisis (no necesita stack)
```
Criterios de aprobación (código de salida 0): **0 registros perdidos en la BD**, 0 rechazos de ingesta, **p95 de latencia publicación→pantalla ≤ 3 s**, cobertura del oyente WebSocket ≥ 99 % (≥ 95 % si hay reinicios) y **0 registros no vistos en vivo FUERA de las ventanas de reinicio**. Resultado en `load/results/report.json`.
Los no vistos en vivo DENTRO de una ventana de reinicio (+ `--chaos-pad-s`, 10 s) se aceptan como degradación esperable del tiempo real (el dato está a salvo en la BD); el informe los separa y los agrupa por cubos de 5 s para ver DÓNDE se concentran (`unseen_live.by_5s_bucket_from_start` frente a `chaos_windows_from_start_s`).
Limpieza: `--cleanup` suprime a los participantes de prueba. Las mediciones anonimizadas quedan; para purgarlas (como propietario):
`DELETE FROM clinical.alert WHERE device_id LIKE 'BIENSA-9%'; DELETE FROM clinical.measurement WHERE device_id LIKE 'BIENSA-9%';`

### Límite que esta prueba pone a prueba
`max_queued_messages 1000` (broker): los equipos reciben PUBACK **del broker**, no del backend. Si el backend/BD está caído más de ~1000/N segundos (N equipos a 1 Hz; 50 s con 20), el broker descarta mensajes y se pierden. `load_test.py` lo advierte al inicio.

## Qué NO cubre
Firmware real (solo el simulador), kichwa (traducciones pendientes), reportes epidemiológicos (fuera de la Fase 4), carga de >20 equipos, ni particionado de tablas.
