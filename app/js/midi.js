'use strict';
/* ADRmixer · MIDI: detección por nombre, perfiles de controlador, mapeos editables, aprendizaje y LEDs */
(function () {
  const ADR = window.ADR, { $, store, clamp } = ADR;
  const hex = n => n.toString(16).toUpperCase().padStart(2, '0');

  /* Perfil Pioneer DDJ-SB2 (números de nota/CC verificados contra el mapeo público de Mixxx 2.4) */
  function ddjSb2() {
    const m = {};
    const add = (t, ch, n, c, o) => { m[`${t}:${ch}:${n}`] = Object.assign({ c }, o || {}); };
    [['A', 0], ['B', 1]].forEach(([d, ch]) => {
      [0x0B, 0x47].forEach(n => add('note', ch, n, d + '.play'));
      [0x0C, 0x48].forEach(n => add('note', ch, n, d + '.cue'));
      [0x58, 0x5C].forEach(n => add('note', ch, n, d + '.sync'));
      [0x54, 0x68].forEach(n => add('note', ch, n, d + '.pfl'));
      add('cc', ch, 0x13, d + '.vol', { b14: 1 }); add('cc', ch, 0x04, d + '.gain', { b14: 1 });
      add('cc', ch, 0x07, d + '.hi', { b14: 1 }); add('cc', ch, 0x0B, d + '.mid', { b14: 1 }); add('cc', ch, 0x0F, d + '.low', { b14: 1 });
      add('cc', ch, 0x00, d + '.tempo', { b14: 1, span: 0.16 }); add('cc', ch, 0x05, d + '.tempo', { b14: 1, span: 0.16 });
      add('cc', ch, 0x22, d + '.jog', { rel: 'o64' }); add('cc', ch, 0x23, d + '.jog', { rel: 'o64' }); add('cc', ch, 0x21, d + '.bend', { rel: 'o64' });
      add('cc', 6, d === 'A' ? 0x17 : 0x18, d + '.filter', { b14: 1 });
      const pc = 7 + ch;
      for (let i = 0; i < 4; i++) { add('note', pc, i, `${d}.hot${i}`); add('note', pc, 0x08 + i, `${d}.hotdel${i}`); }
      add('note', pc, 0x20, d + '.in'); add('note', pc, 0x21, d + '.out'); add('note', pc, 0x22, d + '.exit');
      add('note', pc, 0x10, d + '.l4'); add('note', pc, 0x11, d + '.lhalf'); add('note', pc, 0x12, d + '.ldouble'); add('note', pc, 0x13, d + '.exit');
      add('note', 6, 0x46 + ch, d + '.load');
      // Unidad FX (canales 5 y 6): 3 botones y knob izquierdo (nº según el mapeo de Mixxx; sin probar en hardware)
      const fc = 4 + ch;
      add('note', fc, 0x47, d + '.fxDelay'); add('note', fc, 0x48, d + '.fxBrake'); add('note', fc, 0x49, d + '.fxReverb');
      add('cc', fc, 0x06, d + '.fxAmt', { b14: 1 });
    });
    add('cc', 6, 0x1F, 'xfade', { b14: 1 }); add('cc', 6, 0x05, 'phonesMix', { b14: 1 });
    add('cc', 6, 0x40, 'lib.scroll', { rel: 'o64' }); add('cc', 6, 0x64, 'lib.scroll', { rel: 'o64' });
    return m;
  }

  const M = ADR.midi = {
    access: null, devices: [], active: null, base: {}, user: store.get('midiUser', {}), auto: store.get('midiAuto', true),
    target: null, screen: false, last: 'Sin mensajes todavía', msb: {}, msbT: {}, outPort: null, _map: null, err: '',
    PROFILES: [{ id: 'ddj-sb2', name: 'Pioneer DDJ-SB2', match: /ddj[-\s_]?sb2/i, build: ddjSb2 }],

    saveUser() { store.set('midiUser', this.user); this._map = null; this.markMapped(); ADR.bus.emit('midi-map'); },
    setAuto(on) { this.auto = !!on; store.set('midiAuto', this.auto); this._map = null; this.markMapped(); this.resync(); ADR.bus.emit('midi-state'); },
    map() {
      if (this._map) return this._map;
      const out = Object.assign({}, this.auto && this.active ? this.base : {});
      for (const [k, v] of Object.entries(this.user)) { if (v === null) delete out[k]; else out[k] = v; }
      return (this._map = out);
    },
    keysFor(id) { return Object.entries(this.map()).filter(([, b]) => b.c === id).map(([k]) => k); },
    describe(k) { const [t, ch, n] = k.split(':'); return `${{ note: 'Nota', cc: 'CC', pb: 'Pitch' }[t]} ${n} · canal ${+ch + 1}`; },

    /* VU de cada deck: CC#2 del canal del deck (0..127); el clip enciende el tope de la escala */
    vu: { A: -1, B: -1 },
    sendVu(id, m) {
      if (!this.outPort || !this.active || !this.auto) return;
      const lvl = Math.min(1, Math.sqrt(m.q != null && m.q > 0 ? m.q : m.p || 0)), v = (m.q || m.p || 0) >= 0.98 ? 127 : Math.round(lvl * 118);
      if (this.vu[id] === v) return; this.vu[id] = v;
      try { this.outPort.send([0xB0 | (id === 'A' ? 0 : 1), 2, v]); } catch (e) { /* puerto cerrado */ }
    },
    async init() {
      ADR.bus.on('led', (id, on) => this.sendLed(id, on));
      ADR.bus.on('meter', (id, m) => this.sendVu(id, m));
      document.addEventListener('click', e => {
        if (!this.screen) return;
        const el = e.target.closest && e.target.closest('[data-ctl]'); if (!el) return;
        e.stopPropagation(); e.preventDefault(); this.setTarget(el.dataset.ctl);
      }, true);
      if (!navigator.requestMIDIAccess) { this.err = 'Este navegador no admite MIDI'; ADR.bus.emit('midi-state'); return; }
      try { this.access = await navigator.requestMIDIAccess({ sysex: false }); }
      catch (e) { this.err = 'Permiso MIDI denegado'; ADR.bus.emit('midi-state'); return; }
      this.access.onstatechange = e => { if (e.port.type === 'input') ADR.toast((e.port.state === 'connected' ? 'Conectado: ' : 'Desconectado: ') + e.port.name, 2200); this.scan(); };
      this.scan();
    },
    scan() {
      if (!this.access) return;
      const ins = [...this.access.inputs.values()].filter(p => p.state === 'connected');
      this.access.inputs.forEach(p => { p.onmidimessage = ev => this.onMessage(ev); });
      this.devices = ins.map(p => p.name || 'Dispositivo MIDI');
      const prev = this.active && this.active.id;
      this.active = this.PROFILES.find(p => this.devices.some(n => p.match.test(n))) || null;
      this.base = this.active ? this.active.build() : {};
      this._map = null;
      const outs = [...this.access.outputs.values()].filter(p => p.state === 'connected');
      this.outPort = this.active ? (outs.find(p => this.active.match.test(p.name))) || null : null;
      if (this.active && this.active.id !== prev && this.auto) ADR.toast(`Controlador reconocido: ${this.active.name}. Mapeo cargado automáticamente.`, 4500);
      this.markMapped(); this.resync(); ADR.bus.emit('midi-state');
    },
    detectNow() { this.auto = true; store.set('midiAuto', true); this.scan(); return this.active; },
    resync() {
      Object.values(ADR.decks || {}).forEach(d => { d.leds = {}; d.updateButtons(); });
      if (ADR.mixer) ADR.mixer.paintPfl();
    },

    onMessage(ev) {
      const st = ev.data[0], d1 = ev.data[1] || 0, d2 = ev.data[2] || 0;
      if (st >= 0xF0) return;
      const cmd = st & 0xF0, ch = st & 0x0F;
      let type, num, raw;
      if (cmd === 0x90) { type = 'note'; num = d1; raw = d2; }
      else if (cmd === 0x80) { type = 'note'; num = d1; raw = 0; }
      else if (cmd === 0xB0) { type = 'cc'; num = d1; raw = d2; }
      else if (cmd === 0xE0) { type = 'pb'; num = 0; raw = (d2 << 7) | d1; }
      else return;
      const key = `${type}:${ch}:${num}`, map = this.map();
      this.last = `${hex(st)} ${hex(d1)} ${hex(d2)} · ${this.describe(key)}${map[key] && ADR.controls[map[key].c] ? ' → ' + ADR.controls[map[key].c].label : ''}`;
      ADR.bus.emit('midi-msg', this.last);
      if (type === 'cc') {
        if (num < 32) { this.msb[`${ch}:${num}`] = raw; this.msbT[`${ch}:${num}`] = performance.now(); }
        else if (num < 64 && !this.target) {
          const mk = `cc:${ch}:${num - 32}`, b = map[mk], hi = this.msb[`${ch}:${num - 32}`];
          if (b && b.b14 && hi != null) { this.dispatch(b, ((hi << 7) | raw) / 16383, hi, 'cc'); return; }
        }
      }
      if (this.target) { this.learnMsg(type, ch, num, raw, key); return; }
      const b = map[key]; if (b) this.dispatch(b, type === 'pb' ? raw / 16383 : raw / 127, raw, type);
    },
    dispatch(b, norm, raw, type) {
      const c = ADR.controls[b.c]; if (!c) return;
      if (c.type === 'button') { if (raw > 0 && type !== 'pb') c.fn(); }
      else if (c.type === 'abs') { let v = b.inv ? 1 - norm : norm; if (b.span) v = 0.5 + (v - 0.5) * b.span; c.fn(clamp(v, 0, 1)); }
      else if (c.type === 'rel' && type === 'cc') { const dl = b.rel === 'tc' ? (raw < 64 ? raw : raw - 128) : raw - 64; if (dl) c.fn(dl * (b.mul || 1)); }
    },

    /* ---- aprendizaje y edición ---- */
    setTarget(id) {
      this.target = id;
      Object.values(ADR.controls).forEach(c => c.el && c.el.classList.remove('target'));
      if (id && ADR.controls[id] && ADR.controls[id].el) ADR.controls[id].el.classList.add('target');
      ADR.bus.emit('midi-target', id);
    },
    learnMsg(type, ch, num, raw, key) {
      const c = ADR.controls[this.target]; if (!c) { this.setTarget(null); return; }
      if (type === 'note' && raw === 0) return;
      if (c.type === 'button' && (type === 'pb' || (type === 'cc' && raw === 0))) return;
      if (c.type !== 'button' && type === 'note') return;
      if (c.type === 'rel' && type !== 'cc') return;
      if (type === 'cc' && num >= 32 && num < 64 && performance.now() - (this.msbT[`${ch}:${num - 32}`] || 0) < 40) return;
      this.unbind(c.id, true);
      this.user[key] = Object.assign({ c: c.id }, c.type === 'rel' ? { rel: 'o64' } : {}, c.type === 'abs' && type === 'cc' && num < 32 ? { b14: 1 } : {});
      this.saveUser();
      ADR.toast(`Asignado: ${c.label} ← ${this.describe(key)}`, 2200);
      this.setTarget(null);
    },
    unbind(id, silent) { this.keysFor(id).forEach(k => { this.user[k] = null; }); if (!silent) this.saveUser(); },
    setInvert(id, inv) { this.keysFor(id).forEach(k => { this.user[k] = Object.assign({}, this.map()[k], { inv: !!inv }); }); this.saveUser(); },
    resetUser() { this.user = {}; this.saveUser(); },
    clearAll() { this.user = {}; Object.keys(this.base).forEach(k => { this.user[k] = null; }); this.saveUser(); },
    startScreenLearn() {
      this.screen = true; document.body.classList.add('learn'); this.setTarget(null);
      ADR.modebar.show('Modo aprender: haz clic en un control de la pantalla y mueve el físico', [['Terminar', () => this.stopLearn(), 'primary']]);
    },
    stopLearn() { this.screen = false; this.setTarget(null); document.body.classList.remove('learn'); ADR.modebar.hide(); },
    markMapped() {
      Object.values(ADR.controls).forEach(c => { if (c.el) { c.el.classList.remove('mapped'); c.el.removeAttribute('title'); } });
      for (const [k, b] of Object.entries(this.map())) { const c = ADR.controls[b.c]; if (c && c.el) { c.el.classList.add('mapped'); c.el.title = 'MIDI: ' + this.describe(k); } }
    },

    /* ---- salida: LEDs del controlador ---- */
    sendLed(id, on) {
      if (!this.outPort || !this.auto && !Object.keys(this.user).length) return;
      for (const k of this.keysFor(id)) {
        if (!k.startsWith('note:')) continue;
        const [, ch, n] = k.split(':');
        try { this.outPort.send([0x90 | +ch, +n, on ? 0x7F : 0]); } catch (e) { /* puerto cerrado */ }
      }
    }
  };
})();
