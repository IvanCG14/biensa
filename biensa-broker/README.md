# Biensa – Fase 2: protocolo MQTT y broker

## Tópicos (v1)

Identidad del dispositivo = segmento `{id}` del tópico (`BIENSA-0001`). El broker lo fuerza con la ACL (`%u`), así que **el backend toma el ID del tópico, nunca del payload**. Ningún payload lleva datos personales.

| Tópico | Dirección | QoS | Retain | Cuándo |
|---|---|---|---|---|
| `biensa/v1/{id}/tele` | disp → backend | 1 | no | 1 registro por ventana de 1 s, en vivo |
| `biensa/v1/{id}/alert` | disp → backend | 1 | no | flanco de subida de alerta + re-aviso cada 60 s |
| `biensa/v1/{id}/sync` | disp → backend | 1 | no | backlog de Store & Forward, lotes de ≤ 8 registros |
| `biensa/v1/{id}/status` | disp → backend | 1 | **sí** | `online` al conectar; `offline` como LWT |
| `biensa/v1/{id}/cmd` | backend → disp | 1 | no | reservado (configuración de umbrales, fase futura) |

QoS 1 (no 2): la entrega es "al menos una vez" y el backend deduplica por **`(id, b, s)`**, más barato en batería que QoS 2.

## Payloads (esquema formal: `schema/biensa-payload.schema.json`)

Todo en enteros (sin floats): menos bytes y sin formateo flotante en el ESP32.

```json
// tele / sync  (sync añade "bk" = registros que quedan en el dispositivo)
{"v":1,"bk":52,"r":[{"b":1,"s":120,"u":130,"t":1893456120,"h":721,"p":718,"rr":832,"cv":24,"e":6,"q":100,"f":1536}]}
// alert
{"v":1,"ev":1,"a":16,"b":1,"s":20,"t":1893456020,"h":1300,"q":100,"f":1040}
// status (retenido)  /  LWT
{"v":1,"st":"online","fw":"1.0.0","b":7,"bk":0,"rssi":-61}      {"v":1,"st":"offline"}
```

| Campo | Significado |
|---|---|
| `b`, `s` | boot_id y secuencia. **(id, b, s) es único** → clave de deduplicación |
| `u` / `t` | uptime en s / UTC epoch (DS3231). `t=0` = sin hora válida (bit `TIME_VALID` apagado) |
| `h` / `p` | FC por ECG / PPG, bpm × 10 (0 = sin dato) |
| `rr`, `cv` | último RR en ms; coeficiente de variación de RR × 1000 |
| `e` | pico RMS del EMG en la ventana (cuentas ADC) |
| `q` | calidad 0–100 |
| `f` | bitmask de flags |

**Flags (`f`)**: bit0 `ARTIFACT_EMG` (movimiento) · bit1 `LEAD_OFF` · bit2 `WARMUP` · bit3 `ADC_GAP` · bit4 `HR_HIGH` · bit5 `HR_LOW` · bit6 `IRREGULAR` · bit7 `PPG_MISMATCH` · bit9 `STORED_OFFLINE` · bit10 `TIME_VALID`.
Máscara de alertas de tamizaje = 16 + 32 + 64 = 112. Son **banderas de tamizaje preventivo, no diagnóstico**.

Tamaños medidos: `tele` ≈ 106 B · `sync` (8 registros) ≈ 765 B · `status` ≈ 57 B.

Las alertas generadas offline llegan por `sync` con su flag en `f`: el backend debe derivarlas de `f & 112` y marcarlas como **históricas** (sin notificación push).

## Puesta en marcha

```bash
cd biensa-broker
./scripts/gen-certs.sh broker.biensa.local 192.168.1.50      # CA + cert de servidor (SAN con el host/IP que usará el ESP32)
./scripts/gen-users.sh BIENSA-0001 BIENSA-0002               # crea passwd + secrets/credentials.txt
# Dev (8883 + 1883 sin TLS):
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d
# Producción (solo 8883):
docker compose up -d
python3 -m pip install paho-mqtt jsonschema
tools/run_scenarios.sh plain      # contra 1883   |   tools/run_scenarios.sh tls   # contra 8883
```

Firmware: `MQTT_USER` = `DEVICE_ID`, `MQTT_PASS` = la de `credentials.txt`, `MQTT_URI` = `mqtt://<IP-del-PC>:1883` (banco) o `mqtts://broker.biensa.local:8883` + `MQTT_CA_PEM` = contenido de `ca.crt`.

## Notas operativas (descubiertas en las pruebas)

1. **Mosquitto no admite comentarios al final de línea**: los toma como parte del valor. Los comentarios van en línea propia.
2. **`use_username_as_clientid`**: una segunda conexión con el mismo usuario desplaza a la primera. Cada identidad, una sola conexión. Si el backend se escala a varias instancias, necesitará un usuario por instancia (`backend-1`, `backend-2`) y su entrada en la ACL.
3. **MQTT 3.1.1 + ACL**: Mosquitto responde SUBACK correcto aunque la ACL niegue la suscripción; simplemente no entrega. Un SUBACK correcto no prueba autorización.
4. **LWT solo se dispara con cierre abrupto** (corte de Wi-Fi, caída). Detección tras 1,5 × keepalive = **45 s**. Un `DISCONNECT` limpio deja `online` retenido: si el modem-sleep desconecta entre ráfagas, el firmware debe publicar `offline` retenido antes de cerrar.
5. **TLS necesita hora válida en el ESP32** (el certificado tiene fechas). Con el DS3231 ya cargado no hay problema; sin RTC, el primer intento TLS puede fallar hasta que SNTP fije la hora (esp-mqtt reintenta solo).
6. `bk` en `sync` es informativo: un lote reenviado trae un `bk` viejo. No usarlo para decidir completitud; para eso están `(b, s)`.
7. `tls_version tlsv1.2` actúa como **mínimo** (rechaza 1.0/1.1, acepta 1.2 y 1.3).
8. La CA dura 10 años y es lo que va en el firmware; el certificado del servidor (397 días) se renueva sin tocar dispositivos.

## Pendiente / no verificado
- `docker compose` no se ejecutó (sin daemon de Docker en el entorno de pruebas). Los mismos archivos de configuración se probaron con Mosquitto 2.0.18 nativo.
- El firmware actualizado (`payload.h`, `connectivity.cpp`) no se compiló para ESP32; `payload.h` sí se probó en PC con sanitizers y contra el esquema.
- Autenticación solo por usuario/clave. mTLS (certificado por dispositivo) es la mejora natural a evaluar.
