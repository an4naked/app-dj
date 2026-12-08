/*
 * ADRmixer · motor de audio (Web Audio)
 *  - En la página: expone window.ADREngine.Chain (lo usan los decks de archivos locales).
 *  - Dentro del reproductor de YouTube (marco): el proceso principal inyecta este mismo archivo
 *    y se comunica con la página por postMessage (origen validado).
 * Cadena: ganancia → EQ 3 bandas → filtro DJ → fader → (master | auriculares) + efectos delay/reverb.
 */
(function () {
  'use strict';
  const IS_FRAME = window.top !== window;
  const PARENT = '__PARENT_ORIGIN__';
  if (IS_FRAME && window.__adrBridge) return;

  class Chain {
    constructor(o) {
      this.o = o || {}; this.deck = this.o.deck || null;
      Object.assign(this, { ctx: null, src: null, media: null, n: {}, mode: 'default', cfg: null, channels: 2, peak: 0, silence: 0, warned: false, cueEl: null, cueDest: null, pending: {}, routing: null, kh: [], lastKick: 0, lastMeter: 0, fbuf: null });
      this.tb = new Float32Array(1024); this.tb2 = new Float32Array(1024);
      setInterval(() => this.meterTick(), 33);
      setInterval(() => this.watch(), 500);
      if (this.o.media) this.ensure();
    }
    post(m) { if (this.o.post) this.o.post(Object.assign({ deck: this.deck }, m)); }
    status() { return { type: 'status', state: this.src ? 'ok' : 'wait', ctxState: this.ctx ? this.ctx.state : 'none', channels: this.channels, mode: this.mode, hasSetSinkId: !!(window.AudioContext && AudioContext.prototype.setSinkId) }; }

    impulse(c, sec, decay) {
      const len = Math.floor(c.sampleRate * sec), b = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = b.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay); }
      return b;
    }
    createNodes() {
      const c = this.ctx, n = this.n, G = () => c.createGain(), F = (t, f, q) => { const x = c.createBiquadFilter(); x.type = t; x.frequency.value = f; if (q) x.Q.value = q; return x; };
      n.trim = G(); n.low = F('lowshelf', 250); n.mid = F('peaking', 1000, 0.9); n.high = F('highshelf', 3500); n.lp = F('lowpass', 22000, 0.7); n.hp = F('highpass', 10, 0.7);
      n.tap = G(); n.an = c.createAnalyser(); n.an.fftSize = 1024; n.an.smoothingTimeConstant = 0.5;
      n.vol = G(); n.an2 = c.createAnalyser(); n.an2.fftSize = 1024;
      n.cuePre = G(); n.cuePre.gain.value = 0; n.cuePost = G(); n.cuePost.gain.value = 0; n.cueSum = G();
      n.masterIn = G(); n.masterIn.channelCount = 2; n.masterIn.channelCountMode = 'explicit';
      n.cueIn = G(); n.cueIn.channelCount = 2; n.cueIn.channelCountMode = 'explicit';
      n.trim.connect(n.low); n.low.connect(n.mid); n.mid.connect(n.high); n.high.connect(n.lp); n.lp.connect(n.hp); n.hp.connect(n.tap);
      n.tap.connect(n.an); n.tap.connect(n.vol); n.tap.connect(n.cuePre);
      // efectos: delay con realimentación y reverb por convolución (retorno a antes del fader)
      n.fxRet = G(); n.fxRet.connect(n.vol);
      n.dSend = G(); n.dSend.gain.value = 0; n.del = c.createDelay(2); n.del.delayTime.value = 0.375; n.fb = G(); n.fb.gain.value = 0.45; n.dLp = F('lowpass', 3500);
      n.tap.connect(n.dSend); n.dSend.connect(n.del); n.del.connect(n.fxRet); n.del.connect(n.dLp); n.dLp.connect(n.fb); n.fb.connect(n.del);
      n.rSend = G(); n.rSend.gain.value = 0; n.conv = c.createConvolver(); n.conv.buffer = this.impulse(c, 2.2, 2.6);
      n.tap.connect(n.rSend); n.rSend.connect(n.conv); n.conv.connect(n.fxRet);
      n.vol.connect(n.masterIn); n.vol.connect(n.an2); n.vol.connect(n.cuePost);
      n.cuePre.connect(n.cueSum); n.cuePost.connect(n.cueSum); n.cueSum.connect(n.cueIn);
      this.route();
      const p = this.pending; this.pending = {}; this.setParams(p);
    }
    route() {
      const c = this.ctx, n = this.n;
      try { n.masterIn.disconnect(); } catch (e) { /* */ } try { n.cueIn.disconnect(); } catch (e) { /* */ }
      if (this.routing) { this.routing.forEach(x => { try { x.disconnect(); } catch (e) { /* */ } }); this.routing = null; }
      this.channels = 2;
      if (this.mode === 'quad') {
        const max = c.destination.maxChannelCount || 2;
        if (max >= 4) {
          c.destination.channelCount = 4; c.destination.channelInterpretation = 'discrete';
          const m = c.createChannelMerger(4), sm = c.createChannelSplitter(2), sc = c.createChannelSplitter(2);
          n.masterIn.connect(sm); n.cueIn.connect(sc); sm.connect(m, 0, 0); sm.connect(m, 1, 1); sc.connect(m, 0, 2); sc.connect(m, 1, 3); m.connect(c.destination);
          this.routing = [m, sm, sc]; this.channels = 4;
        } else { n.masterIn.connect(c.destination); this.channels = max; }
      } else {
        n.masterIn.connect(c.destination);
        if (this.mode === 'split') {
          if (!this.cueDest) { this.cueDest = c.createMediaStreamDestination(); this.cueEl = new Audio(); this.cueEl.srcObject = this.cueDest.stream; }
          n.cueIn.connect(this.cueDest); this.cueEl.play().catch(() => { /* */ });
        }
      }
    }
    async labels() {
      let d = await navigator.mediaDevices.enumerateDevices();
      if (d.some(x => x.kind === 'audiooutput' && x.label)) return d;
      try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); } catch (e) { /* sin permiso */ }
      return navigator.mediaDevices.enumerateDevices();
    }
    async idByLabel(label) {
      if (!label) return '';
      const norm = s => String(s || '').toLowerCase().replace(/^(default|communications|predeterminado|comunicaciones)\s*-\s*/, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/, '').trim();
      const outs = (await this.labels()).filter(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications'), want = norm(label);
      const hit = outs.find(d => norm(d.label) === want) || outs.find(d => norm(d.label).includes(want) || want.includes(norm(d.label)));
      return hit ? hit.deviceId : null;
    }
    async applyOutput(cfg) {
      this.cfg = cfg; this.mode = cfg.mode || 'default';
      const c = this.ctx, info = { type: 'output', ok: true, masterFound: true, cueFound: true };
      if (!c) { this.post(Object.assign(info, { ok: false, msg: 'sin contexto de audio todavía' })); return; }
      try {
        if (c.setSinkId) { const id = cfg.master ? await this.idByLabel(cfg.master) : ''; if (id === null) info.masterFound = false; else await c.setSinkId(id); }
        this.route();
        if (this.mode === 'split' && this.cueEl) {
          const cid = cfg.cue ? await this.idByLabel(cfg.cue) : '';
          if (cid === null) info.cueFound = false; else if (this.cueEl.setSinkId) await this.cueEl.setSinkId(cid);
          this.cueEl.play().catch(() => { /* */ });
        }
        info.channels = this.channels; info.mode = this.mode;
        if (this.mode === 'quad' && this.channels < 4) { info.ok = false; info.msg = 'El dispositivo solo ofrece ' + this.channels + ' canales'; }
      } catch (e) { info.ok = false; info.msg = String(e && e.message || e); }
      this.post(info);
    }
    setParams(p) {
      const c = this.ctx, n = this.n;
      if (!c || !n.trim) { Object.assign(this.pending, p); return; }
      const t = c.currentTime, T = (prm, v) => prm.setTargetAtTime(v, t, 0.02);
      if (p.trim != null) T(n.trim.gain, p.trim); if (p.low != null) T(n.low.gain, p.low); if (p.mid != null) T(n.mid.gain, p.mid); if (p.high != null) T(n.high.gain, p.high);
      if (p.filter != null) { const f = p.filter; T(n.lp.frequency, f < 0 ? 200 * Math.pow(110, 1 + f) : 22000); T(n.hp.frequency, f > 0 ? 20 * Math.pow(150, f) : 10); }
      if (p.vol != null) T(n.vol.gain, p.vol); if (p.cuePre != null) T(n.cuePre.gain, p.cuePre); if (p.cuePost != null) T(n.cuePost.gain, p.cuePost);
      if (p.fxDelay != null) T(n.dSend.gain, p.fxDelay * 0.9); if (p.fxReverb != null) T(n.rSend.gain, p.fxReverb * 1.3);
      if (p.fxTime != null) T(n.del.delayTime, Math.min(1.9, Math.max(0.05, p.fxTime)));
    }
    tone(target) {
      const c = this.ctx; if (!c) return; if (c.state === 'suspended') c.resume();
      const o = c.createOscillator(), g = c.createGain(); o.frequency.value = target === 'cue' ? 660 : 440; g.gain.value = 0; o.connect(g);
      g.connect(target === 'cue' ? this.n.cueIn : this.n.masterIn);
      g.gain.setTargetAtTime(0.25, c.currentTime, 0.01); g.gain.setTargetAtTime(0, c.currentTime + 0.9, 0.05); o.start(); o.stop(c.currentTime + 1.3);
    }
    resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => { /* */ }); }
    ensure() {
      const v = this.o.media || document.querySelector('video'); if (!v) return false;
      if (!this.ctx) {
        try { this.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); } catch (e) { this.post({ type: 'status', state: 'error', msg: String(e) }); return false; }
        this.createNodes(); if (this.cfg) this.applyOutput(this.cfg);
      }
      this.resume();
      if (this.media !== v) {
        if (this.src) { try { this.src.disconnect(); } catch (e) { /* */ } }
        try { this.src = this.ctx.createMediaElementSource(v); } catch (e) { this.src = null; this.post({ type: 'status', state: 'error', msg: String(e && e.message || e) }); return false; }
        this.media = v; this.src.connect(this.n.trim); this.silence = 0; this.warned = false; this.post(this.status());
      }
      return true;
    }
    meterTick() {
      if (!this.ctx || !this.src) return;
      const v = this.media, playing = v && !v.paused && !v.ended && v.readyState > 2, now = performance.now();
      if (!playing) { if (now - this.lastMeter > 250) { this.lastMeter = now; this.post({ type: 'meter', p: 0, r: 0, l: 0, m: 0, h: 0, q: 0, k: 0 }); } this.peak = 0; return; }
      const an = this.n.an; an.getFloatTimeDomainData(this.tb); this.n.an2.getFloatTimeDomainData(this.tb2);
      let pk = 0, sum = 0, q = 0;
      for (let i = 0; i < 1024; i++) { const a = Math.abs(this.tb[i]); if (a > pk) pk = a; sum += this.tb[i] * this.tb[i]; const b = Math.abs(this.tb2[i]); if (b > q) q = b; }
      if (!this.fbuf) this.fbuf = new Uint8Array(an.frequencyBinCount);
      an.getByteFrequencyData(this.fbuf);
      const hz = this.ctx.sampleRate / an.fftSize, avg = (f0, f1) => { const a = Math.floor(f0 / hz), b = Math.min(this.fbuf.length - 1, Math.ceil(f1 / hz)); let s = 0; for (let i = a; i <= b; i++) s += this.fbuf[i]; return s / ((b - a + 1) * 255); };
      const kv = avg(35, 130), prev = this.kh.length ? this.kh[this.kh.length - 1] : 0, lo = Math.min.apply(null, this.kh.slice(-8).concat(kv));
      const kick = kv - prev > 0.05 && kv - lo > 0.12 && kv > 0.2 && now - this.lastKick > 230; if (kick) this.lastKick = now;
      this.kh.push(kv); if (this.kh.length > 24) this.kh.shift();
      this.peak = pk; this.lastMeter = now;
      this.post({ type: 'meter', p: +pk.toFixed(3), r: +Math.sqrt(sum / 1024).toFixed(3), l: +avg(20, 250).toFixed(3), m: +avg(250, 4000).toFixed(3), h: +avg(4000, 16000).toFixed(3), q: +q.toFixed(3), k: kick ? 1 : 0 });
    }
    watch() {
      this.ensure(); if (this.o.media) return;
      const v = this.media;
      if (this.src && v && !v.paused && !v.muted && v.volume > 0 && v.currentTime > 1 && this.ctx.state === 'running') {
        this.silence = this.peak < 0.0003 ? this.silence + 0.5 : 0;
        if (this.silence >= 8 && !this.warned) { this.warned = true; this.post({ type: 'status', state: 'nosignal' }); }
      } else this.silence = 0;
    }
    handle(m) {
      switch (m.cmd) {
        case 'init': this.deck = m.deck; this.ensure(); this.post(this.status()); break;
        case 'set': this.setParams(m.p || {}); break;
        case 'output': this.applyOutput(m.cfg || {}); break;
        case 'tone': this.tone(m.target); break;
        case 'devices': this.labels().then(d => this.post({ type: 'devices', list: d.filter(x => x.kind === 'audiooutput').map(x => x.label) })); break;
        default: break;
      }
    }
  }

  if (IS_FRAME) {
    const ch = new Chain({ post: m => { try { window.parent.postMessage(Object.assign({ __adr: 1 }, m), PARENT); } catch (e) { /* sin padre */ } } });
    window.__adrBridge = ch;
    window.addEventListener('message', ev => { if (ev.origin !== PARENT) return; const m = ev.data; if (m && m.__adr === 1) ch.handle(m); });
  } else window.ADREngine = { Chain };
})();
