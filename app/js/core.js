'use strict';
/* ADRmixer · núcleo: utilidades, almacenamiento, eventos y registro de controles */
(function () {
  const ADR = window.ADR = window.ADR || {};
  ADR.desktop = !!window.adrDesktop;
  ADR.$ = (s, r = document) => r.querySelector(s);
  ADR.$$ = (s, r = document) => [...r.querySelectorAll(s)];
  ADR.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  ADR.dec = s => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };
  ADR.fmt = s => { if (!isFinite(s)) s = 0; s = Math.max(0, s); const m = Math.floor(s / 60), r = s - m * 60; return m + ':' + (r < 10 ? '0' : '') + r.toFixed(1); };
  ADR.fmtDur = s => { if (!s) return ''; s = Math.round(s); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };

  ADR.store = {
    get(k, d) { try { const v = localStorage.getItem('adr.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('adr.' + k, JSON.stringify(v)); } catch (e) { /* sin almacenamiento */ } },
    del(k) { try { localStorage.removeItem('adr.' + k); } catch (e) { /* */ } }
  };

  // eventos
  const handlers = {};
  ADR.bus = {
    on(evt, fn) { (handlers[evt] = handlers[evt] || []).push(fn); },
    emit(evt, ...a) { (handlers[evt] || []).forEach(fn => { try { fn(...a); } catch (e) { console.error(evt, e); } }); }
  };

  // toast
  let tt;
  ADR.toast = (msg, ms = 2600) => {
    const t = ADR.$('#toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('show'), ms);
  };

  // mini "hyperscript" para construir interfaces sin plantillas largas
  ADR.h = function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else if (k === 'selected') el.selected = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    const add = c => {
      if (c == null || c === false) return;
      if (Array.isArray(c)) c.forEach(add);
      else el.append(c.nodeType ? c : document.createTextNode(String(c)));
    };
    kids.forEach(add);
    return el;
  };

  ADR.parseIds = text => {
    const out = [];
    for (const tok of String(text).split(/[\s,]+/)) {
      if (!tok) continue;
      let m = tok.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/);
      if (!m && /^[A-Za-z0-9_-]{11}$/.test(tok)) m = [tok, tok];
      if (m && !out.includes(m[1])) out.push(m[1]);
    }
    return out;
  };

  /* registro de controles: es lo que MIDI, el modo "aprender" y el editor de mapeos ven.
     tipo: 'button' (pulsación) | 'abs' (valor 0..1) | 'rel' (giro relativo) */
  ADR.controls = {};
  ADR.reg = function (id, type, label, group, fn, el) {
    ADR.controls[id] = { id, type, label, group, fn, el };
    if (el) {
      el.dataset.ctl = id;
      if (type === 'button') el.addEventListener('click', () => fn());
    }
  };
  ADR.led = (id, on) => ADR.bus.emit('led', id, !!on);
})();
