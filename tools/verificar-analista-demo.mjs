/**
 * Verifica la demo local del Analista asistido y su integración en la ficha.
 *
 *   node tools/verificar-analista-demo.mjs
 *
 * Requiere el sitio servido en SITE_BASE (por omisión http://127.0.0.1:8088).
 * No llama a ningún proveedor: los cuatro casos usan demo.json y la fase de API
 * intercepta la respuesta en el navegador. Guarda capturas en artifacts/analista-demo/.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.SITE_BASE || 'http://127.0.0.1:8000';
const SALIDA = path.join(RAIZ, 'artifacts', 'analista-demo');

let playwright;
try {
  playwright = await import('@playwright/test');
} catch {
  const ruta = path.join(RAIZ, 'node_modules', '@playwright', 'test', 'index.mjs');
  await import(pathToFileURL(ruta).href);
  playwright = await import(pathToFileURL(ruta).href);
}
const { chromium } = playwright;
const demo = JSON.parse(readFileSync(path.join(RAIZ, 'dist', 'dashboards', 'analista-asistido', 'demo.json'), 'utf8'));

mkdirSync(SALIDA, { recursive: true });

const fallos = [];
let ok = 0;
function comprobar(condicion, mensaje) {
  if (condicion) { ok++; return; }
  fallos.push(mensaje);
  console.log('FALLO: ' + mensaje);
}
const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim();
const vp = (width) => ({ width, height: width === 390 ? 844 : 1000 });

async function abrirDemo(width, opciones = {}) {
  const contexto = await chromium.launch();
  const page = await contexto.newPage({ viewport: vp(width) });
  const errores = [];
  const api = [];
  page.on('pageerror', (error) => errores.push('JS: ' + error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
      errores.push('consola: ' + message.text());
    }
  });
  page.on('request', (request) => {
    if (/\/api\/v1\/analista\/query/.test(request.url())) api.push(request.url());
  });
  if (opciones.healthEnabled !== undefined) {
    await page.route('**/api/v1/analista/health', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true,
        consulta_publica: {
          habilitada: Boolean(opciones.healthEnabled),
          nota: 'Control de verificación'
        }
      })
    }));
  }
  await page.goto(`${BASE}/dashboards/analista-asistido/index.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__analistaDemo?.state?.data);
  return { navegador: contexto, page, errores, api };
}

async function cerrar(entorno) {
  await entorno.navegador.close();
}

async function capturar(page, nombre) {
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(SALIDA, nombre), fullPage: true });
}

async function sinDesborde(page, width) {
  const desborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  comprobar(desborde <= 1, `desborde horizontal a ${width} px: ${desborde} px`);
}

async function ejecutarEjemplo(page, ejemplo) {
  await page.click(`[data-example="${ejemplo}"]`);
  await page.waitForFunction((key) => document.body.dataset.corrida === key, ejemplo);
  await page.waitForTimeout(150);
}

for (const width of [1440, 390]) {
  const entorno = await abrirDemo(width);
  const { page } = entorno;
  comprobar(entorno.api.length === 0, `la demo hizo una petición a la API al cargar a ${width} px`);
  comprobar(await page.locator('#api-button').isDisabled(), `la consulta real debería estar desactivada a ${width} px`);

  await ejecutarEjemplo(page, 'banxico');
  comprobar(norm(await page.locator('#mode-badge').innerText()) === 'SIMULACIÓN LOCAL', 'Banxico: modo distinto de simulación local');
  comprobar((await page.locator('#documental-count').innerText()).trim() === '1', 'Banxico: falta la cita documental');
  comprobar((await page.locator('#numeric-count').innerText()).trim() === '0', 'Banxico: no debería haber cifras WDI');
  comprobar(!(await page.locator('#separation-note').isVisible()), 'Banxico: no debería mostrar la nota de dos fuentes');
  comprobar(await page.locator('#reproduction-label').isVisible(), 'Banxico: falta la etiqueta de reproducción');
  await sinDesborde(page, width);
  await capturar(page, `banxico-${width}.png`);

  await ejecutarEjemplo(page, 'indicador');
  comprobar(norm(await page.locator('#mode-badge').innerText()) === 'SIMULACIÓN LOCAL', 'WDI: modo distinto de simulación local');
  comprobar((await page.locator('#documental-count').innerText()).trim() === '0', 'WDI: no debería haber citas documentales');
  comprobar((await page.locator('#numeric-count').innerText()).trim() === '1', 'WDI: falta la cifra');
  comprobar((await page.locator('#numeric-rows').innerText()).includes('7.896276'), 'WDI: la cifra no se muestra con su valor');
  comprobar((await page.locator('#numeric-rows').innerText()).includes('2022'), 'WDI: falta el año de la cifra');
  await sinDesborde(page, width);
  await capturar(page, `indicador-${width}.png`);

  await ejecutarEjemplo(page, 'ambas');
  comprobar((await page.locator('#documental-count').innerText()).trim() === '1', 'Ambas: falta la cita documental');
  comprobar((await page.locator('#numeric-count').innerText()).trim() === '1', 'Ambas: falta la cifra WDI');
  comprobar(await page.locator('#separation-note').isVisible(), 'Ambas: falta la separación explícita de fuentes');
  comprobar((await page.locator('#documental-claims').innerText()).includes('BM-2026-11-05-TASA'), 'Ambas: falta el chunk documental');
  comprobar((await page.locator('#numeric-rows').innerText()).includes('FP.CPI.TOTL.ZG'), 'Ambas: falta el indicador WDI');
  await sinDesborde(page, width);
  await capturar(page, `ambas-${width}.png`);

  await ejecutarEjemplo(page, 'abstencion');
  comprobar(norm(await page.locator('#mode-badge').innerText()) === 'ABSTENCIÓN', 'Abstención: modo distinto');
  comprobar(await page.locator('#abstention-note').isVisible(), 'Abstención: falta el aviso');
  comprobar((await page.locator('#documental-count').innerText()).trim() === '0', 'Abstención: no debería haber citas');
  comprobar((await page.locator('#numeric-count').innerText()).trim() === '0', 'Abstención: no debería haber cifras');
  comprobar((await page.locator('#documental-claims').innerText()).includes('Sin citas'), 'Abstención: falta el estado vacío documental');
  comprobar((await page.locator('#numeric-empty').innerText()).includes('Sin cifras'), 'Abstención: falta el estado vacío WDI');
  comprobar(!(await page.locator('#numeric-wrap').isVisible()), 'Abstención: la tabla WDI no debería mostrarse');
  comprobar(!(await page.locator('#separation-note').isVisible()), 'Abstención: no debería mostrar la nota de dos fuentes');
  await sinDesborde(page, width);
  await capturar(page, `abstencion-${width}.png`);

  comprobar(entorno.errores.length === 0, `errores de consola a ${width} px: ${entorno.errores.join(' | ')}`);
  comprobar(entorno.api.length === 0, `la demo local llamó a la API a ${width} px`);
  await cerrar(entorno);
}

/* ---------------------------------------------------------------- API mode */
const apiEntorno = await abrirDemo(1440, { healthEnabled: true });
const { page } = apiEntorno;
comprobar(!(await page.locator('#api-button').isDisabled()), 'API: el botón real debería habilitarse cuando el servidor lo permite');
let modoApi = 'real';
await page.route('**/api/v1/analista/query', async (route) => {
  const respuesta = demo.casos.banxico;
  if (modoApi === 'cuota') {
    await route.fulfill({
      status: 429,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '12' },
      body: JSON.stringify({ detail: 'La cuota compartida está agotada.' })
    });
    return;
  }
  if (modoApi === 'error') {
    await route.fulfill({
      status: 502,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ detail: 'El proveedor no respondió.' })
    });
    return;
  }
  await route.fulfill({
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, max-age=0' },
    body: JSON.stringify({
      ...respuesta,
      modo_ejecucion: 'real',
      modelo: 'gpt-4.1-mini',
      pregunta: '¿Qué decidió Banxico sobre la tasa en noviembre de 2026?',
      trace_id: 'a'.repeat(32)
    })
  });
});
await page.fill('#question', '¿Qué decidió Banxico sobre la tasa en noviembre de 2026?');
await page.click('#api-button');
await page.waitForFunction(() => document.body.dataset.mode === 'real');
comprobar(norm(await page.locator('#mode-badge').innerText()) === 'RESPUESTA REAL', 'API: no distingue respuesta real');
comprobar((await page.locator('#documental-count').innerText()).trim() === '1', 'API: falta la cita de la respuesta real');
comprobar(!(await page.locator('#separation-note').isVisible()), 'API: una sola fuente no debería mostrar la nota de dos fuentes');
comprobar(apiEntorno.api.length === 1, `API: se esperaban 1 petición, hay ${apiEntorno.api.length}`);
await capturar(page, 'api-real-1440.png');

modoApi = 'cuota';
await page.click('#api-button');
await page.waitForFunction(() => document.body.dataset.mode === 'cuota');
comprobar(norm(await page.locator('#mode-badge').innerText()) === 'CUOTA AGOTADA', 'API: no distingue cuota agotada');
comprobar((await page.locator('#answer-text').innerText()).includes('cuota'), 'API: falta el mensaje de cuota');
await capturar(page, 'api-cuota-1440.png');

modoApi = 'error';
await page.click('#api-button');
await page.waitForFunction(() => document.body.dataset.mode === 'error');
comprobar(norm(await page.locator('#mode-badge').innerText()) === 'ERROR', 'API: no distingue error');
comprobar((await page.locator('#answer-text').innerText()).includes('proveedor'), 'API: falta el detalle del error');
await capturar(page, 'api-error-1440.png');
comprobar(apiEntorno.errores.length === 0, `errores de consola en API: ${apiEntorno.errores.join(' | ')}`);
await cerrar(apiEntorno);

/* ------------------------------------------------------- ficha en el sitio */
for (const width of [1440, 390]) {
  const navegador = await chromium.launch();
  const pagina = await navegador.newPage({ viewport: vp(width) });
  const errores = [];
  pagina.on('pageerror', (error) => errores.push(error.message));
  pagina.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
      errores.push(message.text());
    }
  });
  await pagina.goto(`${BASE}/#/area/agentes/analista-asistido`, { waitUntil: 'networkidle' });
  await pagina.waitForFunction(() => !!document.querySelector('#demo-host iframe'));
  const marco = pagina.locator('#demo-host iframe');
  await marco.waitFor();
  const contenido = pagina.frameLocator('#demo-host iframe');
  await contenido.locator('[data-example="ambas"]').click();
  await contenido.locator('#mode-badge').filter({ hasText: 'SIMULACIÓN LOCAL' }).waitFor();
  comprobar((await contenido.locator('#documental-count').innerText()).trim() === '1', `Ficha ${width}: falta la cita`);
  comprobar((await contenido.locator('#numeric-count').innerText()).trim() === '1', `Ficha ${width}: falta la cifra`);
  const desborde = await pagina.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  comprobar(desborde <= 1, `Ficha a ${width} px con desborde ${desborde} px`);
  await pagina.waitForTimeout(700);
  await pagina.screenshot({ path: path.join(SALIDA, `ficha-${width}.png`), fullPage: true });
  comprobar(errores.length === 0, `Ficha ${width}: errores de consola: ${errores.join(' | ')}`);
  await navegador.close();
}

console.log(`\n${ok} OK · ${fallos.length} fallos · capturas en ${path.relative(RAIZ, SALIDA)}`);
process.exitCode = fallos.length ? 1 : 0;
