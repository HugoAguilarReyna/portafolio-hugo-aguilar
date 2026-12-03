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
  comprobar(await page.locator('#flow-play').isDisabled(), `sin corrida, reproducir debe estar desactivado a ${width} px`);
  comprobar(await page.locator('#flow-reset').isDisabled(), `sin corrida, reiniciar debe estar desactivado a ${width} px`);
  comprobar((await page.locator('#flow-canvas [data-route]').count()) >= 7, 'faltan conectores etiquetados');
  await sinDesborde(page, width);
  await capturar(page, `mixto-inicial-${width}.png`);

  await ejecutarEjemplo(page, 'banxico');
  comprobar(norm(await page.locator('#mode-badge').innerText()) === 'SIMULACIÓN LOCAL', 'Banxico: modo distinto de simulación local');
  comprobar((await page.locator('#documental-count').innerText()).trim() === '1', 'Banxico: falta la cita documental');
  comprobar((await page.locator('#numeric-count').innerText()).trim() === '0', 'Banxico: no debería haber cifras WDI');
  comprobar(!(await page.locator('#separation-note').isVisible()), 'Banxico: no debería mostrar la nota de dos fuentes');
  comprobar(await page.locator('#reproduction-label').isVisible(), 'Banxico: falta la etiqueta de reproducción');
  comprobar(await page.locator('#flow-sim-label').isVisible(), 'Banxico: falta la etiqueta de simulación local');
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
  comprobar((await page.locator('#flow-tool-title').innerText()).includes('Banxico'), 'Ambas: el flujo no muestra Banxico');
  comprobar((await page.locator('#flow-tool-title').innerText()).includes('WDI'), 'Ambas: el flujo no muestra WDI');
  comprobar((await page.locator('#flow-evidence-detail').innerText()).includes('fragmento'), 'Ambas: falta el retorno documental');
  comprobar((await page.locator('#flow-evidence-detail').innerText()).includes('2022'), 'Ambas: falta el retorno WDI');
  await sinDesborde(page, width);
  await capturar(page, `mixto-final-${width}.png`);

  const cajas = await page.evaluate(() => {
    const llm = document.querySelector('#flow-llm').getBoundingClientRect();
    const banxico = document.querySelector('#flow-tool-banxico').getBoundingClientRect();
    const wdi = document.querySelector('#flow-tool-wdi').getBoundingClientRect();
    return {
      llm: { top: llm.top, left: llm.left },
      banxico: { top: banxico.top, left: banxico.left },
      wdi: { top: wdi.top, left: wdi.left }
    };
  });
  comprobar(
    width === 390
      ? cajas.llm.top < cajas.banxico.top
      : cajas.llm.top <= cajas.banxico.top + 2 && cajas.banxico.left < cajas.llm.left && cajas.llm.left < cajas.wdi.left,
    `composición de ramas incorrecta a ${width} px`
  );
  comprobar(Math.abs(cajas.banxico.top - cajas.wdi.top) <= 2, `las ramas no están alineadas a ${width} px`);
  comprobar(cajas.banxico.left < cajas.wdi.left, `las ramas no conservan el orden Banxico/WDI a ${width} px`);

  await page.click('#flow-reset');
  await page.waitForFunction(() => document.querySelector('#flow-progress')?.textContent.includes('Sin iniciar'));
  await page.click('#flow-play');
  await page.waitForTimeout(220);
  await page.click('#flow-pause');
  const pausado = await page.locator('#flow-progress').innerText();
  await page.waitForTimeout(350);
  comprobar(norm(await page.locator('#flow-progress').innerText()) === norm(pausado), `pausar no detuvo la reproducción a ${width} px`);

  await page.click('#flow-reset');
  for (let i = 0; i < 6; i += 1) {
    if ((await page.locator('#flow-progress').innerText()).includes('Evidencia devuelta al modelo')) break;
    await page.click('#flow-step');
    await page.waitForTimeout(80);
  }
  comprobar((await page.locator('#flow-progress').innerText()).includes('Evidencia devuelta al modelo'), `no se alcanzó el primer retorno a ${width} px`);
  comprobar((await page.locator('#flow-evidence-detail').innerText()).includes('fragmento'), `el primer retorno no muestra evidencia a ${width} px`);
  comprobar((await page.locator('#flow-llm').getAttribute('data-state')) === 'active', `el LLM no recibe la evidencia a ${width} px`);
  const rutas = await page.evaluate(() => window.__analistaDemo.state.reproduction.steps.map((paso) => paso.route));
  comprobar(rutas.indexOf('return-banxico') < rutas.indexOf('request-wdi'), `la evidencia de Banxico no regresa antes de WDI a ${width} px`);
  comprobar((await page.locator('#flow-return-wdi-label').innerText()).trim() === 'No consultada', `WDI no debería estar consultada en el primer retorno a ${width} px`);
  comprobar(!(await page.locator('#flow-evidence-detail').innerText()).includes('2022'), `el primer retorno ya muestra evidencia WDI a ${width} px`);
  await capturar(page, `mixto-evidencia-${width}.png`);

  for (let i = 0; i < 10; i += 1) {
    if ((await page.locator('#flow-progress').innerText()).includes('Desenlace')) break;
    await page.click('#flow-step');
    await page.waitForTimeout(60);
  }
  comprobar((await page.locator('#flow-progress').innerText()).includes('Desenlace'), `no se alcanzó el desenlace a ${width} px`);
  comprobar((await page.locator('#flow-answer-text').innerText()).includes('Banxico'), `el desenlace no muestra la respuesta observada a ${width} px`);
  comprobar((await page.locator('#flow-evidence-detail').innerText()).includes('BM-2026-11-05-TASA'), `el desenlace no muestra la cita de Banxico a ${width} px`);
  await capturar(page, `mixto-desenlace-${width}.png`);

  await ejecutarEjemplo(page, 'abstencion');
  comprobar(norm(await page.locator('#mode-badge').innerText()) === 'ABSTENCIÓN', 'Abstención: modo distinto');
  comprobar(await page.locator('#abstention-note').isVisible(), 'Abstención: falta el aviso');
  comprobar((await page.locator('#documental-count').innerText()).trim() === '0', 'Abstención: no debería haber citas');
  comprobar((await page.locator('#numeric-count').innerText()).trim() === '0', 'Abstención: no debería haber cifras');
  comprobar((await page.locator('#documental-claims').innerText()).includes('Sin citas'), 'Abstención: falta el estado vacío documental');
  comprobar((await page.locator('#numeric-empty').innerText()).includes('Sin cifras'), 'Abstención: falta el estado vacío WDI');
  comprobar(!(await page.locator('#numeric-wrap').isVisible()), 'Abstención: la tabla WDI no debería mostrarse');
  comprobar(!(await page.locator('#separation-note').isVisible()), 'Abstención: no debería mostrar la nota de dos fuentes');
  comprobar((await page.locator('#flow-answer').getAttribute('data-state')) === 'abstain', 'Abstención: el desenlace no está en ámbar');
  comprobar((await page.locator('#flow-answer-title').innerText()).trim() === 'Abstención', 'Abstención: el desenlace no se titula Abstención');
  comprobar((await page.locator('#flow-answer-text').innerText()).includes('Francia'), 'Abstención: falta el motivo observado en el desenlace');
  comprobar((await page.locator('#flow-validation-text').innerText()).includes('No hay claims'), 'Abstención: falta la validación sin claims');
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
  const consultas = [];
  pagina.on('pageerror', (error) => errores.push(error.message));
  pagina.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) {
      errores.push(message.text());
    }
  });
  pagina.on('request', (request) => {
    if (/\/api\/v1\/analista\/query/.test(request.url())) consultas.push(request.url());
  });
  await pagina.goto(`${BASE}/#/area/agentes/analista-asistido`, { waitUntil: 'networkidle' });
  await pagina.waitForFunction(() => !!document.querySelector('#demo-host iframe'));
  const marco = pagina.locator('#demo-host iframe');
  await marco.waitFor();
  const contenido = pagina.frameLocator('#demo-host iframe');
  await contenido.locator('#flow-play').waitFor();
  comprobar(await contenido.locator('#flow-play').isDisabled(), `Ficha ${width}: controles activos sin corrida`);
  await pagina.waitForTimeout(500);
  await pagina.screenshot({ path: path.join(SALIDA, `ficha-inicial-${width}.png`), fullPage: true });

  const casos = [
    ['banxico', 1, 0],
    ['indicador', 0, 1],
    ['ambas', 1, 1],
    ['abstencion', 0, 0]
  ];
  for (const [caso, documental, numerico] of casos) {
    await contenido.locator(`[data-example="${caso}"]`).click();
    await contenido.locator('#mode-badge').waitFor();
    await pagina.waitForTimeout(180);
    comprobar((await contenido.locator('#documental-count').innerText()).trim() === String(documental), `Ficha ${width}/${caso}: citas ${documental}`);
    comprobar((await contenido.locator('#numeric-count').innerText()).trim() === String(numerico), `Ficha ${width}/${caso}: cifras ${numerico}`);
    if (caso === 'abstencion') {
      comprobar((await contenido.locator('#mode-badge').innerText()).includes('ABSTENCIÓN'), `Ficha ${width}: abstención no visible`);
      comprobar((await contenido.locator('#numeric-wrap').isHidden()), `Ficha ${width}: tabla WDI visible en abstención`);
    }
  }

  await contenido.locator('[data-example="ambas"]').click();
  await pagina.waitForTimeout(180);
  comprobar((await contenido.locator('#flow-tool-title').innerText()).includes('Banxico'), `Ficha ${width}: flujo sin Banxico`);
  comprobar((await contenido.locator('#flow-tool-title').innerText()).includes('WDI'), `Ficha ${width}: flujo sin WDI`);
  await contenido.locator('#flow-reset').click();
  for (let i = 0; i < 6; i += 1) {
    if ((await contenido.locator('#flow-progress').innerText()).includes('Evidencia devuelta al modelo')) break;
    await contenido.locator('#flow-step').click();
    await pagina.waitForTimeout(80);
  }
  comprobar((await contenido.locator('#flow-evidence-detail').innerText()).includes('fragmento'), `Ficha ${width}: primer retorno sin evidencia`);
  await pagina.waitForTimeout(500);
  await pagina.screenshot({ path: path.join(SALIDA, `ficha-evidencia-${width}.png`), fullPage: true });
  for (let i = 0; i < 10; i += 1) {
    if ((await contenido.locator('#flow-progress').innerText()).includes('Desenlace')) break;
    await contenido.locator('#flow-step').click();
    await pagina.waitForTimeout(60);
  }
  const desborde = await pagina.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  comprobar(desborde <= 1, `Ficha a ${width} px con desborde ${desborde} px`);
  await pagina.waitForTimeout(500);
  await pagina.screenshot({ path: path.join(SALIDA, `ficha-${width}.png`), fullPage: true });
  comprobar(consultas.length === 0, `Ficha ${width}: los ejemplos hicieron ${consultas.length} consultas reales`);
  comprobar(errores.length === 0, `Ficha ${width}: errores de consola: ${errores.join(' | ')}`);
  await navegador.close();
}

console.log(`\n${ok} OK · ${fallos.length} fallos · capturas en ${path.relative(RAIZ, SALIDA)}`);
process.exitCode = fallos.length ? 1 : 0;
