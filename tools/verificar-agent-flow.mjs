/**
 * Verificación de la pestaña «Flujo del agente» de Data Incident Commander.
 *
 *   npm run verificar:agente-flujo
 *
 * Sirve `dist/` en un puerto efímero e intercepta `/api/v1/incident-commander/**`
 * con respuestas controladas. Comprueba que la llamada es explícita, que la
 * interfaz reproduce eventos reales, que distingue la corrida de la simulación
 * determinista y que no hay desbordes ni secretos en el DOM.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '@playwright/test';

const RAIZ = path.resolve('dist');
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
};
const servidor = http.createServer((req, res) => {
  const ruta = new URL(req.url, 'http://localhost').pathname;
  const archivo = path.resolve(RAIZ, '.' + decodeURIComponent(ruta));
  if (!archivo.startsWith(RAIZ + path.sep) && archivo !== RAIZ) {
    res.writeHead(403).end();
    return;
  }
  const destino = fs.existsSync(archivo) && fs.statSync(archivo).isDirectory()
    ? path.join(archivo, 'index.html')
    : archivo;
  fs.readFile(destino, (error, data) => {
    if (error) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', MIME[path.extname(destino)] || 'application/octet-stream');
    res.end(data);
  });
});
await new Promise((listo) => servidor.listen(0, '127.0.0.1', listo));
const BASE = `http://127.0.0.1:${servidor.address().port}`;
const PAGINA = BASE + '/dashboards/data-incident-commander/index.html?api=';

const EVENTOS = [
  { seq: 1, tipo: 'entrada', resumen: 'Incidente missing recibido; autoridad de escritura: ninguna.' },
  { seq: 2, tipo: 'modelo', resumen: 'El modelo recibió la evidencia y eligió continuar.' },
  { seq: 3, tipo: 'seleccion', herramienta: 'perfil_copia', resumen: 'Herramienta elegida: perfil_copia.' },
  { seq: 4, tipo: 'herramienta', herramienta: 'perfil_copia', resumen: '6 filas; 1 periodo PIB faltante; 0 duplicados.' },
  { seq: 5, tipo: 'resultado', herramienta: 'perfil_copia', resumen: 'Resultado devuelto al modelo.' },
  { seq: 6, tipo: 'validacion', resumen: 'Esquema, política y vínculo de evidencia validados.', estado_validacion: 'aprobada' },
  { seq: 7, tipo: 'recomendacion', resumen: 'Recomendación consultiva: quarantine.', plan: 'quarantine' },
  { seq: 8, tipo: 'revision_humana', resumen: 'Pendiente de revisión humana; no se ejecutó nada.' },
];

const EXITO = {
  run_id: 'RUN-FLOW-1', modo: 'langgraph-openai-tools', flujo: 'langgraph',
  modelo: 'mock-flow-v1', estado: 'completado',
  recomendacion: { plan: 'quarantine', name: 'Cuarentena + recarga de fuente', allowed: true },
  justificacion: 'El perfil confirma el faltante y la política permite cuarentena.',
  evidencia: ['perfil_copia: falta el periodo 2025.'], riesgos: ['Depende de la fuente oficial.'],
  eventos: EVENTOS, traza: [{ paso: 1, tipo: 'herramienta', herramienta: 'perfil_copia' }, { paso: 1, tipo: 'final', plan: 'quarantine' }],
  pasos: 2, llamadas_modelo: 2, llamadas_herramientas: 1,
  tokens_consumidos: 1200, presupuesto_tokens: 23000,
  solo_lectura: true, advisory_only: true, approved: false, executed: false, external_writes: 0,
  observabilidad: { phoenix: 'desactivado' },
};

const REAL = { ...EXITO, modelo: 'gpt-4.1-mini' };

const BASELINE = {
  ...EXITO, modo: 'determinista', flujo: 'determinista', modelo: null,
  recomendacion: { plan: 'quarantine', name: 'Cuarentena + recarga de fuente' },
  eventos: EVENTOS.filter((e) => e.tipo !== 'modelo' && e.tipo !== 'seleccion'),
  pasos: 1, llamadas_modelo: 0, llamadas_herramientas: 3, tokens_consumidos: 0, presupuesto_tokens: 0,
};

const ok = [];
const fallos = [];
const comprobar = (condicion, mensaje) => {
  if (condicion) ok.push(mensaje);
  else fallos.push(mensaje);
};

async function preparar(navegador, { local = false, agente = EXITO, errorAgente = null } = {}) {
  const pagina = await navegador.newPage({ viewport: { width: 1440, height: 1100 } });
  const llamadas = { agente: 0, determinista: 0 };
  const errores = [];
  pagina.on('pageerror', (error) => errores.push('JS: ' + error.message));
  pagina.on('console', (mensaje) => {
    if (mensaje.type() === 'error' && !/Failed to load resource/.test(mensaje.text())) errores.push('consola: ' + mensaje.text());
  });
  await pagina.route('**/api/v1/incident-commander/**', async (ruta) => {
    const peticion = ruta.request();
    const url = new URL(peticion.url());
    if (peticion.method() === 'POST' && url.pathname.endsWith('/runs')) {
      await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ run_id: 'RUN-FLOW-1' }) });
      return;
    }
    if (peticion.method() === 'POST' && url.pathname.endsWith('/agent')) {
      if (url.searchParams.get('flujo') === 'determinista') {
        llamadas.determinista += 1;
        await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(BASELINE) });
        return;
      }
      llamadas.agente += 1;
      await ruta.fulfill({
        status: errorAgente ? errorAgente.status : 200,
        contentType: 'application/json',
        body: JSON.stringify(errorAgente ? errorAgente.body : agente),
      });
      return;
    }
    await ruta.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  });
  const destino = local ? PAGINA + '&local=1' : PAGINA;
  await pagina.goto(destino, { waitUntil: 'load' });
  await pagina.waitForSelector('#view-tab-flujo');
  return { pagina, llamadas, errores };
}

const navegador = await chromium.launch();
try {
  {
    const { pagina, llamadas, errores } = await preparar(navegador);
    comprobar((await pagina.locator('.topbar').count()) === 0, 'la cabecera superior fue retirada');
    comprobar(!(await pagina.locator('body').innerText()).includes('AGENTOPS LAB'), 'no queda el rótulo de AgentOps Lab');
    comprobar(await pagina.locator('#agent-flow-panel').isHidden(), 'el flujo empieza fuera de la vista');
    comprobar(await pagina.locator('#flow-agent-button').isDisabled(), 'el agente empieza deshabilitado');
    comprobar(llamadas.agente === 0, 'no se llama al agente al cargar');
    await pagina.locator('#run-button').click();
    await pagina.waitForFunction(() => !document.querySelector('#flow-agent-button').disabled, null, { timeout: 15000 });
    comprobar(await pagina.locator('#flow-baseline-button').isEnabled(), 'el flujo determinista está disponible');
    await pagina.locator('#view-tab-flujo').click();
    comprobar(await pagina.locator('#agent-flow-panel').isVisible(), 'la pestaña muestra el flujo');
    comprobar((await pagina.locator('#view-tab-flujo').getAttribute('aria-selected')) === 'true', 'la pestaña declara aria-selected');
    await pagina.locator('#flow-agent-button').click();
    await pagina.waitForFunction(() => /RESULTADO/.test(document.querySelector('#flow-mode')?.textContent || ''), null, { timeout: 20000 });
    await pagina.waitForFunction(() => /pasos/.test(document.querySelector('#flow-meta')?.textContent || ''), null, { timeout: 20000 });
    comprobar(llamadas.agente === 1, 'una llamada explícita al agente');
    comprobar((await pagina.locator('#flow-mode').innerText()).includes('SIMULACIÓN'), 'distingue una corrida simulada');
    comprobar((await pagina.locator('#flow-note').innerText()).includes('traza al finalizar'), 'declara que es reproducción');
    comprobar((await pagina.locator('#flow-disclaimer').innerText()).includes('Phoenix local desactivado'), 'declara Phoenix sin claves externas');
    comprobar((await pagina.locator('#flow-events').innerText()).includes('perfil_copia'), 'muestra la herramienta elegida');
    comprobar((await pagina.locator('#flow-events').innerText()).includes('Resultado devuelto'), 'muestra el resultado');
    comprobar((await pagina.locator('#flow-validation-text').innerText()).includes('validados'), 'muestra la validación');
    comprobar((await pagina.locator('#flow-plan').innerText()).includes('Cuarentena'), 'muestra la recomendación');
    comprobar((await pagina.locator('#flow-recommendation-text').innerText()).includes('revisión humana'), 'mantiene la revisión humana');
    comprobar((await pagina.locator('#flow-meta').innerText()).includes('2 pasos'), 'muestra pasos y uso');
    comprobar(errores.length === 0, 'sin errores de consola en el flujo: ' + errores.join(' | '));
    await pagina.screenshot({ path: 'artifacts/agent-flow-desktop.png' });

    await pagina.waitForFunction(() => /pasos/.test(document.querySelector('#flow-meta')?.textContent || ''), null, { timeout: 20000 });
    await pagina.locator('#flow-baseline-button').click();
    await pagina.waitForFunction(() => /RESULTADO · RESPALDO DETERMINISTA/.test(document.querySelector('#flow-mode')?.textContent || ''));
    comprobar(llamadas.determinista === 1, 'el baseline llama al endpoint determinista');
    comprobar((await pagina.locator('#flow-note').innerText()).includes('sin LLM'), 'identifica el respaldo determinista');
    await pagina.close();
  }

  {
    const { pagina, errores } = await preparar(navegador, { agente: REAL });
    await pagina.locator('#run-button').click();
    await pagina.waitForFunction(() => !document.querySelector('#flow-agent-button').disabled);
    await pagina.locator('#view-tab-flujo').click();
    await pagina.locator('#flow-agent-button').click();
    await pagina.waitForFunction(() => /RESULTADO · MODELO REAL/.test(document.querySelector('#flow-mode')?.textContent || ''), null, { timeout: 20000 });
    comprobar((await pagina.locator('#flow-note').innerText()).includes('modelo real'), 'distingue un resultado de modelo real');
    comprobar(errores.length === 0, 'sin errores en la corrida real: ' + errores.join(' | '));
    await pagina.close();
  }

  {
    const { pagina, errores } = await preparar(navegador, {
      errorAgente: { status: 502, body: { detail: 'Fallo simulado del proveedor.' } },
    });
    await pagina.locator('#run-button').click();
    await pagina.waitForFunction(() => !document.querySelector('#flow-agent-button').disabled);
    await pagina.locator('#view-tab-flujo').click();
    await pagina.locator('#flow-agent-button').click();
    await pagina.waitForFunction(() => /RESULTADO · ERROR/.test(document.querySelector('#flow-mode')?.textContent || ''), null, { timeout: 20000 });
    comprobar((await pagina.locator('#flow-note').innerText()).includes('Fallo simulado'), 'distingue un resultado de error');
    comprobar(errores.length === 0, 'sin errores de consola al mostrar el error: ' + errores.join(' | '));
    await pagina.close();
  }

  {
    const { pagina, llamadas, errores } = await preparar(navegador, { local: true });
    await pagina.locator('#view-tab-flujo').click();
    comprobar(await pagina.locator('#flow-agent-button').isDisabled(), 'sin run el agente está deshabilitado');
    await pagina.locator('#flow-baseline-button').click();
    await pagina.waitForFunction(() => /RESULTADO · SIMULACIÓN/.test(document.querySelector('#flow-mode')?.textContent || ''));
    await pagina.waitForFunction(() => /pasos/.test(document.querySelector('#flow-meta')?.textContent || ''), null, { timeout: 20000 });
    comprobar(llamadas.agente === 0 && llamadas.determinista === 0, 'la simulación local no llama a la API');
    comprobar((await pagina.locator('#flow-events').innerText()).includes('perfil_copia'), 'la simulación local muestra acciones');
    comprobar((await pagina.locator('#flow-disclaimer').innerText()).includes('Escrituras externas: 0'), 'declara cero escrituras');
    comprobar(errores.length === 0, 'sin errores en la simulación local: ' + errores.join(' | '));
    await pagina.close();
  }

  {
    const pagina = await navegador.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await pagina.route('**/api/v1/incident-commander/**', async (ruta) => {
      const peticion = ruta.request();
      const url = new URL(peticion.url());
      if (peticion.method() === 'POST' && url.pathname.endsWith('/runs')) {
        await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ run_id: 'RUN-FLOW-1' }) });
      } else if (url.pathname.endsWith('/agent')) {
        await ruta.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(EXITO) });
      } else {
        await ruta.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
      }
    });
    await pagina.goto(PAGINA, { waitUntil: 'load' });
    await pagina.locator('#run-button').click();
    await pagina.waitForFunction(() => !document.querySelector('#flow-agent-button').disabled);
    await pagina.locator('#view-tab-flujo').click();
    const desborde = await pagina.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    comprobar(desborde <= 1, `flujo a 390 px con desborde de ${desborde} px`);
    comprobar(await pagina.locator('#flow-baseline-button').isVisible(), 'el flujo es usable en móvil');
    await pagina.locator('#flow-baseline-button').click();
    await pagina.waitForFunction(() => /DETERMINISTA/.test(document.querySelector('#flow-mode')?.textContent || ''));
    await pagina.screenshot({ path: 'artifacts/agent-flow-mobile.png' });
    await pagina.close();
  }
} finally {
  await navegador.close();
  await new Promise((listo) => servidor.close(listo));
}

console.log(`OK: ${ok.length}`);
for (const mensaje of ok) console.log('  ✓ ' + mensaje);
if (fallos.length) {
  console.error(`FALLOS: ${fallos.length}`);
  for (const mensaje of fallos) console.error('  ✗ ' + mensaje);
  process.exitCode = 1;
}
