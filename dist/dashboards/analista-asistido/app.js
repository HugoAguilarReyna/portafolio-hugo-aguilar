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
    apiEnabled: false,
    reproduction: {
      steps: [],
      index: -1,
      timer: null,
      playing: false,
      mode: 'idle'
    }
  };

  const TOOL_BRANCH = {
    buscar_evidencia_banxico: 'banxico',
    consultar_indicador: 'wdi'
  };
  const TOOL_LABEL = {
    banxico: 'Buscar evidencia de Banxico',
    wdi: 'Consultar indicador WDI'
  };
  const BRANCH_NAME = { banxico: 'Banxico', wdi: 'WDI' };
  const STEP_LABEL = {
    entrada: 'Pregunta recibida',
    modelo: 'Decisión del modelo',
    seleccion: 'Herramienta elegida',
    herramienta: 'Solicitud a la herramienta',
    resultado: 'Evidencia devuelta al modelo',
    validacion: 'Validación del servidor',
    respuesta: 'Desenlace',
    parada: 'Abstención',
    error: 'Error'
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

  function branchForTool(tool) {
    return TOOL_BRANCH[String(tool || '')] || null;
  }

  function branchForEvent(event) {
    const direct = branchForTool(event && (event.herramienta || event.tool));
    if (direct) return direct;
    const text = norm(String(event && (event.resumen || event.texto || event.detail) || ''));
    if (text.includes('banxico') || text.includes('fragmento')) return 'banxico';
    if (text.includes('wdi') || text.includes('fila') || text.includes('indicador')) return 'wdi';
    return null;
  }

  function branchCopy(result, branch) {
    const flow = (result && result.flow) || {};
    const explicit = (flow.branches && flow.branches[branch]) || {};
    const documental = claimsOf(result, 'documental');
    const numerico = claimsOf(result, 'numerico');
    if (branch === 'banxico') {
      return {
        request: explicit.request || 'Buscar evidencia sobre la pregunta',
        return: explicit.return || (documental[0]
          ? `1 fragmento · ${documental[0].chunk_id}`
          : 'Sin coincidencias documentales')
      };
    }
    return {
      request: explicit.request || 'Consultar el indicador solicitado',
      return: explicit.return || (numerico[0]
        ? `${numerico[0].year} · ${formatValue(numerico[0].value)} ${numerico[0].unit}`
        : 'Sin filas del indicador')
    };
  }

  function eventText(event) {
    return String(event && (event.resumen || event.texto || event.detail) || '');
  }

  function buildSteps(result, mode) {
    const raw = Array.isArray(result && result.eventos) ? result.eventos : [];
    const events = raw.filter((event) => String(event.tipo || event.kind) !== 'seleccion');
    const steps = events.map((event) => {
      const kind = String(event.tipo || event.kind || 'evento');
      const branch = branchForEvent(event);
      let route = 'llm';
      if (kind === 'entrada') route = 'input';
      else if (kind === 'herramienta') route = branch ? `request-${branch}` : 'request-banxico';
      else if (kind === 'resultado') route = branch ? `return-${branch}` : 'return-banxico';
      else if (kind === 'validacion') route = 'validation';
      else if (kind === 'respuesta' || kind === 'parada' || kind === 'error') route = 'outcome';
      const copy = branch ? branchCopy(result, branch) : null;
      let detail = eventText(event);
      if (kind === 'herramienta' && copy) detail = copy.request;
      if (kind === 'resultado' && copy) detail = copy.return;
      return {
        kind,
        route,
        branch,
        label: STEP_LABEL[kind] || kind,
        detail
      };
    });
    if (!steps.length && (mode === 'error' || mode === 'cuota')) {
      steps.push({ kind: 'error', route: 'outcome', branch: null, label: 'Error', detail: '' });
    }
    return steps;
  }

  function setNodeState(id, stateName) {
    const node = $(id);
    if (node) node.dataset.state = stateName;
  }

  function setArrowStates(route, stateName) {
    document.querySelectorAll(`#flow-canvas [data-route="${route}"]`).forEach((node) => {
      node.dataset.state = stateName;
    });
  }

  function resetFlowVisuals() {
    ['flow-input', 'flow-llm', 'flow-evidence', 'flow-validation', 'flow-answer'].forEach((id) => setNodeState(id, 'idle'));
    ['flow-tool-banxico', 'flow-tool-wdi'].forEach((id) => setNodeState(id, 'idle'));
    document.querySelectorAll('#flow-canvas .flow-arrow').forEach((node) => {
      node.dataset.state = 'idle';
    });
    const detail = $('flow-evidence-detail');
    if (detail) detail.innerHTML = '';
    updateEventStates(-1);
  }

  function updateEventStates(index) {
    const host = $('flow-events');
    if (!host) return;
    host.querySelectorAll('[data-step]').forEach((node) => {
      const stepIndex = Number(node.getAttribute('data-step'));
      node.dataset.state = stepIndex === index ? 'current' : stepIndex < index ? 'done' : 'idle';
    });
  }

  function setControls() {
    const rep = state.reproduction;
    const has = rep.steps.length > 0;
    const last = rep.steps.length - 1;
    const play = $('flow-play');
    const pause = $('flow-pause');
    const step = $('flow-step');
    const reset = $('flow-reset');
    if (play) {
      play.disabled = !has;
      play.textContent = rep.index >= last && has ? '↻ Reproducir' : rep.index >= 0 ? '▶ Reanudar' : '▶ Reproducir';
    }
    if (pause) pause.disabled = !rep.playing;
    if (step) step.disabled = !has || rep.index >= last;
    if (reset) reset.disabled = !has;
    const progress = $('flow-progress');
    if (progress) {
      if (!has) progress.textContent = 'Sin corrida';
      else if (rep.index < 0) progress.textContent = `Paso 0 de ${rep.steps.length} · Sin iniciar`;
      else progress.textContent = `Paso ${rep.index + 1} de ${rep.steps.length} · ${rep.steps[rep.index].label}`;
    }
  }

  function renderEvidence(usedBranches, current) {
    const host = $('flow-evidence-detail');
    if (!host) return;
    host.innerHTML = '';
    usedBranches.forEach((branch) => {
      const copy = branchCopy(state.current.result, branch);
      const line = document.createElement('div');
      line.className = 'flow-evidence-line';
      line.dataset.branch = branch;
      line.innerHTML = `<b>${escapeHtml(TOOL_LABEL[branch])}</b> · ${escapeHtml(copy.return)}`;
      host.appendChild(line);
    });
    if (!usedBranches.size) {
      host.innerHTML = '<div class="flow-evidence-line">Aún no hay evidencia devuelta.</div>';
    }
    if (current) {
      const evidence = $('flow-evidence');
      if (evidence) evidence.dataset.state = 'active';
    }
  }

  function applyReproduction(index) {
    const rep = state.reproduction;
    if (!rep.steps.length) return;
    const last = rep.steps.length - 1;
    const position = Math.max(-1, Math.min(index, last));
    rep.index = position;
    resetFlowVisuals();
    const used = new Set();
    for (let i = 0; i <= position; i += 1) {
      const step = rep.steps[i];
      if (step.branch) used.add(step.branch);
      if (step.route === 'input') setNodeState('flow-input', 'done');
      if (step.route === 'llm') setNodeState('flow-llm', 'done');
      if (step.route.startsWith('request-')) {
        setArrowStates(step.route, 'done');
        if (step.branch) setNodeState(`flow-tool-${step.branch}`, 'done');
      }
      if (step.route.startsWith('return-')) {
        setArrowStates(step.route, 'done');
        setNodeState('flow-evidence', 'done');
        setNodeState('flow-llm', 'done');
        if (step.branch) setNodeState(`flow-tool-${step.branch}`, 'done');
      }
      if (step.route === 'validation') setNodeState('flow-validation', 'done');
      if (step.route === 'outcome') {
        setNodeState('flow-answer', rep.mode === 'abstencion' ? 'abstain' : 'done');
      }
    }

    const currentStep = position >= 0 ? rep.steps[position] : null;
    const currentBranch = currentStep && currentStep.branch ? currentStep.branch : null;
    ['banxico', 'wdi'].forEach((branch) => {
      let stateName = 'idle';
      if (used.has(branch)) stateName = 'done';
      if (currentBranch === branch && currentStep && currentStep.route.startsWith('request-')) stateName = 'selected';
      if (!used.has(branch) && currentBranch) stateName = 'dim';
      setNodeState(`flow-tool-${branch}`, stateName);
    });

    if (currentStep) {
      if (currentStep.route === 'input') setNodeState('flow-input', 'active');
      if (currentStep.route === 'llm') setNodeState('flow-llm', 'active');
      if (currentStep.route.startsWith('request-')) {
        setArrowStates(currentStep.route, 'active');
        if (currentStep.branch) setNodeState(`flow-tool-${currentStep.branch}`, 'selected');
      }
      if (currentStep.route.startsWith('return-')) {
        setArrowStates(currentStep.route, 'active');
        setNodeState('flow-evidence', 'active');
        setNodeState('flow-llm', 'active');
      }
      if (currentStep.route === 'validation') setNodeState('flow-validation', 'active');
      if (currentStep.route === 'outcome') {
        setNodeState('flow-answer', rep.mode === 'abstencion' ? 'abstain' : 'done');
      }
      setText('flow-next-title', currentStep.label);
      setText('flow-next-text', currentStep.detail || 'Evento registrado en la corrida.');
    } else {
      setText('flow-next-title', 'Pendiente de decisión');
      setText('flow-next-text', 'El resultado cambia el paso siguiente o cierra la corrida.');
    }

    if (position === last) {
      setText('flow-next-title', rep.mode === 'abstencion' ? 'Se abstiene' : 'Cierra la respuesta');
      setText('flow-next-text', rep.finalNext || 'La evidencia alcanza para cerrar la corrida.');
      setNodeState('flow-answer', rep.mode === 'abstencion' ? 'abstain' : 'done');
      setNodeState('flow-validation', 'done');
      setArrowStates('outcome', 'done');
      const result = state.current && state.current.result;
      if (rep.mode === 'abstencion') {
        setText('flow-answer-title', 'Abstención');
        setText('flow-answer-text', result && result.answer
          ? result.answer
          : 'No se publican afirmaciones: la evidencia no alcanzó.');
      } else if (result && result.answer) {
        setText('flow-answer-title', 'Respuesta publicada');
        setText('flow-answer-text', result.answer);
      }
    } else {
      setText('flow-answer-title', 'Pendiente');
      setText('flow-answer-text', rep.mode === 'abstencion'
        ? 'La corrida aún no se ha cerrado; no se publican afirmaciones.'
        : 'La respuesta solo se publica si la evidencia alcanza.');
    }

    const labels = [...used].map((branch) => TOOL_LABEL[branch]);
    ['banxico', 'wdi'].forEach((branch) => {
      setText(`flow-return-${branch}-label`, used.has(branch)
        ? branchCopy(state.current.result, branch).return
        : 'No consultada');
    });
    setText('flow-tool-title', labels.length ? labels.join(' + ') : 'Ninguna todavía');
    setText('flow-tool-text', currentBranch
      ? branchCopy(state.current.result, currentBranch).request
      : (labels.length ? 'Lecturas de solo lectura registradas.' : 'El modelo aún no ha solicitado una lectura.'));
    setText('flow-result-title', used.size > 1 ? 'Evidencia de dos fuentes' : used.size === 1 ? `Evidencia de ${BRANCH_NAME[[...used][0]]}` : 'Pendiente de retorno');
    setText('flow-result-text', used.size
      ? [...used].map((branch) => branchCopy(state.current.result, branch).return).join(' · ')
      : 'El resumen vuelve al modelo; no se muestran prompts ni filas crudas.');
    renderEvidence(used, currentStep && currentStep.route.startsWith('return-'));
    setControls();
    updateEventStates(position);
  }

  function stopPlayback() {
    const rep = state.reproduction;
    if (rep.timer) window.clearInterval(rep.timer);
    rep.timer = null;
    rep.playing = false;
    setControls();
  }

  function advanceReproduction() {
    const rep = state.reproduction;
    if (!rep.steps.length) return;
    if (rep.index >= rep.steps.length - 1) {
      stopPlayback();
      return;
    }
    applyReproduction(rep.index + 1);
  }

  function playReproduction() {
    const rep = state.reproduction;
    if (!rep.steps.length) return;
    if (rep.playing) return;
    if (rep.index >= rep.steps.length - 1) applyReproduction(-1);
    rep.playing = true;
    setControls();
    rep.timer = window.setInterval(() => {
      if (rep.index >= rep.steps.length - 1) {
        stopPlayback();
        return;
      }
      advanceReproduction();
    }, 900);
  }

  function stepReproduction() {
    stopPlayback();
    advanceReproduction();
  }

  function resetReproduction() {
    stopPlayback();
    applyReproduction(-1);
  }

  function renderFlow(result, mode, local) {
    const flow = (result && result.flow) || {};
    const tools = Array.isArray(result && result.herramientas_usadas) ? result.herramientas_usadas : [];
    const calls = Number(result && result.llamadas_herramientas || tools.length || 0);
    const steps = Number(result && result.pasos || 0);
    const question = String(result && result.pregunta || state.current && state.current.pregunta || '');
    const branches = {
      banxico: branchCopy(result, 'banxico'),
      wdi: branchCopy(result, 'wdi')
    };
    setText('flow-request-banxico-label', branches.banxico.request);
    setText('flow-return-banxico-label', 'No consultada');
    setText('flow-request-wdi-label', branches.wdi.request);
    setText('flow-return-wdi-label', 'No consultada');
    setText('flow-input-title', 'Pregunta validada');
    setText('flow-input-text', question || 'La pregunta se normaliza antes de reservar cuota.');
    setText('flow-llm-title', local ? 'Modelo analista · simulación' : 'Modelo analista');
    setText('flow-llm-text', flow.llm || (tools.length ? `Elige ${tools.map((tool) => TOOL_LABEL[branchForTool(tool)] || tool).join(' + ')}.` : 'Decide si la evidencia alcanza.'));
    setText('flow-tool-title', 'Ninguna todavía');
    setText('flow-tool-text', flow.tool || 'El modelo aún no ha solicitado una lectura.');
    setText('flow-result-title', 'Pendiente de retorno');
    setText('flow-result-text', flow.result || 'El resultado vuelve al modelo para decidir el siguiente paso.');
    setText('flow-validation-text', flow.validation || 'Nombre, argumentos, límites, citas y filas.');
    setText('flow-answer-title', mode === 'abstencion' ? 'Abstención' : 'Respuesta publicada');
    setText('flow-answer-text', flow.answer || (mode === 'abstencion' ? 'No hay afirmaciones que mostrar.' : `${claimsOf(result, 'documental').length} citas · ${claimsOf(result, 'numerico').length} cifras`));
    setText('flow-next-title', flow.llm || 'Pendiente de decisión');
    setText('flow-next-text', flow.next || 'El resultado cambia el paso siguiente o cierra la corrida.');
    setText('flow-meta', `${steps || '—'} pasos · ${calls} herramienta(s) · ${Number(result && result.llamadas_modelo || 0)} llamada(s) al modelo · 0 escrituras`);
    setText('flow-sub', local
      ? 'Reproducción local de una corrida simulada. No se llamó a ningún proveedor.'
      : 'Reproducción de la corrida entregada por la API al finalizar; no es streaming.');
    setHidden('reproduction-label', false);
    setHidden('flow-sim-label', !local);
    state.reproduction = {
      steps: buildSteps(result, mode),
      index: -1,
      timer: null,
      playing: false,
      mode,
      finalNext: flow.next || ''
    };
    applyReproduction(state.reproduction.steps.length - 1);
  }

  function renderEvents(result, mode) {
    const host = $('flow-events');
    if (!host) return;
    const raw = Array.isArray(result && result.eventos) ? result.eventos : [];
    const events = raw.filter((event) => String(event.tipo || event.kind) !== 'seleccion');
    if (!events.length) {
      host.innerHTML = mode === 'error' || mode === 'cuota'
        ? '<li class="flow-event" data-kind="error"><b>Error</b>La API no devolvió eventos de la corrida.</li>'
        : '<li class="flow-event-idle">La corrida no devolvió eventos observables.</li>';
      return;
    }
    host.innerHTML = events.map((event, index) => {
      const kind = String(event.tipo || event.kind || 'evento');
      const text = eventText(event);
      return `<li class="flow-event" data-step="${index}" data-kind="${escapeHtml(kind)}"><b>${escapeHtml(STEP_LABEL[kind] || kind)}</b>${escapeHtml(text)}</li>`;
    }).join('');
    updateEventStates(state.reproduction.index);
  }

  function renderFlowError(mode, message) {
    stopPlayback();
    state.reproduction.steps = [];
    state.reproduction.index = -1;
    state.reproduction.mode = mode;
    resetFlowVisuals();
    ['flow-llm', 'flow-evidence', 'flow-validation', 'flow-answer'].forEach((id) => setNodeState(id, 'error'));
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
    setHidden('flow-sim-label', true);
    setText('flow-progress', 'Sin corrida');
    const host = $('flow-events');
    if (host) {
      host.innerHTML = `<li class="flow-event" data-kind="error"><b>${mode === 'cuota' ? 'Cuota' : 'Error'}</b>${escapeHtml(message)}</li>`;
    }
    setText('flow-meta', 'sin corrida · 0 escrituras');
    setText('flow-sub', 'La API no entregó una traza: no hay una corrida que reproducir.');
    setControls();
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
      caso: opts.caso || null,
      result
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
    renderFlowError(mode, message);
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
    const play = $('flow-play');
    const pause = $('flow-pause');
    const step = $('flow-step');
    const reset = $('flow-reset');
    if (play) play.addEventListener('click', playReproduction);
    if (pause) pause.addEventListener('click', stopPlayback);
    if (step) step.addEventListener('click', stepReproduction);
    if (reset) reset.addEventListener('click', resetReproduction);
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
