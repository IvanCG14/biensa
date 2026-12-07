# Biensa – Pendientes y riesgos conocidos para el piloto

Cierre de la Fase 4. Estado a la fecha de la entrega 4.6. **La clasificación (A/B/C) es una propuesta mía: confírmala con tu equipo clínico, legal y técnico.** Donde no verifiqué algo, lo digo.
Alcance de piloto declarado: 10–20 equipos simultáneos, 50–150 participantes.

## 0. Estado de las pruebas (4.6, primera pasada en tu entorno)
| Suite | Resultado | Nota |
|---|---|---|
| Privilegios de BD | 10/10 | `ingest`/`api`/`identity` aislados; auditoría append-only |
| Matriz por rol | 11/13 | aislamiento y redacción con datos reales: OK. Los 2 restantes: `GET /auth/me` (en la copia local se perdió el decorador `@router.get("/me")` al aplicar la edición de 4.4); se restituye en 4.6c |
| E2E + axe + teclado | 13/17 | los 4 restantes son errores de las pruebas, corregidos en 4.6c: `login()` seguido de `goto` abortaba el login (05, 06, 07) y «Conectado» coincidía con una `<option>` oculta (03). **Pendiente re-ejecutar** |
| Carga 15 equipos × 180 s + reinicio de BD y broker | 2700/2700 en BD, 0 rechazos, convergencia 1,3 s, p95 74,75 ms (localhost) | 30 no vistos en vivo = arranque del oyente (s=0 y s=1 de 15 equipos); **0 dentro de las ventanas de reinicio**. Corregido esperando la confirmación de las suscripciones |

Límites de lo anterior: simulador (no firmware real), red local (sin Wi-Fi rural), 15 equipos (el piloto llega a 20), 3 min (sin pruebas de larga duración).

## A. Antes del piloto (propuesta: bloqueantes)
| # | Pendiente | Por qué importa | Mitigación / acción |
|---|---|---|---|
| A1 | **Validación del firmware con sensores reales** (Parche 1.1) | Todo lo de la Fase 4 se probó con el simulador | Aplicar Parche 1.1; repetir E2E y carga con equipos físicos |
| A2 | **Revisión clínica** de textos al paciente (aviso neutro, mensaje de emergencia «911…») y de la decisión de mostrar la FC numérica al paciente | Texto de salud sin validar; un número sin contexto puede alarmar | Revisión por personal de salud; si se decide ocultar la cifra, es una línea (`app/redact.py` y `mi-panel`) |
| A3 | **Texto legal del consentimiento LOPDP** | Hoy es un marcador (`CONSENT_LEGAL_PENDING`) | Revisión jurídica en es y qu; subir `CONSENT_VERSION`; apagar el aviso |
| A4 | **Kichwa**: 9 claves en borrador y ~233 pendientes de 249 (57 prioritarias para el paciente en `i18n-review/paciente.csv`) | Hoy el paciente en kichwa ve casi todo en español + banner de borrador | Revisión por hablantes con `i18n-review-export/import`; luego `QU_DRAFT_BANNER=false` |
| A5 | **Respaldos y recuperación de claves** | `PII_KEY_B64` perdida = identidades irrecuperables. No hay respaldos de la BD configurados | Respaldar claves fuera del servidor; `pg_dump`/pgBackRest cifrado; **probar una restauración** |
| A6 | **Cifrado en reposo del volumen** de PostgreSQL | PostgreSQL no tiene TDE; el compose no cifra el disco | Disco/volumen cifrado del host o proveedor |
| A7 | **Endurecer el borde** antes de exponerlo a Internet | CSP aún con `script-src 'unsafe-inline'` (TODO de 4.0); sin límite de peticiones por IP | CSP con nonces; rate-limit en Caddy; `tls internal` fuera, dominio real |
| A8 | **Configuración del broker** | **Aplicada** (`max_queued_messages 50000`, `autosave_interval 60`). Pendiente: repetir la carga con **20 equipos** y una caída de backend/BD más larga (con 50 000 el margen teórico es ~40 min a 20 equipos × 1 Hz; confirmarlo) |
| A9 | **Rotar CA y credenciales** si el `biensa-fase2.zip` salió de tu máquina | Contenía `ca.key`, `credentials.txt`, `passwd` (hallazgo de la Fase 3) | Regenerar CA/certs y claves; `ca.key` fuera de línea |
| A10 | **Gobierno de datos (LOPDP)** — verificar con asesoría legal | Hoy solo existen consentimiento y supresión | Evaluación de impacto, registro de tratamientos, delegado de protección de datos, política de retención, procedimiento de brechas, derechos de acceso/rectificación/portabilidad (no implementados) |
| A11 | **Régimen sanitario** — verificar con la autoridad competente (en Ecuador, ARCSA) si el software/dispositivo requiere registro | Es tamizaje, pero la clasificación no la decido yo | Consulta regulatoria antes de operar con personas |

## B. Durante el piloto / pronto
| # | Pendiente | Detalle |
|---|---|---|
| B1 | **Batería** | El firmware envía `bat=-1` y no hay pin de VBAT. Requiere divisor resistivo + firmware (junto al Parche 1.1) |
| B2 | **Reconstrucción de hora por `uptime_s`** (delta f) | Sin hora válida (`t=0`) el registro usa la hora de recepción; en un volcado largo sin RTC la atribución a participante puede errar |
| B3 | **Consentimiento: revocación sin supresión** | `identity.consent.revoked_at` existe pero no hay pantalla/endpoint; hoy la única vía es la supresión total |
| B4 | **Huecos del monitor tras un reinicio de BD** | **No reproducido**: en la carga hubo 0 no vistos en vivo dentro de las ventanas de reinicio de PostgreSQL y del broker (los 30 no vistos eran del arranque del oyente). Se descarta por ahora el relleno periódico por REST; reabrir si el piloto lo muestra |
| B5 | **Operación**: sin monitoreo/alertas del sistema (solo `/healthz` y `/readyz`), un solo worker (`client_id` MQTT fijo), sin alta disponibilidad | Definir quién se entera si el backend o el broker caen |
| B6 | **Administración solo por CLI** | Comunidades, alta de promotores, permiso de supresión; no hay restablecimiento de contraseña de promotores |
| B7 | **Bloqueo de cuenta como vector de molestia** | 5 intentos/15 min por cuenta permite bloquear a otro usuario a propósito; sin límite por IP (ver A7) |
| B8 | **Sesión cerrada por inactividad sin red** | El cierre queda pendiente (la cookie `httpOnly` solo la borra el servidor): se completa al reconectar |
| B9 | **Cierre estricto a 10 min** frente al uso real del monitor | Decisión tomada (LOPDP/tabletas compartidas); vigilar si molesta a los promotores |
| B10 | **Auditoría**: el «motivo» de la supresión es texto libre (puede contener datos personales); no hay pantalla para revisar `audit.access_log` ni política de retención | |
| B11 | **Re-identificación**: comunidad + fechas siguen en los datos conservados tras una supresión (se borran sexo y edad) | Evaluar con el equipo de datos; ligado a C2 |
| B12 | **Carga**: repetir con 20 equipos y más duración; red real | La primera corrida fue en localhost |

## C. Posterior
| # | Pendiente | Detalle |
|---|---|---|
| C1 | **Forma de onda** (ECG/PPG) | El protocolo v1 solo lleva 1 valor/s por canal. Exige protocolo v2 (topic nuevo, empaquetado, ACL, ingesta, almacenamiento) y firmware; ~3 KB/s por equipo y la flash no soporta Store & Forward de ese volumen |
| C2 | **Reportes epidemiológicos con celda mínima** (k-anonimato, p. ej. no mostrar agregados con < 5 personas) | No hay pantalla de reportes en la Fase 4 |
| C3 | **Particionado** (delta g) | No necesario para 50–150 participantes. Aviso de diseño: con `PARTITION BY RANGE(ts)` el UNIQUE `(device_id,boot_id,seq)` deja de poder aplicarse; la deduplicación requeriría una tabla de claves aparte. Va junto a B2 |
| C4 | **Rotación de claves de PII** | Los blobs llevan versión de clave pero no hay herramienta de re-cifrado; rotar `PII_INDEX_KEY_B64` obliga a recalcular todos los índices ciegos |
| C5 | **Comandos remotos `/cmd`** | Solo existe la tabla de auditoría; v2 de firmware con firma de comandos |
| C6 | **PWA / trabajo sin conexión** | Decidido no hacerlo (solo banner «Sin conexión») |
| C7 | **JWT HS256 con un solo secreto**; imágenes sin fijar por digest; `backend → db` sin TLS (red interna de Docker) | Endurecimiento de producción |
| C8 | **Zona horaria** del historial por día: `America/Guayaquil`; Galápagos (UTC-6) se desplazaría 1 h | Ajustable con `local_tz` |
| C9 | **Sonido de alertas**: requiere un toque previo del usuario; la vibración no funciona en iOS | Limitación del navegador |
