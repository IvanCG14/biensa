# Biensa – Fase 4: arquitectura del frontend

## Piezas
Navegador ─HTTPS→ **Caddy** (un solo origen) ─┬─ `/api/v1/*` → backend:8000 (prefijo removido)
                                               ├─ `/ws`       → backend:8000 (WebSocket)
                                               └─ `/*`        → Next.js:3000 (UI + BFF de sesión `/api/session/*`)

## Sesión (BFF de sesión en Next, backend sin cambios)
- **Refresh token**: solo en cookie `biensa_rt` (httpOnly, Secure, SameSite=Strict, Path=/api/session). El JS del navegador nunca lo ve.
- **Access token**: solo en memoria (React). Renovación silenciosa 60 s antes de `exp` o ante 401 → `POST /api/session/refresh`.
- **Varias pestañas**: la rotación con detección de reutilización revocaría la sesión si dos pestañas renuevan a la vez.
  Se serializa con `navigator.locks` y el access token nuevo se comparte por `BroadcastChannel`. Defensa adicional: ventana de gracia en el backend (Fase 3.1).
- Tablets compartidas en brigadas: cierre por inactividad (10 min), sin `localStorage` clínico, `Cache-Control: no-store` en la API.

## Tiempo real
Cliente WS con reconexión exponencial; en cada conexión envía `{"type":"auth","token":<access vigente>}`; ante `4401` renueva y reconecta.
Tras reconectar rellena el hueco con `GET /subjects/{code}/measurements?from=<último ts>`. Buffer circular de 5 min en cliente.

## i18n
Idioma = `locale` del usuario (`/auth/me`), no la URL. Diccionarios tipados `src/i18n/{es,qu}.json`, respaldo a español, `npm run i18n:check`
(paridad de claves y {placeholders}) corre en el build de Docker. **El kichwa es un BORRADOR**: requiere validación por hablantes antes de uso clínico.

## Estructura
```
biensa-fase4/
├─ docker-compose.yml          include ../biensa-backend/docker-compose.yml + web + proxy
├─ proxy/Caddyfile
└─ biensa-frontend/
   ├─ Dockerfile, package.json, next.config.mjs, tsconfig.json, .env.example
   ├─ scripts/check-i18n.mjs
   └─ src/
      ├─ i18n/{es.json, qu.json, index.tsx}
      └─ app/
         ├─ layout.tsx, page.tsx
         ├─ api/session/{login,refresh,logout}/route.ts     (4.1)
         ├─ login/                                          (4.1)
         ├─ (promotor)/{monitor,subjects,alerts,devices}/   (4.2–4.4)
         └─ (paciente)/mi-panel/                            (4.5)
      lib/{api.ts, auth.tsx, ws.ts}                         (4.1, 4.3)
```

## Entrega 4.1 (sesión) – flujo implementado
1. `/login` → `POST /api/session/login` (BFF) → backend `/auth/login`. El BFF guarda el refresh en `biensa_rt` y devuelve solo el access token.
2. Recarga de página: el access token (memoria) se pierde; `AuthProvider` llama `POST /api/session/refresh` con la cookie y lo recupera.
3. Renovación 60 s antes de `exp` (jitter), bajo `navigator.locks`; el token nuevo se difunde por `BroadcastChannel`. Backend: gracia de 10 s.
4. `biensa_s` (httpOnly, solo el rol) permite redirecciones del middleware; no autoriza nada.
5. Idioma: `PATCH /auth/me` persiste `locale` y devuelve un access token nuevo.
6. Inactividad 10 min (marca de tiempo compartida entre pestañas) → logout. Si no hay red, el cierre queda pendiente y se completa al reconectar.

## Entrega 4.2 (participantes) – decisiones
- **Alcance del promotor** = comunidades asignadas (`auth.promotor_community`) ∪ excepciones por sujeto (`auth.promotor_subject`, relevos), vía `auth.accessible_subjects(uid)`. Crear un participante ya NO concede acceso explícito: si el promotor sale de la comunidad, pierde el acceso.
- **Catálogo `clinical.community`** (administrado por CLI): nombre y parroquia normalizados (sin tildes/mayúsculas) con UNIQUE para evitar duplicados.
- **Acceso del paciente**: `POST /subjects/{code}/user` genera contraseña temporal (12 símbolos, ~59 bits, vigencia 7 días); el JWT lleva `mcp=true` y TODO el API (y el WS) devuelve 403/4403 hasta `POST /auth/change-password`, que revoca todas las sesiones.
- **Flags en runtime** (`QU_DRAFT_BANNER`, `CONSENT_LEGAL_PENDING`, `CONSENT_VERSION`): el layout los lee por petición; cambiarlos exige reiniciar `web`, no reconstruir.
- **Inactividad**: cierre a 10 min con aviso a los 9.
