/**
 * Verifica el comparador DockMind en el tablero directo y en la ficha montada.
 *
 *   node tools/verificar-dockmind-demo.mjs
 *   SITE_BASE=http://127.0.0.1:8091 node tools/verificar-dockmind-demo.mjs
 *
 * No llama a proveedores reales: la consulta IA se intercepta en el navegador.
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const SALIDA = path.resolve('artifacts', 'dockmind');
mkdirSync(SALIDA, { recursive: true });

let BASE = process.env.SITE_BASE || '';
let servidor = null;
if (!BASE) {
  const RAIZ = path.resolve('dist');
  const MIME = {
    '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
    '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff2': 'font/woff2'
  };
  servidor = http.createServer((req, res) => {
    const ruta = new URL(req.url, 'http://localhost').pathname;
    const archivo = path.resolve(RAIZ, '.' + decodeURIComponent(ruta));
    if (!archivo.startsWith(RAIZ + path.sep) && archivo !== RAIZ) { res.writeHead(403).end(); return; }
    const destino = fs.existsSync(archivo) && fs.statSync(archivo).isDirectory() ? path.join(archivo, 'index.html') : archivo;
    fs.readFile(destino, (error, data) => {
      if (error) { res.writeHead(404).end(); return; }
      res.setHeader('Content-Type', MIME[path.extname(destino)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise((listo) => servidor.listen(0, '127.0.0.1', listo));
  BASE = `http://127.0.0.1:${servidor.address().port}`;
}

let ok = 0;
const fallos = [];
function comprobar(condicion, mensaje) {
  if (condicion) { ok += 1; return; }
  fallos.push(mensaje);
  console.log('FALLO: ' + mensaje);
}
const vp = (width) => ({ width, height: width === 390 ? 844 : 1000 });
const normal = (value) => String(value || '').replace(/\s+/g, ' ').trim();

async function abrir(width) {
  const navegador = await chromium.launch();
  const page = await navegador.newPage({ viewport: vp(width) });
  const errores = [];
  const api = [];
  page.on('pageerror', (error) => errores.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errores.push(message.text());
  });
  page.on('request', (request) => {
    if (/\/api\/v1\/dockmind\/(composicion|comparacion)/.test(request.url())) api.push(request.url());
  });
  await page.goto(`${BASE}/dashboards/dockmind/index.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__dockmindComparar);
  return { navegador, page, errores, api };
}

async function esperarFinal(page) {
  await page.waitForFunction(() => document.querySelector('#dm-progress')?.textContent.includes('Paso 7 de 7'), null, { timeout: 25000 });
  await page.waitForTimeout(1450);
}
async function paso2(page) {
  if (await page.locator('#dm-pause').isEnabled()) await page.click('#dm-pause');
  await page.click('#dm-reset');
  for (let i = 0; i < 3; i += 1) {
    await page.click('#dm-step');
    await page.waitForFunction(() => !document.querySelector('#dm-progress').textContent.includes('en tránsito'), null, { timeout: 7000 });
    await page.waitForTimeout(60);
  }
}
async function finalPaso(page) {
  for (let i = 0; i < 6; i += 1) {
    if ((await page.locator('#dm-progress').innerText()).includes('Paso 7 de 7')) break;
    await page.click('#dm-step');
    await page.waitForFunction(() => !document.querySelector('#dm-progress').textContent.includes('en tránsito'), null, { timeout: 7000 });
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(150);
}

function cuerpoApi() {
  return {
    modo: 'openai',
    modelo: 'modelo-mock',
    explicacion: 'Conservar efectivo mantiene el servicio y reduce el gasto.',
    evidencia: ['Servicio 86.65% en ambas alternativas.', 'Compra 13.33 M contra 13.63 M.'],
    riesgos: ['El colchón bajo depende del pronóstico.'],
    recomendacion: { alternativa_id: 'efectivo', justificacion: 'Igual servicio con menor gasto.' },
    abstencion: null,
    sin_consulta_proveedor: false,
    origen_metricas: 'simulacion_navegador',
    metricas_recalculadas: false,
    metricas_verificadas_servidor: false,
    advisory_only: true
  };
}

/* ------------------------------------------------------------ tablero directo */
for (const width of [1440, 676, 390]) {
  const entorno = await abrir(width);
  const { page } = entorno;
  comprobar(entorno.api.length === 0, `DockMind hizo una consulta IA al cargar a ${width} px`);
  comprobar(await page.locator('[data-view="compare"]').isVisible(), `falta la pestaña Comparar a ${width} px`);
  await page.click('[data-view="compare"]');
  await page.waitForTimeout(250);
  comprobar(await page.locator('#screen-compare').isVisible(), `la pestaña Comparar no abre a ${width} px`);
  const scrollInicial = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  comprobar(scrollInicial <= 1, `desborde horizontal inicial a ${width} px: ${scrollInicial}`);
  comprobar(await page.locator('#dm-ia').isDisabled(), `la IA no debería estar activa antes de comparar a ${width} px`);

  await page.click('#dm-comparar');
  await esperarFinal(page);
  const final = await page.evaluate(() => ({
    base: document.querySelector('#dm-base-service').textContent,
    alt: document.querySelector('#dm-alt-service').textContent,
    delta: document.querySelector('#dm-delta-spend').textContent,
    answer: document.querySelector('#dm-answer-title').textContent,
    outcome: document.querySelector('#dm-outcome').innerText,
    buttons: document.querySelectorAll('.dm-rec').length,
    baseState: document.querySelector('#dm-base').dataset.state,
    altState: document.querySelector('#dm-alt').dataset.state
  }));
  comprobar(final.base === '86.7%' && final.alt === '86.7%', `servicio base/alternativa inesperado a ${width} px`);
  comprobar(final.delta.includes('303,006'), `la diferencia de gasto no está visible a ${width} px`);
  comprobar(final.answer === 'Recomendación consultiva', `el desenlace no es una recomendación a ${width} px`);
  comprobar(final.outcome.includes('Conservar efectivo') && final.buttons === 2, `faltan las dos alternativas rastreables a ${width} px`);
  comprobar(final.baseState === 'done' && final.altState === 'done', `los dos cálculos no quedaron completados a ${width} px`);
  await page.click('.dm-rec[data-trace="alt"]');
  await page.waitForTimeout(180);
  const rastreo = await page.evaluate(() => ({
    trace: document.querySelector('#dm-flow-svg').dataset.trace,
    text: document.querySelector('#dm-trace').textContent,
    traced: document.querySelector('.dm-metric[data-alt="alt"]').classList.contains('is-traced')
  }));
  comprobar(rastreo.trace === 'alt' && rastreo.traced, `la recomendación no rastrea su métrica a ${width} px`);
  comprobar(rastreo.text.includes('13,327,140') && rastreo.text.includes('2,184'), `la métrica rastreada no es la alternativa a ${width} px`);

  await paso2(page);
  const retorno = await page.evaluate(() => ({
    progress: document.querySelector('#dm-progress').textContent,
    evidence: document.querySelector('#dm-evidence-base-text').textContent,
    label: document.querySelector('#dm-return-base-label').textContent
  }));
  comprobar(retorno.progress.includes('Paso 3 de 7'), `no se alcanzó el primer retorno a ${width} px`);
  comprobar(retorno.evidence.includes('86.7') && retorno.label.includes('86.7'), `el retorno de evidencia no muestra sus métricas a ${width} px`);
  await page.screenshot({ path: path.join(SALIDA, `dockmind-evidencia-${width}.png`), fullPage: true });
  await finalPaso(page);
  await page.screenshot({ path: path.join(SALIDA, `dockmind-final-${width}.png`), fullPage: true });

  const scrollFinal = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  comprobar(scrollFinal <= 1, `desborde horizontal final a ${width} px: ${scrollFinal}`);
  comprobar(entorno.errores.length === 0, `errores de consola a ${width} px: ${entorno.errores.join(' | ')}`);

  await page.click('#dm-bloqueado');
  await page.waitForFunction(() => document.querySelector('#dm-status').textContent.includes('bloqueado'), null, { timeout: 7000 });
  await page.waitForFunction(() => document.querySelector('#dm-progress').textContent.includes('Paso 7 de 7'), null, { timeout: 25000 });
  await page.waitForTimeout(1500);
  const bloqueado = await page.evaluate(() => ({
    answer: document.querySelector('#dm-answer-title').textContent,
    alt: document.querySelector('#dm-alt').dataset.state,
    outcome: document.querySelector('#dm-outcome').innerText,
    status: document.querySelector('#dm-status').textContent
  }));
  comprobar(bloqueado.answer === 'Abstención', `el caso bloqueado no termina en abstención a ${width} px`);
  comprobar(bloqueado.alt === 'blocked', `la alternativa bloqueada no se distingue a ${width} px`);
  comprobar(bloqueado.outcome.includes('No se publica') && bloqueado.status.includes('bloqueado'), `falta el motivo del bloqueo a ${width} px`);
  if (width === 676) await page.screenshot({ path: path.join(SALIDA, 'dockmind-bloqueado-676.png'), fullPage: true });

  await entorno.navegador.close();
}

/* ------------------------------------------------------ consulta IA interceptada */
{
  const entorno = await abrir(676);
  const { page } = entorno;
  let enviado = null;
  await page.route('**/api/v1/dockmind/comparacion', async (route) => {
    enviado = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(cuerpoApi()) });
  });
  await page.click('[data-view="compare"]');
  await page.waitForTimeout(220);
  await page.click('#dm-comparar');
  await esperarFinal(page);
  await page.click('#dm-ia');
  await page.waitForFunction(() => !document.querySelector('#dm-ia-panel').hidden, null, { timeout: 5000 });
  const ia = await page.evaluate(() => ({
    panel: document.querySelector('#dm-ia-result').innerText,
    answer: document.querySelector('#dm-answer-title').textContent,
    outcome: document.querySelector('#dm-outcome').innerText,
    trace: document.querySelector('#dm-flow-svg').dataset.trace
  }));
  comprobar(enviado && Array.isArray(enviado.alternativas) && enviado.alternativas.length === 2, 'la consulta IA no envió las dos alternativas');
  comprobar(enviado && enviado.alternativas.every((fila) => fila.metricas && fila.plan_compra), 'la consulta IA no envió métricas y planes calculados');
  comprobar(ia.panel.includes('EXPLICACIÓN IA') && ia.panel.includes('13.33 M'), 'la respuesta IA no se muestra');
  comprobar(ia.panel.includes('Explicación basada en la simulación del navegador'), 'falta la procedencia de la explicación IA');
  comprobar(!/verificad[oa] por el servidor|EXPLICACIÓN VALIDADA/i.test(ia.panel + ' ' + ia.outcome), 'la UI atribuye verificación al servidor');
  comprobar(ia.answer === 'Recomendación consultiva' && ia.trace === 'alt', 'la recomendación IA no se puede rastrear');
  await page.screenshot({ path: path.join(SALIDA, 'dockmind-ia-676.png'), fullPage: true });

  await page.unroute('**/api/v1/dockmind/comparacion');
  await page.route('**/api/v1/dockmind/comparacion', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"detail":"sin configurar"}' }));
  await page.click('#dm-ia');
  await page.waitForFunction(() => document.querySelector('#dm-ia-result').innerText.includes('SIN CONSULTA IA'), null, { timeout: 5000 });
  const caida = await page.evaluate(() => ({
    panel: document.querySelector('#dm-ia-result').innerText,
    answer: document.querySelector('#dm-answer-title').textContent
  }));
  comprobar(caida.panel.includes('no está configurada'), 'el fallo 503 no se explica');
  comprobar(caida.answer === 'Recomendación consultiva', 'el fallo de IA borra la comparación local');
  await entorno.navegador.close();
}

/* ------------------------------------------------------------ movimiento reducido */
{
  const navegador = await chromium.launch();
  const page = await navegador.newPage({ viewport: vp(676), reducedMotion: 'reduce' });
  await page.goto(`${BASE}/dashboards/dockmind/index.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.__dockmindComparar);
  await page.click('[data-view="compare"]');
  await page.waitForTimeout(200);
  await page.click('#dm-comparar');
  await esperarFinal(page);
  const reducido = await page.evaluate(() => ({
    dots: document.querySelectorAll('.dm-pulse-dot').length,
    answer: document.querySelector('#dm-answer-title').textContent
  }));
  comprobar(reducido.dots === 0 && reducido.answer === 'Recomendación consultiva', 'movimiento reducido no usa iluminación estática');
  await navegador.close();
}

/* -------------------------------------------------------------- ficha montada */
async function ficha(width) {
  const navegador = await chromium.launch();
  const page = await navegador.newPage({ viewport: vp(width) });
  const errores = [];
  const consultas = [];
  page.on('pageerror', (error) => errores.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errores.push(message.text());
  });
  page.on('request', (request) => {
    if (/\/api\/v1\/dockmind\/comparacion/.test(request.url())) consultas.push(request.url());
  });
  await page.goto(`${BASE}/#/area/agentes/dockmind`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1100);
  const frame = page.frames().find((candidate) => candidate.url().includes('dashboards/dockmind'));
  if (!frame) throw new Error(`ficha ${width}: sin iframe`);
  await frame.waitForSelector('[data-view="compare"]', { state: 'attached', timeout: 15000 });
  await frame.click('[data-view="compare"]');
  await page.waitForTimeout(250);
  await frame.click('#dm-comparar');
  await frame.waitForFunction(() => document.querySelector('#dm-progress')?.textContent.includes('Paso 7 de 7'), null, { timeout: 25000 });
  await page.waitForTimeout(1450);
  const marco = await frame.evaluate(() => ({
    inner: innerWidth,
    scroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    svg: document.querySelector('#dm-flow-svg').getBoundingClientRect().width,
    card: document.querySelector('#screen-compare').scrollWidth - document.querySelector('#screen-compare').clientWidth,
    answer: document.querySelector('#dm-answer-title').textContent
  }));
  const paginaScroll = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  comprobar(marco.scroll <= 1 && marco.card <= 1, `Ficha ${width}: desborde dentro del iframe`);
  comprobar(paginaScroll <= 1, `Ficha ${width}: desborde de página`);
  comprobar(marco.answer === 'Recomendación consultiva', `Ficha ${width}: falta el desenlace`);
  comprobar(consultas.length === 0, `Ficha ${width}: se consultó IA sin pulsar el botón`);
  if (width === 676) {
    if (await frame.locator('#dm-pause').isEnabled()) await frame.click('#dm-pause');
    await frame.click('#dm-reset');
    for (let i = 0; i < 3; i += 1) {
      await frame.click('#dm-step');
      await frame.waitForFunction(() => !document.querySelector('#dm-progress').textContent.includes('en tránsito'), null, { timeout: 7000 });
      await page.waitForTimeout(60);
    }
    await page.screenshot({ path: path.join(SALIDA, 'dockmind-ficha-evidencia-676.png'), fullPage: true });
    for (let i = 0; i < 6; i += 1) {
      if ((await frame.locator('#dm-progress').innerText()).includes('Paso 7 de 7')) break;
      await frame.click('#dm-step');
      await frame.waitForFunction(() => !document.querySelector('#dm-progress').textContent.includes('en tránsito'), null, { timeout: 7000 });
    }
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SALIDA, 'dockmind-ficha-final-676.png'), fullPage: true });
  }
  comprobar(errores.length === 0, `Ficha ${width}: errores de consola: ${errores.join(' | ')}`);
  await navegador.close();
}

for (const width of [1440, 676, 390]) await ficha(width);

if (servidor) await new Promise((listo) => servidor.close(listo));
console.log(`${ok} OK · ${fallos.length} fallos · capturas en ${path.relative(process.cwd(), SALIDA)}`);
if (fallos.length) process.exitCode = 1;
