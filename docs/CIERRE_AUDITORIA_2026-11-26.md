# Cierre de auditoría del sitio · 2026-11-26

No se desplegó al VPS ni se modificó producción.

## Punto de partida

- `main` comprobado: `3d420a1`.
- `feat/catalogo-ids`: `9d46d93`; solo añade el exportador del catálogo.
- Remote correcto: `https://github.com/HugoAguilarReyna/portafolio-hugo-aguilar.git`.
- El trabajo se hizo en el worktree
  `D:\Portafolio\work\audit-cierre-sitio`, rama
  `audit/cierre-auditoria-2026-11-26`; no se tocó la copia local con cambios
  ajenos.

## Catálogo y demos

- 18 proyectos y 4 áreas; IDs coincidentes con el catálogo del API.
- Las **cinco fichas publicadas** que montan la demo dentro de la ficha
  (`comparativo-bancario`, `atlas-vial`, `marketing-clientes`,
  `pulso-comercial`, `atlas-comercial`) ahora declaran:
  `demo: {modo:'ficha', verificado:'2026-11-26', descripcion}`.
  No se inventó una URL independiente; `demoUrl` permanece `null`.
- Se revisaron los **tres proyectos publicados** en `14a8628`:
  `marketing-clientes`, `vidas-en-transito` y `orbita`. La revisión está en
  `docs/REVISION_FICHAS_2026-11-26.md`.
- Contrato automático: `node --test tools/demos-contrato.test.mjs` (4 pruebas).
- El inventario `docs/EVIDENCIA_PROYECTOS.json` y la matriz CSV se regeneraron
  con `node tools/generar-evidencia.mjs`; `--check` pasa.

## Interfaz de `/agent`

- `dist/dashboards/data-incident-commander/index.html` conserva una sola
  interfaz del agente: la pestaña **«Flujo del agente»**. No se añade el panel
  `agent-button` duplicado.
- `app.js` reproduce los eventos de
  `POST /api/v1/incident-commander/runs/{id}/agent` con el mismo origen `/api`,
  sin credenciales en el navegador.
- No hay llamada automática al cargar: el botón de la pestaña está deshabilitado
  hasta que existe un run. Muestra eventos, plan, evidencia, validación y el
  aviso de que la recomendación es consultiva.
- Maneja 429 con `Retry-After`, 422, 502, 503 y errores de red.
- Prueba de navegador aislada: `npm run verificar:agente-flujo` → **32
  comprobaciones OK**; el workflow `fichas-browser.yml` ya la ejecuta.

## Verificación de navegador

- `npm run verificar` abre las 18 fichas en escritorio y móvil, con entrada
  directa y navegación atrás/adelante, y las variantes de API vacía/error/reintento:
  **96/96 casos aprobados** (salida de consola de la corrida; el artifact
  versionado se regenera con el mismo comando).
- `node tools/generar-evidencia.mjs --check` pasa.
- La rama se publicó en `origin/audit/cierre-auditoria-2026-11-26`; no se creó
  un PR automático porque no hay `gh`/token de GitHub en el entorno.

## Límites

- No se desplegó al VPS.
- Las pruebas de navegador usan la API determinista vacía/error; no sustituyen
  una prueba de datos reales de producción.
- No se modificaron repositorios de `Dev-HugoAguilar` ni se crearon repos
  alternos.
