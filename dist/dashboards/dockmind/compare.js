/* ==========================================================================
   DockMind · comparador de políticas
   --------------------------------------------------------------------------
   El motor local ya calculó el plan base y la alternativa. Este archivo solo
   reproduce la comparación, dibuja el pulso y, si se pide, envía una consulta
   consultiva al endpoint validado. No recalcula compras ni ejecuta órdenes.
   ========================================================================== */
(function () {
  'use strict';

  var svg = document.getElementById('dm-flow-svg');
  if (!svg) return;
  var $ = function (id) { return document.getElementById(id); };
  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
  var DATA = null;
  var index = -1;
  var arrived = true;
  var playing = false;
  var raf = null;
  var holdTimer = null;
  var lastTime = 0;
  var progress = 1;
  var lastRoute = null;
  var lastLabel = '';

  var STEPS = [
    { title: 'Caso preparado', route: 'input' },
    { title: 'Plan base calculado', route: 'request-base' },
    { title: 'Base recibida', route: 'return-base' },
    { title: 'Alternativa calculada', route: 'request-alt' },
    { title: 'Alternativa recibida', route: 'return-alt' },
    { title: 'Comparación local', route: 'validation' },
    { title: 'Desenlace', route: 'outcome' }
  ];

  var WIRE_IDS = {
    input: 'dm-wire-input',
    'request-base': 'dm-wire-base',
    'return-base': 'dm-wire-back-base',
    'request-alt': 'dm-wire-alt',
    'return-alt': 'dm-wire-back-alt',
    validation: 'dm-wire-validation',
    outcome: 'dm-wire-outcome'
  };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(value) {
    try { return Number(value).toLocaleString('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }); }
    catch (error) { return String(value); }
  }
  function num(value) {
    try { return Number(value).toLocaleString('es-MX', { maximumFractionDigits: 0 }); }
    catch (error) { return String(value); }
  }
  function pct(value) { return Number(value).toFixed(1) + '%'; }
  function splitText(text) {
    var value = String(text || '');
    if (value.length <= 54) return [value, ''];
    var cut = value.lastIndexOf(' ', 54);
    if (cut < 24) cut = 54;
    return [value.slice(0, cut), value.slice(cut + 1)];
  }
  function setText(id, text) { var node = $(id); if (node) node.textContent = text; }
  function setHidden(id, hidden) { var node = $(id); if (node) node.hidden = Boolean(hidden); }
  function pathOf(route) { return $(WIRE_IDS[route] || ''); }
  function colorOf(route) {
    if (route === 'input' || route.indexOf('request-') === 0) return 'blue';
    if (route.indexOf('return-') === 0) return 'green';
    if (route === 'validation') return 'amber';
    return 'accent';
  }
  function wireState(route, state) {
    var path = pathOf(route);
    if (path) path.dataset.state = state;
  }
  function nodeState(id, state) {
    var node = $(id);
    if (node) node.dataset.state = state;
  }

  function clearPulse() {
    var layer = $('dm-pulse-layer');
    if (layer) layer.replaceChildren();
  }
  function paintPulse(route, part) {
    clearPulse();
    if (!route || part >= 1 || reduced.matches) return;
    var path = pathOf(route);
    var layer = $('dm-pulse-layer');
    if (!path || !layer) return;
    var length = path.getTotalLength();
    if (!length) return;
    var color = colorOf(route);
    var trail = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    trail.setAttribute('d', path.getAttribute('d'));
    trail.setAttribute('class', 'dm-trail ' + color);
    trail.setAttribute('stroke-dasharray', (length * part).toFixed(1) + ' ' + length.toFixed(1));
    var point = path.getPointAtLength(length * part);
    var dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', point.x.toFixed(1));
    dot.setAttribute('cy', point.y.toFixed(1));
    dot.setAttribute('r', '6.5');
    dot.setAttribute('class', 'dm-pulse-dot ' + color);
    layer.append(trail, dot);
  }

  function dataReady(callback) {
    if (window.__dockmindComparar) { callback(); return; }
    var tries = 0;
    var timer = window.setInterval(function () {
      tries += 1;
      if (window.__dockmindComparar) {
        window.clearInterval(timer);
        callback();
      } else if (tries > 120) {
        window.clearInterval(timer);
        setStatus('El motor de comparación no terminó de cargar.');
      }
    }, 100);
  }
  function setStatus(text) { setText('dm-status', text); }

  function metricsOf(data, indexAlt) {
    return data.alternativas[indexAlt].metricas.valores;
  }
  function baseMetrics() { return metricsOf(DATA, 0); }
  function altMetrics() { return metricsOf(DATA, 1); }

  function compactMoney(value) {
    var n = Number(value) || 0;
    if (n >= 1000000) return '$' + (n / 1000000).toFixed(1).replace('.0', '') + 'M';
    return money(n);
  }
  function renderChips() {
    var escenario = { base: 'Base', promo: 'Promo', delay: 'Retraso', compound: 'Choque' }[DATA.escenario.id] || 'Caso';
    setText('dm-chip-a', escenario);
    setText('dm-chip-b', DATA.sku.sku);
    setText('dm-chip-c', compactMoney(DATA.restricciones.presupuesto));
  }

  function renderMetrics() {
    var base = baseMetrics();
    var alt = altMetrics();
    setText('dm-base-service', pct(base.servicio_pct));
    setText('dm-alt-service', pct(alt.servicio_pct));
    setText('dm-base-spend', money(base.compra_mxn));
    setText('dm-alt-spend', money(alt.compra_mxn));
    setText('dm-base-lost', num(base.perdidas_u) + ' u.');
    setText('dm-alt-lost', num(alt.perdidas_u) + ' u.');
    setText('dm-base-sku', num(base.sku_compra_u) + ' u. · ' + num(base.sku_perdidas_u) + ' perdidas');
    setText('dm-alt-sku', num(alt.sku_compra_u) + ' u. · ' + num(alt.sku_perdidas_u) + ' perdidas');
    var deltaService = alt.servicio_pct - base.servicio_pct;
    var deltaSpend = alt.compra_mxn - base.compra_mxn;
    var deltaLost = alt.perdidas_u - base.perdidas_u;
    setText('dm-delta-service', (deltaService >= 0 ? '+' : '') + deltaService.toFixed(2) + ' pp');
    setText('dm-delta-spend', (deltaSpend > 0 ? '+' : '') + money(deltaSpend));
    setText('dm-delta-lost', (deltaLost > 0 ? '+' : '') + num(deltaLost) + ' u.');
    setText('dm-metrics-badge', 'MISMO PRESUPUESTO · ' + DATA.escenario.nombre.toUpperCase());
    setHidden('dm-metrics', false);
  }

  function evidenceText(branch) {
    var metrics = branch === 'base' ? baseMetrics() : altMetrics();
    return {
      line: pct(metrics.servicio_pct) + ' servicio',
      sub: num(metrics.perdidas_u) + ' u. sin cubrir · ' + money(metrics.compra_mxn)
    };
  }

  function clearTrace() {
    document.querySelectorAll('.dm-metric').forEach(function (node) { node.classList.remove('is-traced'); });
    svg.removeAttribute('data-trace');
    document.querySelectorAll('.dm-rec').forEach(function (node) { node.setAttribute('aria-pressed', 'false'); });
    setText('dm-trace', 'Selecciona una recomendación o una tarjeta para rastrear la métrica que la respalda.');
  }

  function trace(branch) {
    var metrics = branch === 'base' ? baseMetrics() : altMetrics();
    document.querySelectorAll('.dm-metric').forEach(function (node) {
      var alt = node.getAttribute('data-alt');
      node.classList.toggle('is-traced', alt === branch || (branch === 'alt' && alt === 'alt') || (branch === 'base' && alt === 'base'));
    });
    svg.dataset.trace = branch;
    document.querySelectorAll('.dm-rec').forEach(function (node) {
      node.setAttribute('aria-pressed', String(node.getAttribute('data-trace') === branch));
    });
    var label = branch === 'base' ? 'Plan base' : 'Alternativa';
    setText('dm-trace',
      label + ' · servicio ' + pct(metrics.servicio_pct) +
      ' · compra ' + money(metrics.compra_mxn) +
      ' · pérdidas ' + num(metrics.perdidas_u) + ' u.' +
      ' · SKU ' + num(metrics.sku_compra_u) + ' u. compradas, ' +
      num(metrics.sku_perdidas_u) + ' u. perdidas.');
  }

  function outcomeHtml(title, text, source, recommendationId, abstention) {
    var buttons = '';
    if (DATA.alternativas) {
      buttons = '<div class="dm-rec-list">' + DATA.alternativas.map(function (alt) {
        return '<button type="button" class="dm-rec" data-trace="' + (alt.id === 'base' ? 'base' : 'alt') +
          '" aria-pressed="' + String(alt.id === recommendationId) + '">' +
          (alt.id === 'base' ? 'Plan base' : 'Alternativa') + ' · ' + esc(alt.nombre) + '</button>';
      }).join('') + '</div>';
    }
    return '<b>' + esc(source) + '</b><p>' +
      (abstention ? 'No se publica una recomendación: falta evidencia suficiente.' : 'Selecciona una alternativa para rastrear la métrica que respalda la recomendación.') +
      '</p>' + (abstention ? '' : buttons);
  }

  function setOutcome(title, text, source, recommendationId, abstention) {
    var lines = splitText(text);
    setText('dm-answer-title', title);
    setText('dm-answer-text', lines[0]);
    setText('dm-answer-text-2', lines[1]);
    nodeState('dm-answer', abstention ? 'abstain' : 'done');
    var host = $('dm-outcome');
    if (host) {
      host.hidden = false;
      host.innerHTML = outcomeHtml(title, text, source, recommendationId, abstention);
      host.querySelectorAll('[data-trace]').forEach(function (button) {
        button.addEventListener('click', function () { trace(button.getAttribute('data-trace')); });
      });
    }
  }

  function clearIA() {
    var panel = $('dm-ia-panel');
    var host = $('dm-ia-result');
    if (panel) panel.hidden = true;
    if (host) host.innerHTML = '';
    var button = $('dm-ia');
    if (button) button.textContent = 'Consultar explicación IA';
  }

  function resetVisuals() {
    clearTrace();
    ['dm-flow-input', 'dm-flow-llm', 'dm-base', 'dm-alt', 'dm-evidence-base', 'dm-evidence-alt', 'dm-validation', 'dm-answer'].forEach(function (id) { nodeState(id, 'idle'); });
    Object.keys(WIRE_IDS).forEach(function (route) { wireState(route, 'idle'); });
    setText('dm-llm-state', 'En espera');
    setText('dm-base-state', 'Pendiente');
    setText('dm-alt-state', 'Pendiente');
    setText('dm-base-value', '—');
    setText('dm-alt-value', '—');
    setText('dm-evidence-base-text', '—');
    setText('dm-evidence-base-sub', '—');
    setText('dm-evidence-alt-text', '—');
    setText('dm-evidence-alt-sub', '—');
    setText('dm-validation-text', 'Comparación local');
    setText('dm-answer-title', 'Pendiente');
    setText('dm-answer-text', 'Ejecuta la comparación.');
    setText('dm-answer-text-2', '');
    setHidden('dm-return-base-label', true);
    setHidden('dm-return-alt-label', true);
    var outcome = $('dm-outcome');
    if (outcome) { outcome.hidden = true; outcome.innerHTML = ''; }
    clearPulse();
  }

  function renderProgress() {
    var text = 'Sin corrida';
    if (DATA && index >= 0) {
      text = 'Paso ' + (index + 1) + ' de ' + STEPS.length + ' · ' + STEPS[index].title + (arrived ? '' : ' · en tránsito');
    } else if (DATA) {
      text = 'Paso 0 de ' + STEPS.length + ' · Sin iniciar';
    }
    setText('dm-progress', text);
    var play = $('dm-play');
    var pause = $('dm-pause');
    var step = $('dm-step');
    var reset = $('dm-reset');
    if (play) { play.disabled = !DATA; play.textContent = index >= STEPS.length - 1 && arrived ? '↻ Reproducir' : (index >= 0 ? '▶ Reanudar' : '▶ Reproducir'); }
    if (pause) pause.disabled = !(playing || (!arrived && raf));
    if (step) step.disabled = !DATA || (index >= STEPS.length - 1 && arrived);
    if (reset) reset.disabled = !DATA;
  }

  function applyStep(stepIndex, isArrived) {
    resetVisuals();
    var i;
    for (i = 0; i < stepIndex; i += 1) {
      if (i >= 0) nodeState('dm-flow-input', 'done');
      if (i >= 1) {
        nodeState('dm-flow-llm', 'done');
        nodeState('dm-base', 'done');
        wireState('request-base', 'done');
        setText('dm-base-state', 'Calculado');
        setText('dm-base-value', pct(baseMetrics().servicio_pct));
      }
      if (i >= 2) {
        var eb = evidenceText('base');
        nodeState('dm-evidence-base', 'done');
        setText('dm-evidence-base-text', eb.line);
        setText('dm-evidence-base-sub', eb.sub);
        wireState('return-base', 'done');
      }
      if (i >= 3) {
        nodeState('dm-alt', DATA.suficiente === false && DATA.alternativas[1].bloqueada ? 'blocked' : 'done');
        wireState('request-alt', 'done');
        setText('dm-alt-state', DATA.alternativas[1].bloqueada ? 'Bloqueada' : 'Calculado');
        setText('dm-alt-value', pct(altMetrics().servicio_pct));
      }
      if (i >= 4) {
        var ea = evidenceText('alt');
        if (!DATA.alternativas[1].bloqueada) {
          nodeState('dm-evidence-alt', 'done');
          setText('dm-evidence-alt-text', ea.line);
          setText('dm-evidence-alt-sub', ea.sub);
        }
        wireState('return-alt', 'done');
      }
      if (i >= 5) { nodeState('dm-validation', 'done'); wireState('validation', 'done'); }
      if (i >= 6) { nodeState('dm-answer', DATA.suficiente ? 'done' : 'abstain'); wireState('outcome', 'done'); }
    }

    if (stepIndex < 0) return;
    nodeState('dm-flow-input', stepIndex === 0 ? (isArrived ? 'done' : 'active') : 'done');
    if (stepIndex === 0) {
      setText('dm-llm-state', isArrived ? 'Recibe la consulta' : 'En espera');
    } else if (stepIndex === 1) {
      nodeState('dm-flow-llm', 'active');
      wireState('request-base', 'active');
      setText('dm-llm-state', 'Calcula el plan base');
      if (isArrived) {
        nodeState('dm-base', 'active');
        setText('dm-base-state', 'Calculado');
        setText('dm-base-value', pct(baseMetrics().servicio_pct));
      }
    } else if (stepIndex === 2) {
      wireState('return-base', 'active');
      nodeState('dm-base', 'done');
      setText('dm-base-state', 'Calculado');
      if (isArrived) {
        nodeState('dm-flow-llm', 'active');
        nodeState('dm-evidence-base', 'active');
        var eb2 = evidenceText('base');
        setText('dm-evidence-base-text', eb2.line);
        setText('dm-evidence-base-sub', eb2.sub);
        setText('dm-return-base-label', pct(baseMetrics().servicio_pct));
        setHidden('dm-return-base-label', false);
        setText('dm-llm-state', 'Recibe el plan base');
      } else {
        setText('dm-llm-state', 'Espera el plan base');
      }
    } else if (stepIndex === 3) {
      nodeState('dm-flow-llm', 'active');
      nodeState('dm-base', 'done');
      wireState('request-alt', 'active');
      setText('dm-llm-state', 'Calcula la alternativa');
      if (isArrived) {
        nodeState('dm-alt', 'active');
        setText('dm-alt-state', DATA.alternativas[1].bloqueada ? 'Bloqueada' : 'Calculado');
        setText('dm-alt-value', pct(altMetrics().servicio_pct));
      }
    } else if (stepIndex === 4) {
      wireState('return-alt', 'active');
      nodeState('dm-base', 'done');
      nodeState('dm-alt', DATA.alternativas[1].bloqueada ? 'blocked' : 'done');
      setText('dm-alt-state', DATA.alternativas[1].bloqueada ? 'Bloqueada' : 'Calculado');
      if (isArrived) {
        if (!DATA.alternativas[1].bloqueada) {
          nodeState('dm-flow-llm', 'active');
          nodeState('dm-evidence-alt', 'active');
          var ea2 = evidenceText('alt');
          setText('dm-evidence-alt-text', ea2.line);
          setText('dm-evidence-alt-sub', ea2.sub);
          setText('dm-return-alt-label', pct(altMetrics().servicio_pct));
          setHidden('dm-return-alt-label', false);
        } else {
          setText('dm-return-alt-label', 'Bloqueada');
          setHidden('dm-return-alt-label', false);
        }
        setText('dm-llm-state', DATA.suficiente ? 'Compara las alternativas' : 'No hay evidencia suficiente');
      } else {
        setText('dm-llm-state', 'Espera la alternativa');
      }
    } else if (stepIndex === 5) {
      nodeState('dm-base', 'done');
      nodeState('dm-alt', DATA.alternativas[1].bloqueada ? 'blocked' : 'done');
      nodeState('dm-evidence-base', 'done');
      if (!DATA.alternativas[1].bloqueada) nodeState('dm-evidence-alt', 'done');
      wireState('validation', 'active');
      setText('dm-validation-text', DATA.suficiente ? 'Diferencia observada' : 'Sin evidencia suficiente');
      if (isArrived) nodeState('dm-validation', 'active');
    } else if (stepIndex === 6) {
      nodeState('dm-validation', 'done');
      wireState('outcome', 'active');
      if (isArrived) {
        setText('dm-llm-state', DATA.suficiente ? 'Recomienda' : 'Se abstiene');
        if (DATA.suficiente) {
          var local = DATA.recomendacion_local;
          setOutcome('Recomendación consultiva',
            local ? local.justificacion : 'Las métricas permiten comparar, pero no hay una opción dominante.',
            'MOTOR LOCAL · SIN IA · RECOMENDACIÓN CONSULTIVA',
            local ? local.alternativa_id : null, false);
        } else {
          setOutcome('Abstención', DATA.motivo_insuficiente,
            'MOTOR LOCAL · SIN IA · EVIDENCIA INSUFICIENTE', null, true);
        }
      }
    }
  }

  function finish() {
    cancelAnimationFrame(raf); raf = null;
    arrived = true;
    progress = 1;
    clearPulse();
    applyStep(index, true);
    renderProgress();
    if (playing && index < STEPS.length - 1) {
      holdTimer = window.setTimeout(function () { if (playing) begin(index + 1); }, 1300);
    } else {
      playing = false;
      renderProgress();
    }
  }

  function tick(now) {
    if (arrived) return;
    var step = STEPS[index];
    var delta = lastTime ? Math.min(now - lastTime, 60) : 0;
    lastTime = now;
    progress = Math.min(1, progress + delta / (step.route.indexOf('return') === 0 ? 1200 : 850));
    paintPulse(step.route, progress);
    if (progress >= 1) { finish(); return; }
    raf = window.requestAnimationFrame(tick);
  }

  function begin(next) {
    if (!DATA) return;
    index = Math.max(0, Math.min(next, STEPS.length - 1));
    arrived = false;
    progress = 0;
    lastTime = 0;
    clearTimeout(holdTimer);
    cancelAnimationFrame(raf);
    applyStep(index, false);
    renderProgress();
    if (reduced.matches) {
      arrived = true;
      progress = 1;
      applyStep(index, true);
      renderProgress();
      if (playing && index < STEPS.length - 1) holdTimer = window.setTimeout(function () { if (playing) begin(index + 1); }, 900);
      else playing = false;
      return;
    }
    lastTime = performance.now();
    paintPulse(STEPS[index].route, 0);
    raf = requestAnimationFrame(tick);
  }

  function playAll() {
    if (!DATA) return;
    if (playing) return;
    playing = true;
    if (index >= STEPS.length - 1 && arrived) { index = -1; applyStep(-1, true); }
    begin(index + 1);
    renderProgress();
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(raf);
    raf = null;
    clearTimeout(holdTimer);
    holdTimer = null;
    renderProgress();
  }
  function stepOnce() {
    if (!DATA) return;
    pause();
    if (index < 0) { begin(0); return; }
    if (!arrived) { finish(); return; }
    if (index < STEPS.length - 1) begin(index + 1);
  }
  function resetAll() {
    pause();
    index = -1;
    arrived = true;
    progress = 1;
    clearPulse();
    applyStep(-1, true);
    renderProgress();
    setText('dm-mode', DATA ? 'SIMULACIÓN LOCAL · LISTA' : 'SIN CORRIDA');
  }

  function loadData(animate) {
    if (!window.__dockmindComparar) return;
    try {
      DATA = window.__dockmindComparar($('dm-alt').value);
    } catch (error) {
      setStatus('No se pudo calcular la comparación con este presupuesto.');
      return;
    }
    renderChips();
    renderMetrics();
    clearIA();
    resetAll();
    $('dm-ia').disabled = false;
    setStatus(DATA.suficiente
      ? 'Comparación calculada. Revisa las métricas o pide una explicación IA.'
      : 'Abstención determinista: ' + DATA.motivo_insuficiente);
    setText('dm-mode', 'SIMULACIÓN LOCAL · COMPARACIÓN');
    if (animate) playAll();
  }

  function setControl(id, value) {
    var node = $(id);
    if (!node) return;
    node.value = value;
    node.dispatchEvent(new Event(id === 'budget' ? 'input' : 'change', { bubbles: true }));
  }

  function blockedCase() {
    setControl('sceneSelect', 'base');
    setControl('sku', 'A01');
    setControl('policy', 'service');
    setControl('budget', '800000');
    window.setTimeout(function () {
      loadData(true);
      setStatus('Caso bloqueado: el presupuesto no financia la reposición de A01. La comparación se resuelve con abstención.');
    }, 60);
  }

  async function consultarIA() {
    if (!DATA) return;
    var button = $('dm-ia');
    button.disabled = true;
    button.textContent = 'Consultando…';
    setStatus('Consultando una explicación consultiva…');
    var api = window.__dockmindApi || '';
    try {
      var response = await fetch(api + '/api/v1/dockmind/comparacion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          escenario: DATA.escenario,
          sku: DATA.sku,
          pronostico: DATA.pronostico,
          restricciones: DATA.restricciones,
          alternativas: DATA.alternativas,
          suficiente: DATA.suficiente,
          motivo_insuficiente: DATA.motivo_insuficiente
        })
      });
      var payload = await response.json().catch(function () { return null; });
      if (!response.ok || !payload) {
        renderIAError(response.status);
        return;
      }
      renderIA(payload);
    } catch (error) {
      renderIAError('red');
    } finally {
      button.disabled = false;
      button.textContent = 'Consultar explicación IA';
    }
  }

  function renderIAError(status) {
    var panel = $('dm-ia-panel');
    var host = $('dm-ia-result');
    panel.hidden = false;
    var message = status === 429
      ? 'Límite de consultas alcanzado; la comparación local sigue vigente.'
      : status === 503
        ? 'La consulta IA no está configurada; se mantiene la recomendación local.'
        : status === 502
          ? 'El proveedor no devolvió una respuesta válida; se mantiene la recomendación local.'
          : 'No se pudo contactar al servicio de consulta; se mantiene la recomendación local.';
    host.innerHTML = '<span class="dm-ia-error">SIN CONSULTA IA</span><p>' + esc(message) + '</p>' +
      '<p class="dm-ia-note">Esta consulta es opcional y consultiva. No emite órdenes.</p>';
    setStatus(message);
  }

  function renderIA(payload) {
    var panel = $('dm-ia-panel');
    var host = $('dm-ia-result');
    panel.hidden = false;
    if (payload.abstencion || !payload.recomendacion) {
      host.innerHTML = '<span class="dm-ia-ok">ABSTENCIÓN DETERMINISTA</span>' +
        '<p>' + esc(payload.explicacion || 'No hay evidencia suficiente para recomendar.') + '</p>' +
        '<p class="dm-ia-note">No se llamó al proveedor para esta abstención.</p>';
      setOutcome('Abstención', payload.explicacion || DATA.motivo_insuficiente,
        'MOTOR LOCAL · EVIDENCIA INSUFICIENTE', null, true);
      setStatus('Abstención registrada sin consulta al proveedor.');
      return;
    }
    var rec = payload.recomendacion;
    var recId = rec.alternativa_id === 'base' ? 'base' : 'alt';
    host.innerHTML = '<span class="dm-ia-ok">EXPLICACIÓN IA</span>' +
      '<p class="dm-ia-origin">Explicación basada en la simulación del navegador</p>' +
      '<h3>' + esc(payload.modelo || 'Modelo consultivo') + '</h3>' +
      '<p>' + esc(payload.explicacion) + '</p>' +
      '<h3>Evidencia citada</h3><ul>' + (payload.evidencia || []).map(function (item) { return '<li>' + esc(item) + '</li>'; }).join('') + '</ul>' +
      '<h3>Riesgos</h3><ul>' + (payload.riesgos || []).map(function (item) { return '<li>' + esc(item) + '</li>'; }).join('') + '</ul>' +
      '<p><b>Recomendación consultiva:</b> ' + esc(rec.justificacion) + '</p>' +
      '<p class="dm-ia-note">El servidor valida la forma de la respuesta, pero no recalcula ni verifica las métricas. No ordena compras ni modifica inventario; la comparación local sigue visible.</p>';
    setOutcome('Recomendación consultiva', rec.justificacion,
      'IA CONSULTIVA · SIMULACIÓN DEL NAVEGADOR · ADVISORY ONLY', rec.alternativa_id, false);
    setStatus('Explicación IA recibida. Revisa la evidencia antes de decidir.');
    trace(recId);
  }

  function init() {
    ['dm-play', 'dm-pause', 'dm-step', 'dm-reset'].forEach(function (id) { var node = $(id); if (node) node.disabled = true; });
    $('dm-comparar').addEventListener('click', function () { loadData(true); });
    $('dm-play').addEventListener('click', playAll);
    $('dm-pause').addEventListener('click', pause);
    $('dm-step').addEventListener('click', stepOnce);
    $('dm-reset').addEventListener('click', resetAll);
    $('dm-bloqueado').addEventListener('click', blockedCase);
    $('dm-ia').addEventListener('click', consultarIA);
    $('dm-alt').addEventListener('change', function () {
      if (!DATA) return;
      DATA = window.__dockmindComparar($('dm-alt').value);
      renderChips();
      renderMetrics();
      clearIA();
      resetAll();
      setStatus('Alternativa actualizada. Compara los dos planes.');
      setText('dm-mode', 'SIMULACIÓN LOCAL · LISTA');
    });
    ['sceneSelect', 'sku', 'policy', 'budget'].forEach(function (id) {
      var node = $(id);
      if (!node) return;
      node.addEventListener(id === 'budget' ? 'input' : 'change', function () {
        if (!DATA) return;
        DATA = null;
        $('dm-ia').disabled = true;
        setStatus('Cambiaste el escenario o el presupuesto; vuelve a comparar.');
        setText('dm-mode', 'CAMBIOS PENDIENTES');
      });
    });
    document.querySelectorAll('.dm-metric').forEach(function (card) {
      card.addEventListener('click', function () {
        var alt = card.getAttribute('data-alt');
        if (alt === 'base' || alt === 'alt') trace(alt);
      });
    });
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') clearTrace();
    });
    dataReady(function () { setStatus('Listo para comparar el plan base con una alternativa.'); });
  }

  init();
})();
