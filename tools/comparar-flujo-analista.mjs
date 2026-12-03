/**
 * Compara la referencia aprobada con la ficha integrada en el mismo paso.
 *
 *   SITE_BASE=http://127.0.0.1:8089 node tools/comparar-flujo-analista.mjs
 *
 * Genera capturas individuales y pares lado a lado en artifacts/analista-demo/comparacion.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const RAIZ = path.resolve('.');
const BASE = process.env.SITE_BASE || 'http://127.0.0.1:8089';
const SALIDA = path.join(RAIZ, 'artifacts', 'analista-demo', 'comparacion');
const REFERENCIA = path.join(RAIZ, 'artifacts', 'analista-demo', 'referencia', 'analista-flujo-infografia-v3.html');
mkdirSync(SALIDA, { recursive: true });

const navegador = await chromium.launch();

async function capturaReferencia(width) {
  const page = await navegador.newPage({ viewport: { width, height: 1000 } });
  await page.goto(pathToFileURL(REFERENCIA).href, { waitUntil: 'load' });
  await page.waitForTimeout(250);
  await page.selectOption('#scenario', 'mixed');
  await page.waitForTimeout(180);
  for (let i = 0; i < 2; i += 1) {
    await page.click('#next');
    await page.waitForTimeout(2600);
  }
  await page.locator('svg').screenshot({ path: path.join(SALIDA, `referencia-${width}-retorno.png`) });
  for (let i = 0; i < 4; i += 1) {
    if (await page.locator('#next').isDisabled()) break;
    await page.click('#next');
    await page.waitForTimeout(2600);
  }
  await page.locator('svg').screenshot({ path: path.join(SALIDA, `referencia-${width}-desenlace.png`) });
  await page.close();
}

async function capturaIntegrada(width) {
  const page = await navegador.newPage({ viewport: { width, height: 1000 } });
  await page.goto(`${BASE}/#/area/agentes/analista-asistido`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const frame = page.frames().find((candidate) => candidate.url().includes('dashboards/analista-asistido'));
  if (!frame) throw new Error(`sin iframe a ${width} px`);
  await frame.waitForSelector('#flow-svg', { state: 'attached' });
  await frame.click('[data-example="ambas"]');
  await frame.waitForTimeout(240);
  await frame.click('#flow-reset');
  for (let i = 0; i < 3; i += 1) {
    await frame.click('#flow-step');
    await frame.waitForFunction(() => window.__analistaDemo?.state?.reproduction?.arrived === true, null, { timeout: 7000 });
  }
  await frame.click('#flow-step');
  await frame.waitForFunction(() => window.__analistaDemo?.state?.reproduction?.arrived === true, null, { timeout: 7000 });
  await frame.locator('#flow-svg').screenshot({ path: path.join(SALIDA, `integrada-${width}-retorno.png`) });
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
  await frame.locator('#flow-svg').screenshot({ path: path.join(SALIDA, `integrada-${width}-desenlace.png`) });
  await page.close();
}

async function par(width, paso, anchoColumna) {
  const page = await navegador.newPage({ viewport: { width: anchoColumna * 2 + 36, height: 900 } });
  const ref = `data:image/png;base64,${readFileSync(path.join(SALIDA, `referencia-${width}-${paso}.png`)).toString('base64')}`;
  const integrada = `data:image/png;base64,${readFileSync(path.join(SALIDA, `integrada-${width}-${paso}.png`)).toString('base64')}`;
  const titulo = paso === 'retorno' ? 'Primer retorno de Banxico' : 'Desenlace mixto';
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#eef3f7;color:#153046;font:14px system-ui,sans-serif}
    .wrap{display:grid;grid-template-columns:${anchoColumna}px ${anchoColumna}px;gap:24px;padding:18px}
    h1{grid-column:1/-1;margin:0 0 4px;font-size:18px}
    .col{background:#fff;border:1px solid #cbd8e4;border-radius:10px;padding:9px}
    .col b{display:block;margin:0 0 7px;font-size:13px;color:#27627f}
    img{display:block;width:100%;height:auto}
  </style><div class="wrap"><h1>Analista asistido · ${titulo} · ${width} px</h1>
    <div class="col"><b>Referencia aprobada</b><img src="${ref}"></div>
    <div class="col"><b>Ficha integrada</b><img src="${integrada}"></div></div>`;
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SALIDA, `comparacion-${width}-${paso}.png`), fullPage: true });
  await page.close();
}

for (const [width, columna] of [[1440, 470], [676, 470], [390, 365]]) {
  await capturaReferencia(width);
  await capturaIntegrada(width);
  await par(width, 'retorno', columna);
  await par(width, 'desenlace', columna);
}
await navegador.close();
console.log('Comparaciones en ' + path.relative(RAIZ, SALIDA));
