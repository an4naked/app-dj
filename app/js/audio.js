'use strict';
/* ADRmixer · motor de audio (lado página): habla con el puente inyectado en cada reproductor */
(function () {
  const ADR = window.ADR, { store, clamp } = ADR;
  const DEF = { advanced: false, mode: 'default', master: '', cue: '', quad: '', phonesVol: 0.8, phonesMix: 0.5, mic: { on: false, device: '', level: 0.7 } };

  const Audio = {
    cfg: Object.assign({}, DEF, store.get('audio', {})),
    frameOrigin: 'https://www.youtube.com',
    st: {
      A: { state: 'off', ch: 2, meter: { p: 0, r: 0, l: 0, m: 0, h: 0 }, out: null, msg: '' },
      B: { state: 'off', ch: 2, meter: { p: 0, r: 0, l: 0, m: 0, h: 0 }, out: null, msg: '' }
    },
    save() { store.set('audio', this.cfg); },
    frame(id) { return document.getElementById('yt-' + id); },
    send(id, msg) {
      const d = ADR.decks && ADR.decks[id];
      if (d && d.local && d.lp) { d.lp.chain.handle(msg); return; }
      const f = this.frame(id);
      try { if (f && f.contentWindow) f.contentWindow.postMessage(Object.assign({ __adr: 1 }, msg), this.frameOrigin); } catch (e) { /* aún sin cargar */ }
    },
    active(id) { const d = ADR.decks && ADR.decks[id]; if (d && d.local) return true; return this.cfg.advanced && this.st[id].state === 'ok'; },
    label(id) {
      const s = this.st[id];
      if (!this.cfg.advanced) return 'Desactivado';
      return { off: 'Conectando…', wait: 'Esperando vídeo…', ok: 'Activo', error: 'Error: ' + (s.msg || ''), nosignal: 'Sin señal (¿pista silenciosa?)' }[s.state] || s.state;
    },

    async setAdvanced(on) {
      this.cfg.advanced = !!on; this.save();
      if (ADR.desktop) { try { await window.adrDesktop.audioAdvanced(!!on); } catch (e) { /* */ } }
      if (!on) {
        ['A', 'B'].forEach(id => { this.st[id].state = 'off'; });
        ADR.bus.emit('audio-state');
        if (ADR.mixer) ADR.mixer.refreshAll();
        ADR.toast('Audio avanzado desactivado. Reinicia (Ctrl+R) para quitar el puente por completo.', 4500);
      } else { this.handshake(); this.applyOutput(); }
      ADR.bus.emit('audio-state');
    },

    handshake() {
      if (!this.cfg.advanced) return;
      ['A', 'B'].forEach(id => { if (this.st[id].state !== 'ok') this.send(id, { cmd: 'init', deck: id }); });
    },

    outputConfig() {
      const c = this.cfg;
      if (c.mode === 'quad') return { mode: 'quad', master: c.quad, cue: '' };
      if (c.mode === 'split') return { mode: 'split', master: c.master, cue: c.cue };
      return { mode: 'default', master: '', cue: '' };
    },
    applyOutput() {
      const loc = id => ADR.decks && ADR.decks[id] && ADR.decks[id].local;
      if (!this.cfg.advanced) { ['A', 'B'].filter(loc).forEach(id => this.send(id, { cmd: 'output', cfg: this.outputConfig() })); return; }
      ['A', 'B'].forEach(id => this.send(id, { cmd: 'output', cfg: this.outputConfig() }));
    },
    cueAvailable() { return this.cfg.advanced && (this.cfg.mode === 'split' || this.cfg.mode === 'quad'); },
    testTone(target) {
      const id = ['A', 'B'].find(d => this.st[d].state === 'ok');
      if (!id) { ADR.toast('Carga un vídeo en un deck (y espera a que el audio avanzado esté activo) para probar las salidas', 4500); return; }
      if (target === 'cue' && !this.cueAvailable()) { ADR.toast('Elige primero un modo con auriculares (dispositivos separados o 4 canales)', 4000); return; }
      this.send(id, { cmd: 'tone', target });
    },

    onMessage(ev) { if (ev.origin !== this.frameOrigin) return; this.handle(ev.data); },
    handle(m) {
      if (!m || m.__adr !== 1 || !this.st[m.deck]) return;
      const dk = ADR.decks && ADR.decks[m.deck];
      if (dk && dk.local !== !!m.local) return;          // ignora mensajes del reproductor que no está activo
      const s = this.st[m.deck];
      switch (m.type) {
        case 'status':
          s.state = m.state; s.ch = m.channels || s.ch; s.msg = m.msg || '';
          if (m.state === 'ok') { this.applyOutput(); if (ADR.mixer) ADR.mixer.refreshAll(); }
          if (m.state === 'nosignal') ADR.toast(`Deck ${m.deck}: el procesado no recibe señal. Desactiva «Audio avanzado» en Ajustes → Audio y reinicia.`, 6000);
          if (m.state === 'error') ADR.toast(`Deck ${m.deck}: no se pudo activar el audio avanzado (${m.msg})`, 5000);
          ADR.bus.emit('audio-state'); break;
        case 'meter': s.meter = { p: m.p, r: m.r, l: m.l, m: m.m, h: m.h, q: m.q || 0, k: m.k || 0 }; ADR.bus.emit('meter', m.deck, s.meter); break;
        case 'output':
          s.out = m; s.ch = m.channels || s.ch;
          if (m.ok === false && m.msg) ADR.toast(`Deck ${m.deck}: ${m.msg}`, 5000);
          else if (m.masterFound === false) ADR.toast('No encuentro el dispositivo de salida elegido. Pulsa «Actualizar dispositivos» en Ajustes → Audio.', 5000);
          else if (m.cueFound === false) ADR.toast('No encuentro el dispositivo de auriculares elegido.', 5000);
          ADR.bus.emit('audio-state'); break;
        default: break;
      }
    },

    /* ---- dispositivos (lista de la página; las etiquetas requieren permiso de audio) ---- */
    async devices() {
      let list = [];
      try {
        list = await navigator.mediaDevices.enumerateDevices();
        if (!list.some(d => d.label)) {
          const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop());
          list = await navigator.mediaDevices.enumerateDevices();
        }
      } catch (e) { /* sin permiso: lista vacía */ }
      const real = d => d.deviceId !== 'default' && d.deviceId !== 'communications';
      return { outputs: list.filter(d => d.kind === 'audiooutput' && real(d)), inputs: list.filter(d => d.kind === 'audioinput' && real(d)) };
    },

    /* ---- micrófono → salida master (solo lado página) ---- */
    mic: { ctx: null, stream: null, gain: null },
    async startMic() {
      await this.stopMic();
      const c = this.cfg.mic;
      try {
        const { inputs, outputs } = await this.devices();
        const norm = s => String(s || '').toLowerCase().trim();
        const inp = inputs.find(d => norm(d.label) === norm(c.device)) || inputs[0];
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: inp ? { exact: inp.deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
        const masterLabel = this.cfg.mode === 'quad' ? this.cfg.quad : (this.cfg.mode === 'split' ? this.cfg.master : '');
        const out = masterLabel && outputs.find(d => norm(d.label) === norm(masterLabel));
        if (out && ctx.setSinkId) await ctx.setSinkId(out.deviceId);
        const src = ctx.createMediaStreamSource(stream), g = ctx.createGain(), an = ctx.createAnalyser(); an.fftSize = 512;
        g.gain.value = c.level; src.connect(g); g.connect(ctx.destination); g.connect(an);
        const buf = new Float32Array(512);
        const iv = setInterval(() => { an.getFloatTimeDomainData(buf); let pk = 0; for (let i = 0; i < 512; i++) { const a = Math.abs(buf[i]); if (a > pk) pk = a; } ADR.bus.emit('mic', pk); }, 50);
        this.mic = { ctx, stream, gain: g, iv };
        return true;
      } catch (e) { ADR.toast('No se pudo abrir el micrófono: ' + (e.message || e), 5000); c.on = false; this.save(); return false; }
    },
    async stopMic() {
      const m = this.mic; if (m.iv) clearInterval(m.iv); ADR.bus.emit('mic', 0); if (m.stream) m.stream.getTracks().forEach(t => t.stop());
      if (m.ctx) { try { await m.ctx.close(); } catch (e) { /* */ } }
      this.mic = { ctx: null, stream: null, gain: null };
    },
    setMicLevel(v) { this.cfg.mic.level = v; this.save(); if (this.mic.gain) this.mic.gain.gain.value = v; },

    init() {
      window.addEventListener('message', ev => this.onMessage(ev));
      setInterval(() => this.handshake(), 1000);
      if (this.cfg.advanced && ADR.desktop) { window.adrDesktop.audioAdvanced(true).catch(() => { /* */ }); }
      if (this.cfg.mic.on) this.startMic();
    }
  };
  ADR.audio = Audio;
  ADR.audioHelpers = { clamp };
})();
