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
      mode: 'idle',
      local: false,
      arrived: true,
      progress: 1,
      raf: null,
      holdTimer: null,
      lastTime: 0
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
  const WIRE_IDS = ['input', 'request-banxico', 'return-banxico', 'request-wdi', 'return-wdi', 'validation', 'outcome'];
  const TOOL_STATE_LABEL = {
    idle: 'En espera',
    available: 'Disponible',
    selected: 'Solicitada',
    done: 'Con evidencia',
    error: 'Error'
  };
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

  function branchReceived(result, branch) {
    const explicit = result && result.flow && result.flow.branches && result.flow.branches[branch];
    if (explicit && explicit.received) return explicit.received;
    if (branch === 'banxico') {
      const claim = claimsOf(result, 'documental')[0];
      if (!claim) return 'Sin coincidencias';
      const date = claim.source && claim.source.date ? ` · ${String(claim.source.date).slice(0, 7)}` : '';
      return `Fragmento de Banxico${date}`;
    }
    const claim = claimsOf(result, 'numerico')[0];
    if (!claim) return 'Sin filas';
    return `${claim.indicator || 'Indicador'} ${claim.year}: ${formatValue(claim.value)} ${claim.unit || ''}`.trim();
  }

  function shortDetail(kind, branch) {
    if (kind === 'herramienta') return branch === 'wdi'
      ? 'Pide la serie anual de WDI.'
      : 'Pide el fragmento de Banxico.';
    if (kind === 'resultado') return branch === 'wdi'
      ? 'La cifra entra al modelo.'
      : 'El fragmento entra al modelo.';
    if (kind === 'validacion') return 'Contrasta cita y cifra con su fuente.';
    if (kind === 'respuesta') return 'Cierra la corrida.';
    if (kind === 'parada') return 'Se abstiene sin afirmaciones.';
    if (kind === 'modelo') return 'Elige la siguiente fuente.';
    return 'Evento registrado en la corrida.';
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
      const detail = kind === 'entrada'
        ? 'La pregunta entra al modelo.'
        : kind === 'herramienta' && copy
          ? copy.request
          : kind === 'resultado' && copy
            ? branchReceived(result, branch)
            : shortDetail(kind, branch);
      return {
        kind,
        route,
        branch,
        label: STEP_LABEL[kind] || kind,
        detail,
        eventText: eventText(event)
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

    function setNodeState(id, stateName) {
    const node = $(id);
    if (node) node.dataset.state = stateName;
  }

  function setWireState(wire, stateName) {
    const canvas = $('flow-canvas');
    if (canvas) {
      const path = canvas.querySelector(`[data-wire="${wire}"]`);
      if (path) path.dataset.state = stateName;
    }
  }

  function shortWireData(detail) {
    const match = String(detail || '').match(/\d+(?:\.\d+)?\s*%/);
    return match ? match[0].replace(/\s+/g, '') : String(detail || '').slice(0, 12);
  }

  function setWireLabel(wire, title, detail) {
    const label = $(`flow-wire-${wire}`);
    if (!label) return;
    if (String(wire).startsWith('request-')) {
      label.textContent = 'Solicitud';
      label.removeAttribute('hidden');
    } else if (String(wire).startsWith('return-')) {
      const value = detail ? shortWireData(detail) : '';
      label.textContent = value || '—';
      if (value) label.removeAttribute('hidden');
      else label.setAttribute('hidden', '');
    }
  }

  function defaultWireLabels() {
    setWireLabel('request-banxico', 'Solicitud', 'Banxico');
    setWireLabel('request-wdi', 'Solicitud', 'WDI');
    const ban = $('flow-wire-return-banxico');
    const wdi = $('flow-wire-return-wdi');
    if (ban) { ban.textContent = '—'; ban.setAttribute('hidden', ''); }
    if (wdi) { wdi.textContent = '—'; wdi.setAttribute('hidden', ''); }
  }

  function resetFlowVisuals() {
    clearTrace();
    ['flow-input', 'flow-llm', 'flow-validation', 'flow-answer'].forEach((id) => setNodeState(id, 'idle'));
    ['flow-tool-banxico', 'flow-tool-wdi'].forEach((id) => {
      setNodeState(id, 'idle');
      setText(`${id}-state`, TOOL_STATE_LABEL.idle);
    });
    WIRE_IDS.forEach((wire) => setWireState(wire, 'idle'));
    defaultWireLabels();
    setText('flow-llm-state', 'En espera');
    setText('flow-validation-text', 'Validación');
    setText('flow-answer-title', 'Pendiente');
    setText('flow-answer-text', 'La respuesta aparece al cerrar la corrida.');
    setText('flow-answer-text-2', '');
    setText('flow-evidence-banxico-text', '—');
    setText('flow-evidence-wdi-text', '—');
    setNodeState('flow-evidence-banxico', 'idle');
    setNodeState('flow-evidence-wdi', 'idle');
    const provenance = $('flow-provenance');
    if (provenance) {
      provenance.innerHTML = '';
      provenance.hidden = true;
    }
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
    if (pause) pause.disabled = !(rep.playing || (!rep.arrived && rep.raf));
    if (step) step.disabled = !has || (rep.index >= last && rep.arrived);
    if (reset) reset.disabled = !has;
    const progress = $('flow-progress');
    if (progress) {
      if (!has) progress.textContent = 'Sin corrida';
      else if (rep.index < 0) progress.textContent = `Paso 0 de ${rep.steps.length} · Sin iniciar`;
      else progress.textContent = `Paso ${rep.index + 1} de ${rep.steps.length} · ${rep.steps[rep.index].label}${rep.arrived ? '' : ' · en tránsito'}`;
    }
  }

  function renderEvidence(branches, activeBranch) {
    ['banxico', 'wdi'].forEach((branch) => {
      const used = branches.has(branch);
      const active = activeBranch === branch;
      setNodeState(`flow-evidence-${branch}`, active ? 'active' : used ? 'done' : 'idle');
      setText(`flow-evidence-${branch}-text`, used ? branchReceived(state.current.result, branch) : '—');
    });
    if (activeBranch) {
      setText('flow-llm-state', `Recibe ${BRANCH_NAME[activeBranch]}`);
    } else if (branches.size) {
      setText('flow-llm-state', 'Elige fuente');
    }
  }

  /* --------------------------------------------------------- conector SVG */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const wireNodes = new Map();
  const wirePoints = new Map();
  let wireFrame = 0;

  function initWireNodes() {
    wireNodes.clear();
    WIRE_IDS.forEach((id) => {
      const path = $(`wire-${id}`);
      if (path) wireNodes.set(id, { path });
    });
  }

  function boxOf(id) {
    const canvas = $('flow-canvas');
    const node = $(id);
    if (!canvas || !node) return null;
    const host = canvas.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    return {
      left: rect.left - host.left,
      top: rect.top - host.top,
      right: rect.right - host.left,
      bottom: rect.bottom - host.top,
      width: rect.width,
      height: rect.height,
      cx: rect.left - host.left + rect.width / 2
    };
  }

  function wireNode(id) {
    if (wireNodes.has(id)) return wireNodes.get(id);
    const svg = $('flow-wires');
    if (!svg) return null;
    const group = document.createElementNS(SVG_NS, 'g');
    group.setAttribute('class', 'flow-wire-group');
    group.dataset.wire = id;
    group.dataset.state = 'idle';
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', 'flow-wire');
    const arrow = document.createElementNS(SVG_NS, 'path');
    arrow.setAttribute('class', 'flow-wire-arrow');
    group.append(path, arrow);
    svg.appendChild(group);
    const entry = { group, path, arrow };
    wireNodes.set(id, entry);
    return entry;
  }

  function pathData(points) {
    return points.map((point, index) => `${index ? 'L' : 'M'}${point[0].toFixed(1)},${point[1].toFixed(1)}`).join(' ');
  }

  function arrowData(from, to) {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = Math.hypot(dx, dy) || 1;
    const ux = dx / length;
    const uy = dy / length;
    const size = 9;
    const half = 5;
    const baseX = to[0] - ux * size;
    const baseY = to[1] - uy * size;
    const px = -uy;
    const py = ux;
    return `M${to[0].toFixed(1)},${to[1].toFixed(1)} L${(baseX + px * half).toFixed(1)},${(baseY + py * half).toFixed(1)} L${(baseX - px * half).toFixed(1)},${(baseY - py * half).toFixed(1)} Z`;
  }

  function setWireGeometry(id, points) {
    const entry = wireNode(id);
    if (!entry || points.length < 2) return;
    wirePoints.set(id, points.map((point) => [point[0], point[1]]));
    entry.path.setAttribute('d', pathData(points));
    const last = points[points.length - 1];
    const previous = points[points.length - 2];
    entry.arrow.setAttribute('d', arrowData(previous, last));
  }

  function placeLabel(wire, x, y) {
    const canvas = $('flow-canvas');
    const label = $(`flow-wire-${wire}`);
    if (!canvas || !label) return;
    label.hidden = false;
    const width = label.offsetWidth || 96;
    const height = label.offsetHeight || 28;
    const maxX = canvas.clientWidth - width / 2 - 6;
    const minX = width / 2 + 6;
    const clampedX = Math.min(Math.max(x, minX), Math.max(minX, maxX));
    const clampedY = Math.max(height / 2 + 6, Math.min(y, canvas.clientHeight - height / 2 - 6));
    label.style.left = `${clampedX}px`;
    label.style.top = `${clampedY}px`;
    label.style.visibility = 'visible';
    label.hidden = false;
  }

  function drawSideBranch(branch, core, tool, isLeft) {
    const edge = isLeft ? [tool.right, core.left] : [core.right, tool.left];
    const span = edge[1] - edge[0];
    const requestLane = edge[0] + span * 0.40;
    const returnLane = edge[0] + span * 0.70;
    const requestStart = core.top + core.height * 0.30;
    const requestEnd = tool.top + Math.min(tool.height * 0.38, 46);
    const returnStart = tool.top + Math.min(tool.height * 0.72, 78);
    const returnEnd = core.top + core.height * 0.64;
    const request = isLeft
      ? [[core.left, requestStart], [requestLane, requestStart], [requestLane, requestEnd], [tool.right, requestEnd]]
      : [[core.right, requestStart], [requestLane, requestStart], [requestLane, requestEnd], [tool.left, requestEnd]];
    const back = isLeft
      ? [[tool.right, returnStart], [returnLane, returnStart], [returnLane, returnEnd], [core.left, returnEnd]]
      : [[tool.left, returnStart], [returnLane, returnStart], [returnLane, returnEnd], [core.right, returnEnd]];
    setWireGeometry(`request-${branch}`, request);
    setWireGeometry(`return-${branch}`, back);
    placeLabel(`request-${branch}`, requestLane, (requestStart + requestEnd) / 2);
    placeLabel(`return-${branch}`, returnLane, (returnStart + returnEnd) / 2);
  }

  function drawWires() {
    const canvas = $('flow-canvas');
    const svg = $('flow-wires');
    if (!canvas || !svg) return;
    const core = boxOf('flow-llm');
    const banxico = boxOf('flow-tool-banxico');
    const wdi = boxOf('flow-tool-wdi');
    const input = boxOf('flow-input');
    const validation = boxOf('flow-validation');
    const answer = boxOf('flow-answer');
    if (!core || !banxico || !wdi || !input || !validation || !answer) return;
    if (canvas.clientWidth < 10 || canvas.clientHeight < 10) return;
    svg.setAttribute('viewBox', `0 0 ${canvas.clientWidth} ${canvas.clientHeight}`);
    svg.setAttribute('width', String(canvas.clientWidth));
    svg.setAttribute('height', String(canvas.clientHeight));

    const sameRow = Math.abs(banxico.top - wdi.top) <= 6;
    const sideBySide = sameRow && banxico.right < core.left && core.right < wdi.left;
    const stacked = wdi.top > banxico.bottom + 8;
    const inputStart = input.bottom;
    const inputEnd = core.top;
    const inputPath = Math.abs(input.cx - core.cx) < 2
      ? [[core.cx, inputStart], [core.cx, inputEnd]]
      : [[input.cx, inputStart], [input.cx, inputEnd - 26], [core.cx, inputEnd - 26], [core.cx, inputEnd]];
    setWireGeometry('input', inputPath);
    placeLabel('input', core.cx, (inputStart + inputEnd) / 2);

    if (sideBySide) {
      drawSideBranch('banxico', core, banxico, true);
      drawSideBranch('wdi', core, wdi, false);
      const closeY = validation.top - 22;
      setWireGeometry('validation', [
        [core.cx, core.bottom], [core.cx, closeY], [validation.cx, closeY], [validation.cx, validation.top]
      ]);
      placeLabel('validation', validation.cx, closeY - 16);
    } else if (stacked) {
      const requestY = banxico.top - 26;
      const returnY = banxico.top - 64;
      const requestStart = core.left + core.width * 0.30;
      const requestEnd = banxico.left + banxico.width * 0.34;
      setWireGeometry('request-banxico', [
        [requestStart, core.bottom], [requestStart, requestY], [requestEnd, requestY], [requestEnd, banxico.top]
      ]);
      const returnStart = banxico.left + banxico.width * 0.66;
      const returnEnd = core.left + core.width * 0.44;
      setWireGeometry('return-banxico', [
        [returnStart, banxico.top], [returnStart, returnY], [returnEnd, returnY], [returnEnd, core.bottom]
      ]);
      placeLabel('request-banxico', requestStart - 55, core.bottom + 18);
      placeLabel('return-banxico', returnStart, banxico.top - 18);

      const laneRequest = canvas.clientWidth - 22;
      const laneValidation = canvas.clientWidth - 36;
      const laneReturn = 22;
      const wdiRequestY = wdi.top - 20;
      const wdiRequestStart = core.right - 8;
      const wdiRequestEnd = wdi.left + wdi.width * 0.66;
      setWireGeometry('request-wdi', [
        [wdiRequestStart, core.bottom], [wdiRequestStart, wdiRequestY], [wdiRequestEnd, wdiRequestY], [wdiRequestEnd, wdi.top]
      ]);
      const wdiReturnY = wdi.top - 58;
      const wdiReturnStart = wdi.left + wdi.width * 0.34;
      const wdiReturnEnd = core.left + core.width * 0.40;
      setWireGeometry('return-wdi', [
        [wdiReturnStart, wdi.top], [wdiReturnStart, wdiReturnY], [laneReturn, wdiReturnY],
        [laneReturn, core.bottom + 24], [wdiReturnEnd, core.bottom + 24], [wdiReturnEnd, core.bottom]
      ]);
      placeLabel('request-wdi', (laneRequest + wdiRequestEnd) / 2, wdi.top - 34);
      placeLabel('return-wdi', (laneReturn + wdiReturnStart) / 2, wdiReturnY - 16);

      const validationStart = core.right - 14;
      const validationY = validation.top - 22;
      setWireGeometry('validation', [
        [validationStart, core.bottom], [laneValidation, core.bottom + 18],
        [laneValidation, validationY], [validation.cx, validationY], [validation.cx, validation.top]
      ]);
      placeLabel('validation', validation.cx, validationY - 16);
    } else {
      const requestY = banxico.top - 30;
      const returnY = banxico.top - 78;
      const requestStart = core.left + core.width * 0.30;
      const requestEnd = banxico.left + banxico.width * 0.34;
      setWireGeometry('request-banxico', [
        [requestStart, core.bottom], [requestStart, requestY], [requestEnd, requestY], [requestEnd, banxico.top]
      ]);
      const returnStart = banxico.left + banxico.width * 0.66;
      const returnEnd = core.left + core.width * 0.44;
      setWireGeometry('return-banxico', [
        [returnStart, banxico.top], [returnStart, returnY], [returnEnd, returnY], [returnEnd, core.bottom]
      ]);
      placeLabel('request-banxico', requestStart - 55, core.bottom + 18);
      placeLabel('return-banxico', returnStart, banxico.top - 18);

      const wdiRequestStart = core.left + core.width * 0.70;
      const wdiRequestEnd = wdi.left + wdi.width * 0.66;
      setWireGeometry('request-wdi', [
        [wdiRequestStart, core.bottom], [wdiRequestStart, requestY], [wdiRequestEnd, requestY], [wdiRequestEnd, wdi.top]
      ]);
      const wdiReturnStart = wdi.left + wdi.width * 0.34;
      const wdiReturnEnd = core.left + core.width * 0.56;
      setWireGeometry('return-wdi', [
        [wdiReturnStart, wdi.top], [wdiReturnStart, returnY], [wdiReturnEnd, returnY], [wdiReturnEnd, core.bottom]
      ]);
      placeLabel('request-wdi', wdiRequestStart - 55, core.bottom + 18);
      placeLabel('return-wdi', wdiReturnStart, wdi.top - 18);

      const closeY = validation.top - 20;
      setWireGeometry('validation', [[core.cx, core.bottom], [core.cx, closeY]]);
      placeLabel('validation', core.cx, closeY - 16);
    }

    if (Math.abs(validation.top - answer.top) <= 8 && validation.right < answer.left) {
      const midY = validation.top + Math.min(validation.height, answer.height) / 2;
      setWireGeometry('outcome', [[validation.right, midY], [answer.left, midY]]);
      placeLabel('outcome', (validation.right + answer.left) / 2, midY - 18);
    } else {
      setWireGeometry('outcome', [[validation.cx, validation.bottom], [answer.cx, answer.top]]);
      placeLabel('outcome', validation.cx, (validation.bottom + answer.top) / 2);
    }
  }

  function scheduleWires() {
    if (wireFrame) window.cancelAnimationFrame(wireFrame);
    wireFrame = window.requestAnimationFrame(() => {
      wireFrame = 0;
      drawWires();
    });
  }

  function traceLayer() {
    const svg = $('flow-wires');
    if (!svg) return null;
    let layer = $('flow-trace-layer');
    if (!layer) {
      layer = document.createElementNS(SVG_NS, 'g');
      layer.id = 'flow-trace-layer';
      layer.setAttribute('aria-hidden', 'true');
      svg.appendChild(layer);
    }
    return layer;
  }

  function clearTrace() {
    const canvas = $('flow-canvas');
    if (canvas) canvas.removeAttribute('data-trace');
    const layer = $('flow-trace-layer');
    if (layer) layer.replaceChildren();
    document.querySelectorAll('[data-trace-claim]').forEach((node) => node.setAttribute('aria-pressed', 'false'));
    const provenance = $('flow-provenance');
    if (provenance) provenance.removeAttribute('data-trace');
    ['documental-panel', 'numeric-panel'].forEach((id) => {
      const panel = $(id);
      if (panel) panel.removeAttribute('data-dim');
    });
    const panel = $('flow-source-panel');
    if (panel) panel.hidden = true;
  }

  function sourceDetailHtml(branch) {
    const result = state.current && state.current.result;
    if (!result) return '<p>No hay una corrida para rastrear.</p>';
    if (branch === 'banxico') {
      const claim = claimsOf(result, 'documental')[0];
      if (!claim) return '<p>Esta corrida no tiene una cita documental de Banxico.</p>';
      const source = claim.source || {};
      const link = safeUrl(source.url)
        ? `<a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">Abrir documento ↗</a>`
        : 'Sin enlace del documento.';
      return `<p><b>Banxico · ${escapeHtml(claim.heading || 'Evidencia documental')}</b></p>
        <blockquote>“${escapeHtml(claim.quote)}”</blockquote>
        <p><code>${escapeHtml(claim.chunk_id)}</code> · ${escapeHtml(source.title || 'Fuente')}${source.date ? ` · ${escapeHtml(source.date)}` : ''}</p>
        <p>${link}</p>`;
    }
    const claim = claimsOf(result, 'numerico')[0];
    if (!claim) return '<p>Esta corrida no tiene una cifra WDI.</p>';
    const source = claim.source || {};
    const link = safeUrl(source.url)
      ? `<a href="${escapeHtml(source.url)}" target="_blank" rel="noopener noreferrer">Abrir fuente ↗</a>`
      : 'Sin enlace de la fuente.';
    return `<p><b>Banco Mundial · WDI</b></p>
      <dl>
        <dt>Indicador</dt><dd>${escapeHtml(claim.indicator || claim.indicator_code || 'Indicador')} <code>${escapeHtml(claim.indicator_code || '')}</code></dd>
        <dt>País</dt><dd>México</dd>
        <dt>Año</dt><dd>${escapeHtml(claim.year)}</dd>
        <dt>Valor</dt><dd>${escapeHtml(formatValue(claim.value))} ${escapeHtml(claim.unit || '')}</dd>
        <dt>Fuente</dt><dd>${escapeHtml(source.title || 'Base WDI del Banco Mundial')}</dd>
      </dl>
      <p>${link}</p>`;
  }

  function drawTrace(branch) {
    const layer = traceLayer();
    if (!layer) return;
    layer.replaceChildren();
    const core = boxOf('flow-llm');
    const validation = boxOf('flow-validation');
    const answer = boxOf('flow-answer');
    if (!core || !validation || !answer) return;
    const back = wirePoints.get(`return-${branch}`);
    if (!back || back.length < 2) return;
    const points = [
      [answer.cx, answer.top],
      [validation.cx, validation.top],
      [validation.cx, core.bottom],
      ...back.slice().reverse()
    ];
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData(points));
    path.setAttribute('class', 'flow-trace-path');
    const arrow = document.createElementNS(SVG_NS, 'path');
    arrow.setAttribute('d', arrowData(points[points.length - 2], points[points.length - 1]));
    arrow.setAttribute('class', 'flow-trace-arrow');
    layer.append(path, arrow);
  }

  function traceBranch(branch) {
    const canvas = $('flow-canvas');
    if (!canvas) return;
    if (canvas.dataset.trace === branch) {
      clearTrace();
      return;
    }
    const has = branch === 'banxico' ? claimsOf(state.current && state.current.result, 'documental').length : claimsOf(state.current && state.current.result, 'numerico').length;
    if (!has) return;
    canvas.dataset.trace = branch;
    document.querySelectorAll('[data-trace-claim]').forEach((node) => {
      node.setAttribute('aria-pressed', String(node.getAttribute('data-trace-claim') === branch));
    });
    const provenance = $('flow-provenance');
    if (provenance) provenance.dataset.trace = branch;
    ['documental-panel', 'numeric-panel'].forEach((id) => {
      const panel = $(id);
      if (panel) panel.dataset.dim = String((id === 'documental-panel') !== (branch === 'banxico'));
    });
    const panel = $('flow-source-panel');
    const detail = $('flow-source-detail');
    if (panel && detail) {
      setText('flow-source-title', `Procedencia · ${BRANCH_NAME[branch]}`);
      detail.innerHTML = sourceDetailHtml(branch);
      panel.hidden = false;
      if (typeof panel.scrollIntoView === 'function') {
        panel.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      }
    }
  }

  function applyReproduction(index, options) {
    const rep = state.reproduction;
    if (!rep.steps.length) return;
    const arrived = !options || options.arrived !== false;
    const last = rep.steps.length - 1;
    const position = Math.max(-1, Math.min(index, last));
    rep.index = position;
    resetFlowVisuals();
    const used = new Set();
    const requested = new Set();

    for (let i = 0; i < position; i += 1) {
      const step = rep.steps[i];
      if (step.route === 'input') {
        setNodeState('flow-input', 'done');
        setWireState('input', 'done');
      }
      if (step.route === 'llm') setNodeState('flow-llm', 'done');
      if (step.route.startsWith('request-')) {
        setWireState(step.route, 'done');
        if (step.branch) requested.add(step.branch);
      }
      if (step.route.startsWith('return-')) {
        setWireState(step.route, 'done');
        if (step.branch) used.add(step.branch);
        setNodeState('flow-llm', 'done');
      }
      if (step.route === 'validation') {
        setNodeState('flow-validation', 'done');
        setWireState('validation', 'done');
      }
      if (step.route === 'outcome') {
        setNodeState('flow-answer', rep.mode === 'abstencion' ? 'abstain' : 'done');
        setWireState('outcome', 'done');
      }
    }

    const currentStep = position >= 0 ? rep.steps[position] : null;
    const currentBranch = currentStep && currentStep.branch ? currentStep.branch : null;
    if (arrived && currentStep && currentStep.route.startsWith('return-') && currentBranch) used.add(currentBranch);
    if (currentStep && currentStep.route.startsWith('request-') && currentBranch) requested.add(currentBranch);

    if (currentStep && arrived) {
      if (currentStep.route === 'input') {
        setNodeState('flow-input', 'active');
        setNodeState('flow-llm', 'active');
        setWireState('input', 'active');
      }
      if (currentStep.route === 'llm') setNodeState('flow-llm', 'active');
      if (currentStep.route.startsWith('request-')) {
        setWireState(currentStep.route, 'active');
        if (currentBranch) setNodeState(`flow-tool-${currentBranch}`, 'selected');
      }
      if (currentStep.route.startsWith('return-')) {
        setWireState(currentStep.route, 'active');
        setNodeState('flow-llm', 'active');
        if (currentBranch) setNodeState(`flow-tool-${currentBranch}`, 'done');
      }
      if (currentStep.route === 'validation') {
        setNodeState('flow-validation', 'active');
        setWireState('validation', 'active');
      }
      if (currentStep.route === 'outcome') {
        setNodeState('flow-answer', rep.mode === 'abstencion' ? 'abstain' : 'done');
        setWireState('outcome', 'active');
      }

    } else if (currentStep) {
      if (currentStep.route === 'input' || currentStep.route.startsWith('request-')) {
        setNodeState('flow-llm', 'active');
        setWireState(currentStep.route, 'active');
        if (currentStep.route === 'input') setNodeState('flow-input', 'active');
      }
      if (currentStep.route.startsWith('return-')) {
        setWireState(currentStep.route, 'active');
        if (currentBranch) setNodeState(`flow-tool-${currentBranch}`, 'done');
      }
      if (currentStep.route === 'validation') {
        setNodeState('flow-llm', 'active');
        setWireState('validation', 'active');
      }
      if (currentStep.route === 'outcome') {
        setNodeState('flow-validation', 'active');
        setWireState('outcome', 'active');
      }

    }

    if (arrived && position === last) {
      setNodeState('flow-answer', rep.mode === 'abstencion' ? 'abstain' : 'done');
      setNodeState('flow-validation', 'done');
      setWireState('validation', 'done');
      setWireState('outcome', 'done');
    }

    ['banxico', 'wdi'].forEach((branch) => {
      const tool = $(`flow-tool-${branch}`);
      let stateName = 'idle';
      if (used.has(branch)) stateName = 'done';
      else if (arrived && currentBranch === branch && currentStep && currentStep.route.startsWith('request-')) stateName = 'selected';
      else if (!arrived && currentBranch === branch && currentStep && currentStep.route.startsWith('return-')) stateName = 'done';
      else if (used.size > 0) stateName = 'available';
      if (tool) tool.dataset.state = stateName;
      setText(`flow-tool-${branch}-state`, TOOL_STATE_LABEL[stateName] || TOOL_STATE_LABEL.idle);
    });

    renderEvidence(used, arrived && currentStep && currentStep.route.startsWith('return-') ? currentBranch : null);

    WIRE_IDS.forEach((wire) => {
      if (wire === 'request-banxico' || wire === 'request-wdi' || wire === 'return-banxico' || wire === 'return-wdi') {
        const branch = wire.split('-')[1];
        const enTransito = !arrived && currentBranch === branch && currentStep && currentStep.route === wire;
        if (wire.startsWith('request-')) {
          setWireLabel(wire, 'Solicitud', BRANCH_NAME[branch]);
        } else if (enTransito) {
          setWireLabel(wire, 'En tránsito', 'En tránsito');
        } else {
          setWireLabel(wire, used.has(branch) ? 'Recibido' : 'Sin retorno',
            used.has(branch) ? branchReceived(state.current.result, branch) : '');
        }
      }
    });

    if (arrived && position === last) {
      const result = state.current && state.current.result;
      if (rep.mode === 'abstencion') {
        setText('flow-answer-title', 'Abstención');
        setAnswer(result && result.answer
          ? result.answer
          : 'No se publican afirmaciones: la evidencia no alcanzó.');
      } else {
        setText('flow-answer-title', rep.local ? 'Respuesta de la simulación' : 'Respuesta publicada');
        setAnswer(result && result.answer
          ? result.answer
          : 'La corrida cerró con la evidencia recibida.');
      }
      const provenance = $('flow-provenance');
      if (provenance) {
        if (rep.mode === 'abstencion') {
          provenance.innerHTML = '';
          provenance.hidden = true;
        } else {
          provenance.innerHTML = [...used].map((branch) => `<button class="flow-prov flow-prov-trace" type="button" data-trace-claim="${branch}" aria-pressed="false"><b>${escapeHtml(BRANCH_NAME[branch])}</b><span>${escapeHtml(branchReceived(result, branch))}</span></button>`).join('');
          provenance.hidden = used.size === 0;
        }
      }

    } else {
      setText('flow-answer-title', 'Pendiente');
      setAnswer(rep.mode === 'abstencion'
        ? 'La corrida aún no se ha cerrado.'
        : 'La respuesta aparece al cerrar la corrida.');
      const provenance = $('flow-provenance');
      if (provenance) {
        provenance.innerHTML = '';
        provenance.hidden = true;
      }
    }

    let estado = 'En espera';
    if (currentStep) {
      const branchName = currentBranch ? BRANCH_NAME[currentBranch] : '';
      if (currentStep.route === 'input') estado = 'Recibe';
      else if (currentStep.route === 'llm') estado = 'Decide';
      else if (currentStep.route.startsWith('request-')) estado = `Solicita ${branchName}`;
      else if (currentStep.route.startsWith('return-')) estado = arrived ? `Recibe ${branchName}` : `Espera ${branchName}`;
      else if (currentStep.route === 'validation') estado = 'Valida';
      else if (currentStep.route === 'outcome') estado = 'Cierra';
    }
    if (arrived && position === last && rep.mode === 'abstencion') estado = 'Se abstiene';
    setText('flow-llm-state', estado);

    setControls();
    updateEventStates(position);
  }

  function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function routeColor(route) {
    if (route === 'input' || String(route).startsWith('request-')) return 'blue';
    if (String(route).startsWith('return-')) return 'green';
    if (route === 'validation') return 'amber';
    return 'accent';
  }

  function durationFor(step) {
    if (!step) return 500;
    if (step.route.startsWith('return-')) return 1500;
    if (step.route.startsWith('request-')) return 1200;
    if (step.route === 'validation') return 1000;
    if (step.route === 'outcome') return 900;
    if (step.route === 'input') return 700;
    return 500;
  }

  function holdFor(step) {
    if (!step) return 700;
    if (step.route.startsWith('return-')) return 2200;
    if (step.route === 'validation' || step.route === 'outcome') return 1300;
    return 750;
  }

  function pulseLayer() {
    const svg = $('flow-svg') || $('flow-wires');
    if (!svg) return null;
    let layer = $('flow-pulse-layer');
    if (!layer) {
      layer = document.createElementNS(SVG_NS, 'g');
      layer.id = 'flow-pulse-layer';
      layer.setAttribute('aria-hidden', 'true');
      svg.appendChild(layer);
    }
    return layer;
  }

  function clearPulse() {
    const layer = $('flow-pulse-layer');
    if (layer) layer.replaceChildren();
  }

  function paintPulse(route, progress) {
    clearPulse();
    if (!route || progress >= 1) return;
    const entry = wireNodes.get(route);
    const layer = pulseLayer();
    if (!entry || !layer) return;
    const path = entry.path;
    const length = path.getTotalLength();
    if (!length) return;
    const color = routeColor(route);
    const trail = document.createElementNS(SVG_NS, 'path');
    trail.setAttribute('d', path.getAttribute('d'));
    trail.setAttribute('class', `flow-trail ${color}`);
    trail.setAttribute('stroke-dasharray', `${(length * progress).toFixed(1)} ${length.toFixed(1)}`);
    const point = path.getPointAtLength(length * progress);
    const dot = document.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('cx', point.x.toFixed(1));
    dot.setAttribute('cy', point.y.toFixed(1));
    dot.setAttribute('r', '6.5');
    dot.setAttribute('class', `flow-pulse-dot ${color}`);
    layer.append(trail, dot);
  }

  function cancelAnimation() {
    const rep = state.reproduction;
    if (rep.raf) window.cancelAnimationFrame(rep.raf);
    if (rep.holdTimer) window.clearTimeout(rep.holdTimer);
    rep.raf = null;
    rep.holdTimer = null;
  }

  function stopPlayback() {
    const rep = state.reproduction;
    cancelAnimation();
    rep.playing = false;
    clearPulse();
    setControls();
  }

  function pauseReproduction() {
    const rep = state.reproduction;
    cancelAnimation();
    rep.playing = false;
    setControls();
  }

  function finishStep() {
    const rep = state.reproduction;
    const step = rep.steps[rep.index];
    if (!step || rep.arrived) return;
    cancelAnimation();
    rep.arrived = true;
    rep.progress = 1;
    clearPulse();
    applyReproduction(rep.index, { arrived: true });
    setControls();
    if (rep.playing) {
      if (rep.index >= rep.steps.length - 1) {
        rep.playing = false;
        setControls();
        return;
      }
      rep.holdTimer = window.setTimeout(() => {
        if (!rep.playing) return;
        startStep(rep.index + 1, true);
      }, holdFor(step));
    }
  }

  function tickStep(now) {
    const rep = state.reproduction;
    if (rep.arrived) return;
    const step = rep.steps[rep.index];
    if (!step) return;
    const delta = rep.lastTime ? Math.min(now - rep.lastTime, 60) : 0;
    rep.lastTime = now;
    rep.progress = Math.min(1, rep.progress + delta / durationFor(step));
    const route = step.route === 'llm' ? null : step.route;
    paintPulse(route, rep.progress);
    if (rep.progress >= 1) {
      finishStep();
      return;
    }
    rep.raf = window.requestAnimationFrame(tickStep);
  }

  function startStep(index, auto) {
    const rep = state.reproduction;
    if (!rep.steps.length) return;
    const position = Math.max(0, Math.min(index, rep.steps.length - 1));
    cancelAnimation();
    rep.index = position;
    rep.arrived = false;
    rep.progress = 0;
    rep.lastTime = 0;
    applyReproduction(position, { arrived: false });
    const step = rep.steps[position];
    if (prefersReducedMotion() || step.route === 'llm') {
      rep.progress = 1;
      rep.holdTimer = window.setTimeout(() => finishStep(), prefersReducedMotion() ? 80 : 420);
      setControls();
      return;
    }
    rep.lastTime = performance.now();
    paintPulse(step.route, 0);
    rep.raf = window.requestAnimationFrame(tickStep);
    setControls();
  }

  function playReproduction() {
    const rep = state.reproduction;
    if (!rep.steps.length) return;
    if (rep.playing) return;
    rep.playing = true;
    if (rep.index < 0) {
      startStep(0, true);
      return;
    }
    if (rep.arrived) {
      if (rep.index >= rep.steps.length - 1) {
        applyReproduction(-1);
        rep.arrived = true;
        rep.progress = 1;
        startStep(0, true);
        return;
      }
      startStep(rep.index + 1, true);
      return;
    }
    rep.lastTime = performance.now();
    rep.raf = window.requestAnimationFrame(tickStep);
    setControls();
  }

  function stepReproduction() {
    const rep = state.reproduction;
    if (!rep.steps.length) return;
    pauseReproduction();
    if (rep.index < 0) {
      startStep(0, false);
      return;
    }
    if (!rep.arrived) {
      finishStep();
      return;
    }
    if (rep.index < rep.steps.length - 1) startStep(rep.index + 1, false);
  }

  function resetReproduction() {
    const rep = state.reproduction;
    stopPlayback();
    rep.index = -1;
    rep.arrived = true;
    rep.progress = 1;
    applyReproduction(-1, { arrived: true });
    clearPulse();
    setControls();
  }

  function renderTech(result, mode) {
    const host = $('flow-tech');
    if (!host) return;
    if (!result) {
      host.innerHTML = '<p class="flow-tech-empty">Sin corrida todavía.</p>';
      return;
    }
    const items = [];
    const tools = Array.isArray(result.herramientas_usadas) ? result.herramientas_usadas : [];
    if (tools.length) {
      items.push(`<p><b>Herramientas</b> ${tools.map((tool) => `<code>${escapeHtml(tool)}</code>`).join(' · ')}</p>`);
    }
    claimsOf(result, 'documental').forEach((claim) => {
      const source = claim.source || {};
      items.push(`<p><b>Banxico</b> fragmento <code>${escapeHtml(claim.chunk_id)}</code> · fuente <code>${escapeHtml(source.source_id || 's/f')}</code>${source.date ? ` · ${escapeHtml(source.date)}` : ''}</p>`);
    });
    claimsOf(result, 'numerico').forEach((claim) => {
      const source = claim.source || {};
      items.push(`<p><b>WDI</b> <code>${escapeHtml(claim.indicator_code || 's/c')}</code> · ${escapeHtml(claim.year)} · ${escapeHtml(formatValue(claim.value))} ${escapeHtml(claim.unit || '')} · fuente <code>${escapeHtml(source.indicator_code || claim.indicator_code || 's/f')}</code></p>`);
    });
    if (!items.length) {
      items.push('<p class="flow-tech-empty">La corrida no devolvió identificadores técnicos.</p>');
    }
    if (mode === 'abstencion') {
      items.push('<p><b>Afirmaciones</b> 0 citas · 0 cifras</p>');
    }
    host.innerHTML = items.join('');
  }

  function chipsFor(result, mode) {
    const documental = claimsOf(result, 'documental');
    const numerico = claimsOf(result, 'numerico');
    if (mode === 'abstencion') return ['Francia', 'Sin evidencia', '0'];
    if (documental.length && numerico.length) {
      return ['Tasa', 'Inflación', String(numerico[0].year || '2022')];
    }
    if (documental.length) {
      const date = documental[0].source && documental[0].source.date;
      return ['Tasa', 'Banxico', date ? String(date).slice(0, 4) : '2026'];
    }
    if (numerico.length) {
      return ['Inflación', 'México', String(numerico[0].year || '2022')];
    }
    return ['Consulta', 'Analista', '—'];
  }

  function answerLines(text) {
    const value = String(text || '').trim();
    if (value.length <= 58) return [value, ''];
    let cut = value.lastIndexOf(' ', 58);
    if (cut < 28) cut = 58;
    return [value.slice(0, cut), value.slice(cut + 1)];
  }

  function setAnswer(text) {
    const [line1, line2] = answerLines(text);
    setText('flow-answer-text', line1);
    setText('flow-answer-text-2', line2);
  }

  function renderFlow(result, mode, local) {
    const flow = (result && result.flow) || {};
    const tools = Array.isArray(result && result.herramientas_usadas) ? result.herramientas_usadas : [];
    const calls = Number(result && result.llamadas_herramientas || tools.length || 0);
    const steps = Number(result && result.pasos || 0);
    const [chipA, chipB, chipC] = chipsFor(result, mode);
    setText('flow-chip-a', chipA);
    setText('flow-chip-b', chipB);
    setText('flow-chip-c', chipC);
    setText('flow-llm-state', 'En espera');
    setText('flow-tool-banxico-state', 'En espera');
    setText('flow-tool-wdi-state', 'En espera');
    setText('flow-evidence-banxico-text', '—');
    setText('flow-evidence-wdi-text', '—');
    setText('flow-validation-text', 'Validación');
    setText('flow-answer-title', 'Pendiente');
    setText('flow-answer-text', 'La respuesta aparece al cerrar la corrida.');
    setText('flow-answer-text-2', '');
    setText('flow-meta', `${steps || '—'} pasos · ${calls} herramienta(s) · ${Number(result && result.llamadas_modelo || 0)} llamada(s) al modelo · 0 escrituras`);
    setText('flow-sub', local
      ? 'Reproducción local de una corrida simulada; sin proveedor.'
      : 'Reproducción de la traza entregada por la API; no streaming.');
    renderTech(result, mode);
    setHidden('reproduction-label', false);
    setHidden('flow-sim-label', !local);
    state.reproduction = {
      steps: buildSteps(result, mode),
      index: -1,
      timer: null,
      playing: false,
      mode,
      local: Boolean(local),
      arrived: true,
      progress: 1,
      raf: null,
      holdTimer: null,
      lastTime: 0,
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
    state.reproduction.local = false;
    resetFlowVisuals();
    ['flow-llm', 'flow-validation', 'flow-answer'].forEach((id) => setNodeState(id, 'error'));
    ['flow-tool-banxico', 'flow-tool-wdi'].forEach((id) => setNodeState(id, 'error'));
    WIRE_IDS.forEach((wire) => setWireState(wire, 'error'));
    setText('flow-llm-state', 'Sin decisión');
    setText('flow-tool-banxico-state', TOOL_STATE_LABEL.error);
    setText('flow-tool-wdi-state', TOOL_STATE_LABEL.error);
    setText('flow-validation-text', 'No aplica');
    setText('flow-answer-title', mode === 'cuota' ? 'Cuota agotada' : 'Error');
    setAnswer(message);
    setHidden('reproduction-label', true);
    setHidden('flow-sim-label', true);
    setText('flow-progress', 'Sin corrida');
    const provenance = $('flow-provenance');
    if (provenance) {
      provenance.innerHTML = '';
      provenance.hidden = true;
    }
    const host = $('flow-events');
    if (host) {
      host.innerHTML = `<li class="flow-event" data-kind="error"><b>${mode === 'cuota' ? 'Cuota' : 'Error'}</b>${escapeHtml(message)}</li>`;
    }
    setText('flow-meta', 'sin corrida · 0 escrituras');
    setText('flow-sub', 'La API no entregó una traza: no hay una corrida que reproducir.');
    renderTech(null, mode);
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
        <button class="flow-claim-trace" type="button" data-trace-claim="banxico">Rastrear en el flujo</button>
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
        <td data-label="Indicador"><b>${escapeHtml(indicator)}</b><br><code>${escapeHtml(claim.indicator_code)}</code><br><button class="flow-claim-trace" type="button" data-trace-claim="wdi">Rastrear en el flujo</button></td>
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
    if (pause) pause.addEventListener('click', pauseReproduction);
    if (step) step.addEventListener('click', stepReproduction);
    if (reset) reset.addEventListener('click', resetReproduction);
    const sourceClose = $('flow-source-close');
    if (sourceClose) sourceClose.addEventListener('click', clearTrace);
    document.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-trace-claim]');
      if (!trigger) return;
      event.preventDefault();
      traceBranch(trigger.getAttribute('data-trace-claim'));
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        clearTrace();
        return;
      }
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const trigger = event.target.closest && event.target.closest('[data-trace-claim]');
      if (!trigger || trigger.tagName === 'BUTTON') return;
      event.preventDefault();
      traceBranch(trigger.getAttribute('data-trace-claim'));
    });
    initWireNodes();
    defaultWireLabels();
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
