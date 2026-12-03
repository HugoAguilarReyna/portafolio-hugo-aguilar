/**
 * Verifica la demo local del Analista asistido y su integración en la ficha.
 *
 *   node tools/verificar-analista-demo.mjs
 *
 * Requiere el sitio servido en SITE_BASE (por omisión http://127.0.0.1:8000).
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
  const navegador = await chromium.launch();
  const page = await navegador.newPage({
    viewport: vp(width),
    reducedMotion: opciones.reducedMotion || 'no-preference'
  });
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
  return { navegador, page, errores, api };
}

async function cerrar(entorno) {
  await entorno.navegador.close();
}

async function capturar(page, nombre) {
  await page.waitForTimeout(450);
  await page.screenshot({ path: path.join(SALIDA, nombre), fullPage: true });
}

async function sinDesborde(page, width) {
  const desborde = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  comprobar(desborde <= 1, `desborde horizontal a ${width} px: ${desborde} px`);
}

async function ejecutarEjemplo(page, ejemplo) {
  await page.click(`[data-example="${ejemplo}"]`);
  await page.waitForFunction((key) => document.body.dataset.corrida === key, ejemplo);
  await page.waitForTimeout(180);
}

async function caja(page, id) {
  return page.evaluate((selector) => {
    const rect = document.querySelector(selector).getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: rect.width, height: rect.height };
  }, id);
}

function puntos(d) {
  const numeros = String(d || '').match(/-?\d+(?:\.\d+)?/g) || [];
  const puntos = [];
  for (let i = 0; i + 1 < numeros.length; i += 2) puntos.push([Number(numeros[i]), Number(numeros[i + 1])]);
  return puntos;
}

function enBorde(punto, caja, tolerancia = 2.5) {
  const [x, y] = punto;
  const dentroX = x >= caja.left - tolerancia && x <= caja.right + tolerancia;
  const dentroY = y >= caja.top - tolerancia && y <= caja.bottom + tolerancia;
  return ((Math.abs(x - caja.left) <= tolerancia || Math.abs(x - caja.right) <= tolerancia) && dentroY)
    || ((Math.abs(y - caja.top) <= tolerancia || Math.abs(y - caja.bottom) <= tolerancia) && dentroX);
}

async function dConector(page, id) {
  return page.evaluate((wire) => document.querySelector(`.flow-wire-group[data-wire="${wire}"] .flow-wire`)?.getAttribute('d') || '', id);
}

async function esperarLlegada(page) {
  await page.waitForFunction(() => window.__analistaDemo?.state?.reproduction?.arrived === true, null, { timeout: 7000 });
}

async function avanzarHasta(page, indice) {
  for (let i = 0; i < indice; i += 1) {
    await page.click('#flow-step');
    await esperarLlegada(page);
    await page.waitForTimeout(80);
  }
}

async function irAlFinal(page) {
  for (let i = 0; i < 14; i += 1) {
    const estado = await page.evaluate(() => ({
      index: window.__analistaDemo.state.reproduction.index,
      last: window.__analistaDemo.state.reproduction.steps.length - 1,
      arrived: window.__analistaDemo.state.reproduction.arrived
    }));
    if (estado.index === estado.last && estado.arrived) break;
    await page.click('#flow-step');
    await esperarLlegada(page);
  }
}

async function geometriaRamas(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('#flow-canvas').getBoundingClientRect();
    const b = (id) => {
      const r = document.querySelector(id).getBoundingClientRect();
      return {
        left: r.left - canvas.left,
        right: r.right - canvas.left,
        top: r.top - canvas.top,
        bottom: r.bottom - canvas.top,
        width: r.width
      };
    };
    return {
      llm: b('#flow-llm'),
      banxico: b('#flow-tool-banxico'),
      wdi: b('#flow-tool-wdi'),
      validation: b('#flow-validation'),
      answer: b('#flow-answer'),
      evBanxico: b('#flow-evidence-banxico'),
      evWdi: b('#flow-evidence-wdi')
    };
  });
}

async function comprobarConectores(page, width) {
  const resultado = await page.evaluate(() => {
    const svg = document.getElementById('flow-svg');
    const caja = (id) => {
      const bb = document.getElementById(id).getBBox();
      return { left: bb.x, right: bb.x + bb.width, top: bb.y, bottom: bb.y + bb.height };
    };
    const puntos = (id) => {
      const path = document.querySelector(`[data-wire="${id}"]`);
      if (!path) return [];
      const total = path.getTotalLength();
      const a = path.getPointAtLength(0);
      const b = path.getPointAtLength(total);
      return [[a.x, a.y], [b.x, b.y]];
    };
    const borde = (p, b) => {
      const [x, y] = p;
      const enX = x >= b.left - 2.5 && x <= b.right + 2.5;
      const enY = y >= b.top - 2.5 && y <= b.bottom + 2.5;
      return ((Math.abs(x - b.left) <= 2.5 || Math.abs(x - b.right) <= 2.5) && enY)
        || ((Math.abs(y - b.top) <= 2.5 || Math.abs(y - b.bottom) <= 2.5) && enX);
    };
    const llm = caja('flow-llm');
    const ban = caja('flow-tool-banxico');
    const wdi = caja('flow-tool-wdi');
    const banReq = puntos('request-banxico');
    const banRet = puntos('return-banxico');
    const wdiReq = puntos('request-wdi');
    const wdiRet = puntos('return-wdi');
    return {
      paths: banReq.length > 1 && banRet.length > 1 && wdiReq.length > 1 && wdiRet.length > 1,
      ban: borde(banReq[0], llm) && borde(banReq[banReq.length - 1], ban),
      banBack: borde(banRet[0], ban) && borde(banRet[banRet.length - 1], llm),
      wdi: borde(wdiReq[0], llm) && borde(wdiReq[wdiReq.length - 1], wdi),
      wdiBack: borde(wdiRet[0], wdi) && borde(wdiRet[wdiRet.length - 1], llm),
      svg: Boolean(svg)
    };
  });
  comprobar(resultado.svg && resultado.paths, `faltan conectores en el SVG a ${width} px`);
  comprobar(resultado.ban, `la solicitud de Banxico no une LLM y herramienta a ${width} px`);
  comprobar(resultado.banBack, `el retorno de Banxico no une herramienta y LLM a ${width} px`);
  comprobar(resultado.wdi, `la solicitud WDI no une LLM y herramienta a ${width} px`);
  comprobar(resultado.wdiBack, `el retorno WDI no une herramienta y LLM a ${width} px`);
  comprobar((await page.locator('#flow-canvas .flow-arrow').count()) === 0, `quedan flechas flotantes a ${width} px`);
  comprobar((await page.locator('#flow-svg').count()) === 1, `el lienzo SVG no está presente a ${width} px`);
}

/* ------------------------------------------------------------ tablero directo */
for (const width of [1440, 676, 390]) {
  const entorno = await abrirDemo(width);
  const { page } = entorno;
  comprobar(entorno.api.length === 0, `la demo hizo una petición a la API al cargar a ${width} px`);
  comprobar(await page.locator('#api-button').isDisabled(), `la consulta real debería estar desactivada a ${width} px`);
  comprobar(await page.locator('#flow-play').isDisabled(), `sin corrida, reproducir debe estar desactivado a ${width} px`);
  comprobar(await page.locator('#flow-reset').isDisabled(), `sin corrida, reiniciar debe estar desactivado a ${width} px`);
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
  comprobar((await page.locator('#flow-tool-banxico-state').textContent()).includes('evidencia'), 'Ambas: Banxico no queda como evidencia');
  comprobar((await page.locator('#flow-tool-wdi-state').textContent()).includes('evidencia'), 'Ambas: WDI no queda como evidencia');
  const evidencia = `${await page.locator('#flow-evidence-banxico-text').textContent()} ${await page.locator('#flow-evidence-wdi-text').textContent()}`;
  comprobar(evidencia.includes('Tasa 6.25%') && evidencia.includes('Inflación 2022'), 'Ambas: el LLM no muestra ambas evidencias');
  comprobar((await page.locator('#flow-answer-title').textContent()).includes('Respuesta de la simulación'), 'Ambas: el desenlace no se identifica como simulación');
  comprobar((await page.locator('#flow-provenance .flow-prov-trace').count()) === 2, 'Ambas: faltan las dos procedencias en el desenlace');
  const rutas = await page.evaluate(() => window.__analistaDemo.state.reproduction.steps.map((paso) => paso.route));
  comprobar(rutas.indexOf('return-banxico') < rutas.indexOf('request-wdi'), `Ambas: Banxico no regresa antes de WDI a ${width} px`);
  await sinDesborde(page, width);
  await capturar(page, `mixto-final-${width}.png`);

  const cajas = await geometriaRamas(page);
  comprobar(cajas.llm.right <= cajas.banxico.left + 1 && cajas.llm.right <= cajas.wdi.left + 1, `${width}: el chip LLM no queda a la izquierda de las herramientas`);
  comprobar(cajas.banxico.left <= cajas.wdi.left + 1 && cajas.banxico.top < cajas.wdi.top, `${width}: Banxico y WDI no conservan el orden vertical a la derecha`);
  comprobar(Math.abs(cajas.evBanxico.top - cajas.evWdi.top) <= 2 && cajas.evBanxico.left < cajas.evWdi.left, `${width}: las dos evidencias no están en el mismo nivel`);
  comprobar(cajas.validation.top >= Math.max(cajas.evBanxico.bottom, cajas.evWdi.bottom), `${width}: la validación no converge debajo de las evidencias`);
  comprobar(cajas.answer.top >= cajas.validation.bottom, `${width}: el desenlace no queda debajo de la validación`);
  await comprobarConectores(page, width);

  await page.click('#flow-reset');
  await avanzarHasta(page, 3);
  await page.click('#flow-step');
  await page.waitForTimeout(320);
  await page.click('#flow-pause');
  const transito = await page.evaluate(() => ({
    texto: document.querySelector('#flow-progress').textContent,
    arrived: window.__analistaDemo.state.reproduction.arrived,
    inbound: document.querySelector('#flow-llm-state').textContent,
    evidencia: document.querySelector('#flow-evidence-banxico-text').textContent,
    wdi: document.querySelector('#flow-tool-wdi').dataset.state,
    answer: document.querySelector('#flow-answer-title').textContent
  }));
  comprobar(transito.texto.includes('en tránsito') && !transito.arrived, `la pausa no congela el pulso a ${width} px`);
  comprobar(transito.inbound.includes('Espera Banxico'), `el chip no indica el retorno en tránsito a ${width} px`);
  comprobar(!transito.evidencia.includes('Tasa 6.25%'), `la evidencia aparece antes de llegar a ${width} px`);
  comprobar(transito.wdi !== 'available', `WDI se habilita antes del retorno de Banxico a ${width} px`);
  comprobar(transito.answer === 'Pendiente', `el desenlace aparece antes de tiempo a ${width} px`);
  comprobar((await page.locator('.flow-pulse-dot').count()) === 1, `no hay pulso visible durante el retorno a ${width} px`);
  comprobar((await page.locator('.flow-pulse-dot').getAttribute('class')).includes('green'), `el retorno no usa pulso verde a ${width} px`);
  comprobar((await page.locator('#flow-wire-return-banxico').textContent()).includes('En tránsito'), `el retorno no rotula el tránsito a ${width} px`);
  const progresoPausa = await page.evaluate(() => window.__analistaDemo.state.reproduction.progress);
  await page.waitForTimeout(450);
  comprobar(Math.abs((await page.evaluate(() => window.__analistaDemo.state.reproduction.progress)) - progresoPausa) < 0.01, `la pausa no congela el pulso a ${width} px`);
  await capturar(page, `mixto-retorno-pausa-${width}.png`);

  await page.click('#flow-play');
  const llegadaMs = Date.now();
  await page.waitForFunction(() => document.querySelector('#flow-evidence-banxico-text').textContent.includes('Tasa 6.25%'), null, { timeout: 6000 });
  const llegada = await page.evaluate(() => ({
    inbound: document.querySelector('#flow-llm-state').textContent,
    wdi: document.querySelector('#flow-tool-wdi').dataset.state,
    answer: document.querySelector('#flow-answer-title').textContent,
    evidence: document.querySelector('#flow-evidence-banxico-text').textContent
  }));
  comprobar(llegada.inbound.includes('Recibe Banxico'), `la llegada no ilumina la entrada del LLM a ${width} px`);
  comprobar(llegada.wdi === 'available', `WDI no queda disponible tras Banxico a ${width} px`);
  comprobar(llegada.answer === 'Pendiente', `el desenlace no espera a WDI a ${width} px`);
  comprobar(!llegada.evidence.includes('Inflación 2022'), `la cifra WDI aparece antes de su retorno a ${width} px`);
  comprobar((await page.locator('#flow-wire-return-banxico').textContent()).includes('6.25'), `el dato recibido no aparece junto al retorno a ${width} px`);
  await capturar(page, `mixto-evidencia-${width}.png`);
  await page.waitForFunction(() => window.__analistaDemo.state.reproduction.index >= 4, null, { timeout: 5000 });
  const espera = Date.now() - llegadaMs;
  comprobar(espera >= 1700 && espera <= 3800, `la evidencia no se mantiene cerca de dos segundos a ${width} px: ${espera} ms`);

  await irAlFinal(page);
  const final = await page.evaluate(() => ({
    titulo: document.querySelector('#flow-answer-title').textContent,
    texto: document.querySelector('#flow-answer-text').textContent,
    prov: document.querySelector('#flow-provenance').innerText,
    evidencia: document.querySelector('#flow-evidence-banxico-text').textContent
  }));
  comprobar(final.titulo === 'Respuesta de la simulación', `el desenlace final no se identifica como simulación a ${width} px`);
  comprobar(final.texto.includes('Banxico'), `el desenlace no muestra la respuesta a ${width} px`);
  const provFinal = norm(final.prov).toLowerCase();
  comprobar(provFinal.includes('banxico') && provFinal.includes('wdi') && provFinal.includes('tasa 6.25%') && provFinal.includes('inflación 2022'), `faltan procedencias separadas a ${width} px`);
  comprobar(final.evidencia.includes('BM-2026-11-05-TASA') === false, `el identificador técnico sigue en el diagrama a ${width} px`);
  comprobar((await page.locator('#flow-wire-return-wdi').textContent()).includes('7.90'), `el dato WDI no aparece junto al retorno a ${width} px`);

  await page.click('#flow-provenance [data-trace-claim="banxico"]');
  await page.waitForTimeout(200);
  const rastreo = await page.evaluate(() => ({
    trace: document.querySelector('#flow-canvas').dataset.trace,
    ban: getComputedStyle(document.querySelector('[data-wire="request-banxico"]')).opacity,
    wdi: getComputedStyle(document.querySelector('[data-wire="request-wdi"]')).opacity,
    banTool: getComputedStyle(document.querySelector('#flow-tool-banxico')).opacity,
    wdiTool: getComputedStyle(document.querySelector('#flow-tool-wdi')).opacity,
    panelVisible: !document.querySelector('#flow-source-panel').hidden,
    detalle: document.querySelector('#flow-source-detail').innerText,
    banPressed: document.querySelector('#flow-provenance [data-trace-claim="banxico"]').getAttribute('aria-pressed'),
    wdiPressed: document.querySelector('#flow-provenance [data-trace-claim="wdi"]').getAttribute('aria-pressed'),
    banPanel: getComputedStyle(document.querySelector('#documental-panel')).opacity,
    wdiPanel: getComputedStyle(document.querySelector('#numeric-panel')).opacity
  }));
  comprobar(rastreo.trace === 'banxico' && rastreo.ban === '1' && Number(rastreo.wdi) < 0.5, `el rastreo de Banxico no aísla su ruta a ${width} px`);
  comprobar(Number(rastreo.wdiPanel) < 0.6 && rastreo.banPanel === '1', `el rastreo de Banxico no aísla su procedencia a ${width} px`);
  comprobar(rastreo.banTool === '1' && Number(rastreo.wdiTool) < 0.8, `el rastreo no destaca solo la herramienta de Banxico a ${width} px`);
  comprobar(rastreo.panelVisible && rastreo.detalle.includes('BM-2026-11-05-TASA') && rastreo.detalle.includes('5 de noviembre'), `falta la procedencia documental a ${width} px`);
  comprobar(rastreo.banPressed === 'true' && rastreo.wdiPressed === 'false', `los botones de procedencia no reflejan la selección a ${width} px`);
  await capturar(page, `mixto-rastreo-banxico-${width}.png`);

  await page.click('#flow-provenance [data-trace-claim="wdi"]');
  await page.waitForTimeout(200);
  const rastreoWdi = await page.evaluate(() => ({
    trace: document.querySelector('#flow-canvas').dataset.trace,
    ban: getComputedStyle(document.querySelector('[data-wire="return-banxico"]')).opacity,
    wdi: getComputedStyle(document.querySelector('[data-wire="return-wdi"]')).opacity,
    detalle: document.querySelector('#flow-source-detail').innerText,
    banPanel: getComputedStyle(document.querySelector('#documental-panel')).opacity,
    wdiPanel: getComputedStyle(document.querySelector('#numeric-panel')).opacity
  }));
  comprobar(rastreoWdi.trace === 'wdi' && rastreoWdi.wdi === '1' && Number(rastreoWdi.ban) < 0.5, `el rastreo WDI no aísla su ruta a ${width} px`);
  comprobar(Number(rastreoWdi.banPanel) < 0.6 && rastreoWdi.wdiPanel === '1', `el rastreo WDI no aísla su procedencia a ${width} px`);
  comprobar(rastreoWdi.detalle.includes('FP.CPI.TOTL.ZG') && rastreoWdi.detalle.includes('2022') && rastreoWdi.detalle.includes('7.896276') && rastreoWdi.detalle.includes('México'), `falta la procedencia WDI a ${width} px`);
  await page.click('#flow-source-close');
  comprobar(await page.locator('#flow-source-panel').isHidden(), `el panel de procedencia no se cierra a ${width} px`);

  const claimTrace = page.locator('#documental-claims .flow-claim-trace').first();
  await claimTrace.focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(220);
  comprobar((await page.locator('#flow-canvas').getAttribute('data-trace')) === 'banxico', `la afirmación no se puede rastrear con teclado a ${width} px`);
  comprobar(await page.locator('#flow-source-panel').isVisible(), `la afirmación no abre su procedencia a ${width} px`);
  await page.keyboard.press('Escape');
  comprobar(await page.locator('#flow-source-panel').isHidden(), `Escape no cierra la procedencia a ${width} px`);
  await page.click('#flow-reset');
  const reinicio = await page.evaluate(() => ({
    index: window.__analistaDemo.state.reproduction.index,
    arrived: window.__analistaDemo.state.reproduction.arrived,
    progress: document.querySelector('#flow-progress').textContent,
    evidence: document.querySelector('#flow-evidence-banxico-text').textContent
  }));
  comprobar(reinicio.index === -1 && reinicio.arrived && reinicio.progress.includes('Sin iniciar'), `el reinicio no vuelve al inicio a ${width} px`);
  comprobar(!reinicio.evidence.includes('Tasa 6.25%'), `el reinicio no limpia la evidencia a ${width} px`);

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
  comprobar((await page.locator('#flow-answer-title').textContent()).trim() === 'Abstención', 'Abstención: el desenlace no se titula Abstención');
  const motivoAbstencion = `${await page.locator('#flow-answer-text').textContent()} ${await page.locator('#flow-answer-text-2').textContent()}`;
  comprobar(motivoAbstencion.includes('Francia'), 'Abstención: falta el motivo observado en el desenlace');
  const evidenciaAbstencion = (await page.locator('#flow-evidence-banxico-text').textContent()).trim();
  comprobar(evidenciaAbstencion === '—' || evidenciaAbstencion.includes('Sin coincidencias'), 'Abstención: no debería mostrar una cita documental');
  comprobar((await page.locator('#flow-provenance').isHidden()), 'Abstención: no debería mostrar procedencias');
  await sinDesborde(page, width);
  await capturar(page, `abstencion-${width}.png`);

  comprobar(entorno.errores.length === 0, `errores de consola a ${width} px: ${entorno.errores.join(' | ')}`);
  comprobar(entorno.api.length === 0, `la demo local llamó a la API a ${width} px`);
  await cerrar(entorno);
}

/* ------------------------------------------------------- recálculo al cambiar ancho */
{
  const entorno = await abrirDemo(676);
  const { page } = entorno;
  await ejecutarEjemplo(page, 'ambas');
  await page.click('#flow-reset');
  const antes = await page.evaluate(() => document.querySelector('#flow-svg').getBoundingClientRect().width);
  await page.setViewportSize({ width: 1200, height: 1000 });
  await page.waitForTimeout(500);
  const despues = await page.evaluate(() => document.querySelector('#flow-svg').getBoundingClientRect().width);
  comprobar(antes !== despues && despues > 0, 'el SVG no se adapta al cambiar el ancho');
  const cajas = await geometriaRamas(page);
  comprobar(cajas.llm.right <= cajas.banxico.left + 1 && cajas.banxico.top < cajas.wdi.top, '1200: la composición del SVG cambió al redimensionar');
  await comprobarConectores(page, 1200);
  await cerrar(entorno);
}

/* ------------------------------------------------------------ API real simulada */
{
  const entorno = await abrirDemo(676, { healthEnabled: true });
  const { page } = entorno;
  comprobar(!(await page.locator('#api-button').isDisabled()), 'API: el botón real debería habilitarse cuando el servidor lo permite');
  let modoApi = 'real';
  await page.route('**/api/v1/analista/query', async (route) => {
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
        ...demo.casos.banxico,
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
  comprobar((await page.locator('#flow-answer-title').textContent()) === 'Respuesta publicada', 'API: el desenlace real no se identifica como respuesta publicada');
  comprobar(await page.locator('#flow-sim-label').isHidden(), 'API: no debería mostrar simulación local');
  comprobar(await page.locator('#reproduction-label').isVisible(), 'API: falta la etiqueta de reproducción');
  comprobar((await page.locator('#documental-count').innerText()).trim() === '1', 'API: falta la cita de la respuesta real');
  comprobar(entorno.api.length === 1, `API: se esperaba 1 petición, hay ${entorno.api.length}`);
  await capturar(page, 'api-real-676.png');

  modoApi = 'cuota';
  await page.click('#api-button');
  await page.waitForFunction(() => document.body.dataset.mode === 'cuota');
  comprobar(norm(await page.locator('#mode-badge').innerText()) === 'CUOTA AGOTADA', 'API: no distingue cuota agotada');
  comprobar((await page.locator('#answer-text').innerText()).includes('cuota'), 'API: falta el mensaje de cuota');
  await capturar(page, 'api-cuota-676.png');

  modoApi = 'error';
  await page.click('#api-button');
  await page.waitForFunction(() => document.body.dataset.mode === 'error');
  comprobar(norm(await page.locator('#mode-badge').innerText()) === 'ERROR', 'API: no distingue error');
  comprobar((await page.locator('#answer-text').innerText()).includes('proveedor'), 'API: falta el detalle del error');
  await capturar(page, 'api-error-676.png');
  comprobar(entorno.errores.length === 0, `errores de consola en API: ${entorno.errores.join(' | ')}`);
  await cerrar(entorno);
}

/* ------------------------------------------------------------ movimiento reducido */
{
  const entorno = await abrirDemo(676, { reducedMotion: 'reduce' });
  const { page } = entorno;
  await ejecutarEjemplo(page, 'ambas');
  await page.click('#flow-reset');
  await page.click('#flow-step');
  await page.waitForTimeout(350);
  const reducido = await page.evaluate(() => ({
    arrived: window.__analistaDemo.state.reproduction.arrived,
    dots: document.querySelectorAll('.flow-pulse-dot').length,
    input: document.querySelector('#flow-input').dataset.state,
    llm: document.querySelector('#flow-llm').dataset.state,
    prog: document.querySelector('#flow-progress').textContent
  }));
  comprobar(reducido.arrived && reducido.dots === 0, 'movimiento reducido: todavía hay pulso animado');
  comprobar(reducido.input === 'active' && reducido.llm === 'active', 'movimiento reducido: no hay iluminación estática del paso');
  comprobar(reducido.prog.includes('Paso 1'), 'movimiento reducido: el paso no está sincronizado');
  await cerrar(entorno);
}

/* -------------------------------------------------------------- ficha montada */
async function abrirFicha(width) {
  const navegador = await chromium.launch();
  const pagina = await navegador.newPage({ viewport: vp(width) });
  const errores = [];
  const consultas = [];
  pagina.on('pageerror', (error) => errores.push(error.message));
  pagina.on('console', (message) => {
    if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errores.push(message.text());
  });
  pagina.on('request', (request) => {
    if (/\/api\/v1\/analista\/query/.test(request.url())) consultas.push(request.url());
  });
  await pagina.goto(`${BASE}/#/area/agentes/analista-asistido`, { waitUntil: 'networkidle' });
  await pagina.waitForTimeout(900);
  const frame = pagina.frames().find((candidate) => candidate.url().includes('dashboards/analista-asistido'));
  if (!frame) throw new Error(`ficha ${width}: no se encontró el iframe`);
  await frame.waitForSelector('#flow-canvas', { state: 'attached', timeout: 15000 });
  await frame.waitForTimeout(250);
  return { navegador, pagina, frame, errores, consultas };
}

async function comprobarFicha(width) {
  const entorno = await abrirFicha(width);
  const { pagina, frame } = entorno;
  const iframeWidth = await pagina.evaluate(() => document.querySelector('#demo-host iframe')?.getBoundingClientRect().width || 0);
  comprobar(iframeWidth > 0, `Ficha ${width}: el iframe no tiene ancho`);
  const desbordeIframe = await frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  comprobar(desbordeIframe <= 1, `Ficha ${width}: desborde horizontal dentro del iframe: ${desbordeIframe} px`);
  const desbordePagina = await pagina.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  comprobar(desbordePagina <= 1, `Ficha ${width}: desborde horizontal en la página: ${desbordePagina} px`);

  const recorte = await frame.evaluate(() => {
    const canvas = document.querySelector('#flow-canvas').getBoundingClientRect();
    const nodos = [...document.querySelectorAll('#flow-input, #flow-llm, #flow-tool-banxico, #flow-tool-wdi, #flow-evidence-banxico, #flow-evidence-wdi, #flow-validation, #flow-answer, #flow-canvas .wire-caption:not([hidden])')];
    const fuera = nodos.filter((nodo) => {
      const r = nodo.getBoundingClientRect();
      return r.left < canvas.left - 1 || r.right > canvas.right + 1 || r.top < canvas.top - 1 || r.bottom > canvas.bottom + 1;
    });
    return fuera.map((nodo) => nodo.id || nodo.className);
  });
  comprobar(recorte.length === 0, `Ficha ${width}: nodos o etiquetas recortados: ${recorte.join(', ')}`);

  const casos = [['banxico', 1, 0], ['indicador', 0, 1], ['ambas', 1, 1], ['abstencion', 0, 0]];
  for (const [caso, documental, numerico] of casos) {
    await frame.click(`[data-example="${caso}"]`);
    await frame.waitForTimeout(220);
    comprobar((await frame.locator('#documental-count').innerText()).trim() === String(documental), `Ficha ${width}/${caso}: citas ${documental}`);
    comprobar((await frame.locator('#numeric-count').innerText()).trim() === String(numerico), `Ficha ${width}/${caso}: cifras ${numerico}`);
  }

  await frame.click('[data-example="ambas"]');
  await frame.waitForTimeout(250);
  const cajas = await frame.evaluate(() => {
    const b = (id) => {
      const r = document.querySelector(id).getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width };
    };
    return {
      llm: b('#flow-llm'),
      banxico: b('#flow-tool-banxico'),
      wdi: b('#flow-tool-wdi'),
      evBanxico: b('#flow-evidence-banxico'),
      evWdi: b('#flow-evidence-wdi'),
      validation: b('#flow-validation'),
      answer: b('#flow-answer')
    };
  });
  comprobar(cajas.llm.right <= cajas.banxico.left + 1, `Ficha ${width}: el chip LLM no queda a la izquierda de las herramientas`);
  comprobar(cajas.banxico.left <= cajas.wdi.left + 1 && cajas.banxico.top < cajas.wdi.top, `Ficha ${width}: las herramientas perdieron su orden`);
  comprobar(Math.abs(cajas.evBanxico.top - cajas.evWdi.top) <= 2 && cajas.evBanxico.left < cajas.evWdi.left, `Ficha ${width}: las evidencias no están en el mismo nivel`);
  comprobar(cajas.validation.top >= Math.max(cajas.evBanxico.bottom, cajas.evWdi.bottom) && cajas.answer.top >= cajas.validation.bottom, `Ficha ${width}: validación o desenlace no convergen debajo`);
  const conectoresFicha = await frame.evaluate(() => {
    const caja = (id) => {
      const bb = document.getElementById(id).getBBox();
      return { left: bb.x, right: bb.x + bb.width, top: bb.y, bottom: bb.y + bb.height };
    };
    const puntos = (id) => {
      const path = document.querySelector(`[data-wire="${id}"]`);
      if (!path) return [];
      const total = path.getTotalLength();
      const a = path.getPointAtLength(0);
      const b = path.getPointAtLength(total);
      return [[a.x, a.y], [b.x, b.y]];
    };
    const borde = (p, b) => {
      const [x, y] = p;
      const enX = x >= b.left - 2.5 && x <= b.right + 2.5;
      const enY = y >= b.top - 2.5 && y <= b.bottom + 2.5;
      return ((Math.abs(x - b.left) <= 2.5 || Math.abs(x - b.right) <= 2.5) && enY)
        || ((Math.abs(y - b.top) <= 2.5 || Math.abs(y - b.bottom) <= 2.5) && enX);
    };
    const llm = caja('flow-llm');
    const ban = caja('flow-tool-banxico');
    const wdi = caja('flow-tool-wdi');
    const banReq = puntos('request-banxico');
    const banRet = puntos('return-banxico');
    const wdiReq = puntos('request-wdi');
    const wdiRet = puntos('return-wdi');
    return banReq.length > 1 && banRet.length > 1 && wdiReq.length > 1 && wdiRet.length > 1
      && borde(banReq[0], llm) && borde(banReq[banReq.length - 1], ban)
      && borde(banRet[0], ban) && borde(banRet[banRet.length - 1], llm)
      && borde(wdiReq[0], llm) && borde(wdiReq[wdiReq.length - 1], wdi)
      && borde(wdiRet[0], wdi) && borde(wdiRet[wdiRet.length - 1], llm);
  });
  comprobar(conectoresFicha, `Ficha ${width}: los conectores no unen los bordes de LLM y herramientas`);
  await frame.click('#flow-reset');
  for (let i = 0; i < 3; i += 1) {
    await frame.click('#flow-step');
    await frame.waitForFunction(() => window.__analistaDemo?.state?.reproduction?.arrived === true, null, { timeout: 7000 });
  }
  await frame.click('#flow-step');
  await frame.waitForTimeout(330);
  await frame.click('#flow-pause');
  const pausa = await frame.evaluate(() => ({
    texto: document.querySelector('#flow-progress').textContent,
    evidencia: document.querySelector('#flow-evidence-banxico-text').textContent
  }));
  comprobar(pausa.texto.includes('en tránsito') && !pausa.evidencia.includes('Tasa 6.25%'), `Ficha ${width}: la pausa no detiene el primer retorno`);
  if (width === 676) await pagina.screenshot({ path: path.join(SALIDA, 'ficha-676-retorno.png'), fullPage: true });
  await frame.click('#flow-play');
  await frame.waitForFunction(() => document.querySelector('#flow-evidence-banxico-text').textContent.includes('Tasa 6.25%'), null, { timeout: 7000 });
  comprobar((await frame.locator('#flow-llm-state').textContent()).includes('Recibe Banxico'), `Ficha ${width}: la entrada no se ilumina`);
  for (let i = 0; i < 14; i += 1) {
    const estado = await frame.evaluate(() => ({
      index: window.__analistaDemo.state.reproduction.index,
      last: window.__analistaDemo.state.reproduction.steps.length - 1,
      arrived: window.__analistaDemo.state.reproduction.arrived
    }));
    if (estado.index === estado.last && estado.arrived) break;
    await frame.click('#flow-step');
    await frame.waitForFunction(() => window.__analistaDemo?.state?.reproduction?.arrived === true, null, { timeout: 7000 });
  }
  const final = await frame.evaluate(() => ({
    titulo: document.querySelector('#flow-answer-title').textContent,
    prov: document.querySelector('#flow-provenance').innerText
  }));
  const provFicha = norm(final.prov).toLowerCase();
  comprobar(final.titulo === 'Respuesta de la simulación' && provFicha.includes('banxico') && provFicha.includes('wdi'), `Ficha ${width}: desenlace incompleto`);
  await pagina.screenshot({ path: path.join(SALIDA, `ficha-${width}.png`), fullPage: true });
  if (width === 676) {
    await pagina.screenshot({ path: path.join(SALIDA, 'ficha-676-desenlace.png'), fullPage: true });
    await capturar(pagina, 'ficha-676-completa.png');
    await frame.click('#flow-provenance [data-trace-claim="banxico"]');
    await frame.waitForTimeout(300);
    comprobar(await frame.locator('#flow-source-panel').isVisible(), 'Ficha 676: el rastreo no muestra la procedencia');
    await pagina.screenshot({ path: path.join(SALIDA, 'ficha-676-rastreo.png'), fullPage: true });
    const antes = await frame.evaluate(() => document.querySelector('#flow-svg').getBoundingClientRect().width);
    await pagina.setViewportSize({ width: 900, height: 1000 });
    await pagina.waitForTimeout(700);
    const despues = await frame.evaluate(() => document.querySelector('#flow-svg').getBoundingClientRect().width);
    comprobar(antes !== despues && despues > 0, 'Ficha 676: el SVG no se adapta al redimensionar el iframe');
    const desbordeResize = await frame.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    comprobar(desbordeResize <= 1, `Ficha tras redimensionar: desborde ${desbordeResize} px`);
  }
  comprobar(entorno.consultas.length === 0, `Ficha ${width}: hubo consultas reales`);
  comprobar(entorno.errores.length === 0, `Ficha ${width}: errores de consola: ${entorno.errores.join(' | ')}`);
  await entorno.navegador.close();
}

for (const width of [1440, 676, 390]) {
  await comprobarFicha(width);
}

console.log(`${ok} OK · ${fallos.length} fallos · capturas en ${path.relative(RAIZ, SALIDA)}`);
if (fallos.length) process.exitCode = 1;
