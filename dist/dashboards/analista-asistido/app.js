/* ==========================================================================
   Analista asistido por IA · demo local
   --------------------------------------------------------------------------
   Por omisión no hace ninguna petición al proveedor: reproduce cuatro corridas
   simuladas desde demo.json. La consulta real solo se ejecuta si la persona
   pulsa «Probar API real»; nunca se llama al cargar ni al elegir un ejemplo.
   ========================================================================== */
(function () {
  'use strict';

  const API_BASE = (() => {
    const params = new URLSearchParams(location.search);
    if (params.has('api')) return params.get('api').replace(/\/+$/, '');
    if (window.PORTFOLIO_ANALISTA_API) return String(window.PORTFOLIO_ANALISTA_API).replace(/\/+$/, '');
    if (location.port === '8010' || location.port === '8001') return '';
    if (['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) return 'http://127.0.0.1:8010';
    return '';
  })();
  const API_URL = API_BASE + '/api/v1/analista/query';
  const HEALTH_URL = API_BASE + '/api/v1/analista/health';
  const MAX_QUESTION = 500;
  const MIN_QUESTION = 5;

  const state = {
    data: null,
    current: null,
    mode: 'idle',
    running: false,
    apiAttempted: false,
    apiEnabled: false
  };

  const $ = (id) => document.getElementById(id);
  const norm = (value) => String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  function setText(id, text) {
    const node = $(id);
    if (node) node.textContent = text;
  }

  function setHidden(id, hidden) {
    const node = $(id);
    if (node) node.hidden = Boolean(hidden);
  }

  function setMode(mode) {
    state.mode = mode;
    const labels = {
      idle: 'SIN CORRIDA',
      simulacion: 'SIMULACIÓN LOCAL',
      real: 'RESPUESTA REAL',
      abstencion: 'ABSTENCIÓN',
      cuota: 'CUOTA AGOTADA',
      error: 'ERROR'
    };
    const label = labels[mode] || labels.idle;
    const badge = $('mode-badge');
    const resultBadge = $('result-badge');
    if (badge) {
      badge.dataset.mode = mode;
      badge.textContent = label;
    }
    if (resultBadge) {
      resultBadge.dataset.mode = mode;
      resultBadge.textContent = mode === 'idle' ? 'PENDIENTE' : label;
    }
    const flowMode = $('flow-mode');
    if (flowMode) flowMode.textContent = mode === 'idle' ? 'SIN CORRIDA' : label;
    document.body.dataset.mode = mode;
  }

  function showError(message) {
    const node = $('question-error');
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
  }

  function setApiAvailability(enabled, note) {
    state.apiEnabled = Boolean(enabled);
    const button = $('api-button');
    if (button) {
      button.disabled = !state.apiEnabled;
      button.innerHTML = state.apiEnabled
        ? 'Probar API real <span aria-hidden="true">↗</span>'
        : 'Consulta real desactivada';
      button.setAttribute('aria-disabled', String(!state.apiEnabled));
    }
    const text = $('api-note');
    if (text && note) text.textContent = note;
  }

  async function checkApiHealth() {
    try {
      const response = await fetch(HEALTH_URL, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      const enabled = Boolean(data && data.consulta_publica && data.consulta_publica.habilitada);
      setApiAvailability(
        enabled,
        enabled
          ? 'La consulta real usa cuota y proveedor compartidos. La demo simulada sigue disponible sin coste.'
          : 'El servidor mantiene desactivada la consulta real. La demo simulada funciona sin proveedor ni cuota.'
      );
    } catch (error) {
      setApiAvailability(
        false,
        'No se pudo comprobar la consulta real; se mantiene desactivada. La demo simulada funciona sin proveedor.'
      );
    }
  }

  function clearError() {
    const node = $('question-error');
    if (!node) return;
    node.textContent = '';
    node.hidden = true;
  }

  function validateQuestion(value) {
    const limpia = String(value || '').trim().replace(/\s+/g, ' ');
    if (limpia.length < MIN_QUESTION) {
      return { ok: false, value: limpia, message: `La pregunta debe tener al menos ${MIN_QUESTION} caracteres.` };
    }
    if (limpia.length > MAX_QUESTION) {
      return { ok: false, value: limpia, message: `La pregunta no puede superar ${MAX_QUESTION} caracteres.` };
    }
    return { ok: true, value: limpia, message: '' };
  }

  function formatValue(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return String(value || '');
    return new Intl.NumberFormat('es-MX', {
      maximumFractionDigits: 6,
      minimumFractionDigits: 0
    }).format(number);
  }

  function safeUrl(value) {
    try {
      const url = new URL(String(value || ''), location.href);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      return url.toString();
    } catch (error) {
      return null;
    }
  }

  function sourceLink(source, fallbackText) {
    const url = safeUrl(source && source.url);
    const title = String((source && (source.title || source.source_id || source.indicator_code)) || fallbackText || 'Fuente');
    if (!url) {
      return `<span class="source-link">${escapeHtml(title)}</span>`;
    }
    return `<a class="source-link" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)} <span aria-hidden="true">↗</span></a>`;
  }

  function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[char]));
  }

  function claimsOf(result, kind) {
    return (result && Array.isArray(result.claims) ? result.claims : [])
      .filter((claim) => claim && claim.kind === kind);
  }

  function resultMode(result) {
    if (!result) return 'error';
    if (result.abstencion === true || result.estado === 'abstencion') return 'abstencion';
    if (result.modo_ejecucion === 'real') return 'real';
    if (result.modo_ejecucion === 'simulado') return 'simulacion';
    const model = String(result.modelo || '').toLowerCase();
    return (model.includes('mock') || model.includes('simulad')) ? 'simulacion' : 'real';
  }

  function setFlowState(stateName) {
    document.querySelectorAll('#flow-canvas [data-state]').forEach((node) => {
      node.dataset.state = stateName;
    });
  }

  function renderFlow(result, mode, local) {
    const flow = (result && result.flow) || {};
    const tools = Array.isArray(result && result.herramientas_usadas) ? result.herramientas_usadas : [];
    const calls = Number(result && result.llamadas_herramientas || tools.length || 0);
    const steps = Number(result && result.pasos || 0);
    const question = String(result && result.pregunta || state.current && state.current.pregunta || '');
    setText('flow-input-title', 'Pregunta validada');
    setText('flow-input-text', question || 'La pregunta se normaliza antes de reservar cuota.');
    setText('flow-llm-title', 'Modelo analista');
    setText('flow-llm-text', flow.llm || (tools.length ? `Elige ${tools.join(' + ')}.` : 'Decide si la evidencia alcanza.'));
    setText('flow-tool-title', tools.length ? tools.join(' + ') : 'Sin herramienta');
    setText('flow-tool-text', flow.tool || (tools.length ? 'Herramienta de solo lectura ejecutada.' : 'No se ejecutó ninguna herramienta.'));
    setText('flow-result-title', 'Resultado al modelo');
    setText('flow-result-text', flow.result || 'El resultado vuelve al modelo para decidir el siguiente paso.');
    setText('flow-next-title', mode === 'abstencion' ? 'Se abstiene' : 'Siguiente decisión');
    setText('flow-next-text', flow.next || (mode === 'abstencion' ? 'Sin evidencia suficiente, no publica afirmaciones.' : 'Cierra o consulta otra fuente.'));
    setText('flow-validation-text', flow.validation || (mode === 'error' ? 'La corrida no llegó a validación.' : 'Nombre, argumentos, límites, citas y filas.'));
    setText('flow-answer-title', mode === 'abstencion' ? 'Abstención' : mode === 'error' || mode === 'cuota' ? 'Sin respuesta' : 'Respuesta publicada');
    setText('flow-answer-text', flow.answer || (mode === 'abstencion' ? 'No hay afirmaciones que mostrar.' : mode === 'error' || mode === 'cuota' ? 'La API no devolvió una respuesta utilizable.' : `${claimsOf(result, 'documental').length} citas · ${claimsOf(result, 'numerico').length} cifras`));

    document.querySelectorAll('#flow-canvas [data-state]').forEach((node) => {
      node.dataset.state = mode === 'abstencion' ? 'abstain' : mode === 'error' || mode === 'cuota' ? 'error' : 'done';
    });
    const answerNode = $('flow-answer');
    if (answerNode) answerNode.dataset.state = mode === 'abstencion' ? 'abstain' : mode === 'error' || mode === 'cuota' ? 'error' : 'done';

    setText(
      'flow-meta',
      `${steps || '—'} pasos · ${calls} herramienta(s) · ${Number(result && result.llamadas_modelo || 0)} llamada(s) al modelo · 0 escrituras`
    );
    setText('flow-sub', local
      ? 'Reproducción local de una corrida simulada. No se llamó a ningún proveedor.'
      : 'Reproducción de la corrida entregada por la API al finalizar; no es streaming.');
    setHidden('reproduction-label', false);
  }

  function renderEvents(result, mode) {
    const host = $('flow-events');
    if (!host) return;
    const events = Array.isArray(result && result.eventos) ? result.eventos : [];
    if (!events.length) {
      host.innerHTML = mode === 'error' || mode === 'cuota'
        ? '<li class="flow-event" data-kind="error"><b>Error</b>La API no devolvió eventos de la corrida.</li>'
        : '<li class="flow-event-idle">La corrida no devolvió eventos observables.</li>';
      return;
    }
    host.innerHTML = events.map((event) => {
      const kind = String(event.tipo || event.kind || 'evento');
      const text = String(event.resumen || event.texto || event.detail || '');
      return `<li class="flow-event" data-kind="${escapeHtml(kind)}"><b>${escapeHtml(kind)}</b>${escapeHtml(text)}</li>`;
    }).join('');
  }

  function renderDocumental(result) {
    const claims = claimsOf(result, 'documental');
    const host = $('documental-claims');
    const count = $('documental-count');
    if (count) count.textContent = String(claims.length);
    if (!host) return;
    if (!claims.length) {
      host.innerHTML = '<p class="empty-state">Sin citas documentales en esta corrida.</p>';
      return;
    }
    host.innerHTML = claims.map((claim) => {
      const source = claim.source || {};
      const heading = claim.heading || source.title || claim.chunk_id;
      const date = source.date ? `${escapeHtml(source.date)} · ` : '';
      return `<article class="claim-card">
        <blockquote>“${escapeHtml(claim.quote)}”</blockquote>
        <div class="claim-meta">
          <span>${escapeHtml(heading)}</span>
          <code>${escapeHtml(claim.chunk_id)}</code>
        </div>
        <div class="claim-meta">
          <span>${date}${escapeHtml(source.kind || 'Documento')}</span>
          ${sourceLink(source, heading)}
        </div>
      </article>`;
    }).join('');
  }

  function renderNumeric(result) {
    const claims = claimsOf(result, 'numerico');
    const host = $('numeric-rows');
    const wrap = $('numeric-wrap');
    const empty = $('numeric-empty');
    const count = $('numeric-count');
    if (count) count.textContent = String(claims.length);
    if (!host || !wrap || !empty) return;
    if (!claims.length) {
      host.innerHTML = '';
      wrap.hidden = true;
      empty.hidden = false;
      empty.textContent = 'Sin cifras WDI en esta corrida.';
      return;
    }
    empty.hidden = true;
    wrap.hidden = false;
    host.innerHTML = claims.map((claim) => {
      const source = claim.source || {};
      const indicator = claim.indicator || source.title || claim.indicator_code;
      return `<tr>
        <td data-label="Indicador"><b>${escapeHtml(indicator)}</b><br><code>${escapeHtml(claim.indicator_code)}</code></td>
        <td class="year" data-label="Año">${escapeHtml(claim.year)}</td>
        <td class="value" data-label="Valor">${escapeHtml(formatValue(claim.value))}</td>
        <td data-label="Unidad">${escapeHtml(claim.unit)}</td>
        <td data-label="Fuente">${sourceLink(source, indicator)}</td>
      </tr>`;
    }).join('');
  }

  function renderResult(result, options) {
    const opts = options || {};
    if (!result) {
      renderError('error', 'La respuesta llegó vacía.');
      return;
    }
    state.current = {
      pregunta: String(opts.question || result.pregunta || result.question || ''),
      caso: opts.caso || null
    };
    document.body.dataset.corrida = opts.caso || (opts.local ? 'simulacion' : 'api');
    const mode = resultMode(result);
    setMode(mode);
    const documental = claimsOf(result, 'documental');
    const numerico = claimsOf(result, 'numerico');
    setText('answer-title', mode === 'abstencion' ? 'La corrida se abstuvo.' : 'Respuesta con evidencia verificable.');
    setText('answer-text', String(result.answer || (mode === 'abstencion' ? 'Sin evidencia suficiente para responder.' : 'Sin respuesta.')));
    setHidden('abstention-note', mode !== 'abstencion');
    if (mode === 'abstencion') {
      setText('abstention-note', `No se publican afirmaciones: ${String(result.answer || 'la evidencia no alcanza')}`);
    }
    setHidden('separation-note', !(documental.length && numerico.length));
    renderDocumental(result);
    renderNumeric(result);
    renderFlow(result, mode, Boolean(opts.local));
    renderEvents(result, mode);
    setText('run-status', opts.local
      ? 'Corrida simulada reproducida. No se llamó a ningún proveedor.'
      : `Corrida recibida de la API · ${mode === 'real' ? 'modelo real' : mode === 'abstencion' ? 'abstención' : 'simulación'}.`);
    const status = $('run-status');
    if (status) status.dataset.kind = 'ok';
  }

  function renderError(mode, message, detail) {
    setMode(mode);
    document.body.dataset.corrida = 'error';
    setText('answer-title', mode === 'cuota' ? 'La cuota compartida está agotada.' : 'No se publicó una respuesta.');
    setText('answer-text', message);
    setHidden('abstention-note', mode !== 'cuota');
    if (mode === 'cuota') {
      setText('abstention-note', detail || 'La API pidió esperar antes de volver a consultar. No se hizo otra llamada.');
    }
    setHidden('separation-note', true);
    const claims = $('documental-claims');
    if (claims) claims.innerHTML = '<p class="empty-state">Sin evidencia documental: la corrida no se completó.</p>';
    const count = $('documental-count');
    if (count) count.textContent = '0';
    const rows = $('numeric-rows');
    if (rows) rows.innerHTML = '';
    setHidden('numeric-wrap', true);
    setHidden('numeric-empty', false);
    setText('numeric-empty', 'Sin cifras WDI: la corrida no se completó.');
    const numericCount = $('numeric-count');
    if (numericCount) numericCount.textContent = '0';
    setFlowState('error');
    setText('flow-llm-title', 'Modelo analista');
    setText('flow-llm-text', 'La corrida no llegó a una decisión publicable.');
    setText('flow-tool-title', 'Sin herramienta confirmada');
    setText('flow-tool-text', 'No se muestra una herramienta que no terminó.');
    setText('flow-result-title', 'Sin resultado publicable');
    setText('flow-result-text', 'La API devolvió un estado de error; no se inventan claims.');
    setText('flow-next-title', 'Sin siguiente paso');
    setText('flow-next-text', 'Corrige la consulta o espera antes de reintentar.');
    setText('flow-validation-text', 'No aplica: no hubo una salida que validar.');
    setText('flow-answer-title', mode === 'cuota' ? 'Cuota agotada' : 'Error');
    setText('flow-answer-text', message);
    setHidden('reproduction-label', true);
    const events = $('flow-events');
    if (events) {
      events.innerHTML = `<li class="flow-event" data-kind="error"><b>${mode === 'cuota' ? 'Cuota' : 'Error'}</b>${escapeHtml(message)}</li>`;
    }
    setText('flow-meta', 'sin corrida · 0 escrituras');
    setText('flow-sub', 'La API no entregó una traza: no hay una corrida que reproducir.');
    const status = $('run-status');
    if (status) {
      status.textContent = message;
      status.dataset.kind = 'error';
    }
  }

  function chooseLocalCase(question, forced) {
    const data = state.data;
    if (!data || !data.casos) return null;
    if (forced && data.casos[forced]) return data.casos[forced];
    const q = norm(question);
    if (/(francia|capital de|sin evidencia|no existe)/.test(q)) return data.casos.abstencion;
    const hasDocument = /(banxico|tasa|politica monetaria|junta de gobierno|comunicado|informe)/.test(q);
    const hasNumber = /(inflacion|ipc|precios|pib|desempleo|indicador|wdi|crecimiento|fuerza laboral)/.test(q);
    if (hasDocument && hasNumber) return data.casos.ambas;
    if (hasNumber) return data.casos.indicador;
    if (hasDocument) return data.casos.banxico;
    return data.casos.abstencion;
  }

  function localResult(caseData, question) {
    return Object.assign({}, caseData, {
      pregunta: question || caseData.pregunta,
      modo_ejecucion: 'simulado',
      modelo: state.data.modelo || 'mock-analista-v1',
      solo_lectura: true,
      external_writes: 0,
      trace_id: null
    });
  }

  async function runLocal(forced) {
    if (state.running) return;
    const input = $('question');
    const check = validateQuestion(input ? input.value : '');
    if (!check.ok) {
      clearError();
      showError(check.message);
      setText('run-status', 'La pregunta no se envió: se rechazó antes de cualquier llamada.');
      const status = $('run-status');
      if (status) status.dataset.kind = 'error';
      return;
    }
    clearError();
    state.running = true;
    const button = $('run-button');
    if (button) button.disabled = true;
    setMode('simulacion');
    setText('run-status', 'Reproduciendo una corrida simulada local…');
    const status = $('run-status');
    if (status) status.dataset.kind = '';
    try {
      const caseData = chooseLocalCase(check.value, forced);
      if (!caseData) throw new Error('No se cargó la evidencia simulada.');
      const result = localResult(caseData, check.value);
      renderResult(result, { local: true, caso: caseData.id });
      const results = $('results');
      if (results && results.scrollIntoView) {
        results.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    } catch (error) {
      renderError('error', 'No se pudo cargar la evidencia simulada local.', String(error.message || error));
    } finally {
      state.running = false;
      if (button) button.disabled = false;
    }
  }

  function extractDetail(payload) {
    if (!payload) return '';
    const detail = payload.detail || payload.message || payload;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) {
      return detail.map((item) => item && (item.msg || item.detail) || '').filter(Boolean).join(' ');
    }
    if (typeof detail === 'object') return String(detail.detail || detail.motivo || JSON.stringify(detail));
    return String(detail);
  }

  async function runApi() {
    if (state.running) return;
    if (!state.apiEnabled) {
      renderError('error', 'La consulta real está desactivada en este despliegue. Usa la demo simulada.');
      return;
    }
    const input = $('question');
    const check = validateQuestion(input ? input.value : '');
    if (!check.ok) {
      clearError();
      showError(check.message);
      setText('run-status', 'La pregunta no se envió: se rechazó antes de cualquier llamada.');
      const status = $('run-status');
      if (status) status.dataset.kind = 'error';
      return;
    }
    clearError();
    state.running = true;
    state.apiAttempted = true;
    const button = $('api-button');
    if (button) button.disabled = true;
    const run = $('run-button');
    if (run) run.disabled = true;
    setText('run-status', 'Consultando la API real… Puede consumir cuota compartida.');
    const status = $('run-status');
    if (status) status.dataset.kind = '';
    try {
      const response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({ question: check.value }),
        cache: 'no-store'
      });
      let payload = null;
      try { payload = await response.json(); } catch (error) { payload = null; }
      if (response.status === 429) {
        const retry = response.headers.get('Retry-After');
        renderError('cuota', extractDetail(payload) || 'La cuota compartida está agotada.', retry ? `Reintenta en ${retry} s.` : '');
        return;
      }
      if (!response.ok) {
        renderError('error', extractDetail(payload) || `La API respondió HTTP ${response.status}.`);
        return;
      }
      renderResult(payload, { local: false, question: check.value });
    } catch (error) {
      renderError('error', 'No se pudo contactar la API. La demo local sigue disponible.');
    } finally {
      state.running = false;
      if (button) button.disabled = false;
      if (run) run.disabled = false;
    }
  }

  async function loadData() {
    try {
      const response = await fetch('demo.json', { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      state.data = await response.json();
    } catch (error) {
      renderError('error', 'No se pudo cargar demo.json. La demo necesita servirse desde su carpeta.');
    }
  }

  function updateCount() {
    const input = $('question');
    const counter = $('char-count');
    if (input && counter) counter.textContent = String(String(input.value || '').length);
  }

  function setQuestion(value) {
    const input = $('question');
    if (!input) return;
    input.value = value;
    updateCount();
    clearError();
    input.focus();
  }

  function bind() {
    const form = $('query-form');
    const input = $('question');
    const apiButton = $('api-button');
    if (input) {
      input.addEventListener('input', updateCount);
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          runLocal();
        }
      });
    }
    if (form) {
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        runLocal();
      });
    }
    document.querySelectorAll('[data-example]').forEach((button) => {
      button.addEventListener('click', () => {
        const key = button.getAttribute('data-example');
        const caseData = state.data && state.data.casos ? state.data.casos[key] : null;
        if (!caseData) return;
        setQuestion(caseData.pregunta);
        runLocal(key);
      });
    });
    if (apiButton) apiButton.addEventListener('click', runApi);
    updateCount();
    setMode('idle');
  }

  async function init() {
    bind();
    await loadData();
    await checkApiHealth();
    setText('run-status', 'Listo para reproducir una corrida local. No se ha llamado a ningún proveedor.');
  }

  window.__analistaDemo = {
    state,
    runLocal,
    runApi,
    setQuestion,
    getMode: () => state.mode
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
