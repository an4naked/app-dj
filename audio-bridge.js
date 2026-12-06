/*
 * ADRmixer · puente de audio (modo avanzado, opcional)
 *
 * Este script lo inyecta el proceso principal DENTRO del reproductor incrustado de YouTube
 * solo cuando el usuario activa "Audio avanzado" en Ajustes. Conecta el <video> a una
 * cadena de Web Audio (ganancia → EQ de 3 bandas → filtro DJ → fader) y permite:
 *   - elegir dispositivo de salida (master) y de auriculares (cue/PFL)
 *   - enviar master a los canales 1-2 y auriculares a 3-4 de una interfaz de 4 canales
 *   - medir niveles/bandas para vúmetros y forma de onda en directo
 * Se comunica solo con la página de ADRmixer mediante postMessage (origen validado).
 */
(function () {
  'use strict';
  if (window.__adrBridge) return;
  const PARENT = '__PARENT_ORIGIN__';
  const S = {
    deck: null, ctx: null, video: null, src: null, n: {}, mode: 'default', cfg: null,
    channels: 2, peak: 0, silence: 0, warned: false, cueEl: null, cueDest: null, pending: {}, routing: null
  };
  window.__adrBridge = S;

  const post = m => { try { window.parent.postMessage(Object.assign({ __adr: 1, deck: S.deck }, m), PARENT); } catch (e) { /* sin padre */ } };
  const state = () => ({
    type: 'status', state: S.src ? 'ok' : 'wait', ctxState: S.ctx ? S.ctx.state : 'none',
    channels: S.channels, mode: S.mode, hasSetSinkId: !!(window.AudioContext && AudioContext.prototype.setSinkId)
  });

  function createNodes() {
    const c = S.ctx, n = S.n;
    n.trim = c.createGain();
    n.low = c.createBiquadFilter(); n.low.type = 'lowshelf'; n.low.frequency.value = 250;
    n.mid = c.createBiquadFilter(); n.mid.type = 'peaking'; n.mid.frequency.value = 1000; n.mid.Q.value = 0.9;
    n.high = c.createBiquadFilter(); n.high.type = 'highshelf'; n.high.frequency.value = 3500;
    n.lp = c.createBiquadFilter(); n.lp.type = 'lowpass'; n.lp.frequency.value = 22000; n.lp.Q.value = 0.7;
    n.hp = c.createBiquadFilter(); n.hp.type = 'highpass'; n.hp.frequency.value = 10; n.hp.Q.value = 0.7;
    n.tap = c.createGain();
    n.an = c.createAnalyser(); n.an.fftSize = 1024; n.an.smoothingTimeConstant = 0.5;
    n.vol = c.createGain();
    n.cuePre = c.createGain(); n.cuePre.gain.value = 0;
    n.cuePost = c.createGain(); n.cuePost.gain.value = 0;
    n.cueSum = c.createGain();
    n.masterIn = c.createGain(); n.masterIn.channelCount = 2; n.masterIn.channelCountMode = 'explicit';
    n.cueIn = c.createGain(); n.cueIn.channelCount = 2; n.cueIn.channelCountMode = 'explicit';
    n.trim.connect(n.low); n.low.connect(n.mid); n.mid.connect(n.high); n.high.connect(n.lp);
    n.lp.connect(n.hp); n.hp.connect(n.tap);
    n.tap.connect(n.an); n.tap.connect(n.vol); n.tap.connect(n.cuePre);
    n.vol.connect(n.masterIn); n.vol.connect(n.cuePost);
    n.cuePre.connect(n.cueSum); n.cuePost.connect(n.cueSum); n.cueSum.connect(n.cueIn);
    route();
    const p = S.pending; S.pending = {}; setParams(p);
  }

  function route() {
    const c = S.ctx, n = S.n;
    try { n.masterIn.disconnect(); } catch (e) { /* */ }
    try { n.cueIn.disconnect(); } catch (e) { /* */ }
    if (S.routing) { S.routing.forEach(x => { try { x.disconnect(); } catch (e) { /* */ } }); S.routing = null; }
    S.channels = 2;
    if (S.mode === 'quad') {
      const max = c.destination.maxChannelCount || 2;
      if (max >= 4) {
        c.destination.channelCount = 4;
        c.destination.channelInterpretation = 'discrete';
        const m = c.createChannelMerger(4), sm = c.createChannelSplitter(2), sc = c.createChannelSplitter(2);
        n.masterIn.connect(sm); n.cueIn.connect(sc);
        sm.connect(m, 0, 0); sm.connect(m, 1, 1);
        sc.connect(m, 0, 2); sc.connect(m, 1, 3);
        m.connect(c.destination);
        S.routing = [m, sm, sc]; S.channels = 4;
      } else {
        n.masterIn.connect(c.destination); S.channels = max;
      }
    } else {
      n.masterIn.connect(c.destination);
      if (S.mode === 'split') {
        if (!S.cueDest) {
          S.cueDest = c.createMediaStreamDestination();
          S.cueEl = new Audio(); S.cueEl.srcObject = S.cueDest.stream;
        }
        n.cueIn.connect(S.cueDest);
        S.cueEl.play().catch(() => { /* se reintenta al aplicar la salida */ });
      }
    }
  }

  async function labels() {
    let devs = await navigator.mediaDevices.enumerateDevices();
    if (devs.some(d => d.kind === 'audiooutput' && d.label)) return devs;
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); } catch (e) { /* sin permiso */ }
    return navigator.mediaDevices.enumerateDevices();
  }
  const norm = s => String(s || '').toLowerCase().replace(/^(default|communications|predeterminado|comunicaciones)\s*-\s*/, '').replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/, '').trim();
  async function idByLabel(label) {
    if (!label) return '';
    const outs = (await labels()).filter(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && d.deviceId !== 'communications');
    const want = norm(label);
    const hit = outs.find(d => norm(d.label) === want) || outs.find(d => norm(d.label).includes(want) || want.includes(norm(d.label)));
    return hit ? hit.deviceId : null;
  }

  async function applyOutput(cfg) {
    S.cfg = cfg; S.mode = cfg.mode || 'default';
    const c = S.ctx; const info = { type: 'output', ok: true, masterFound: true, cueFound: true };
    if (!c) { post(Object.assign(info, { ok: false, msg: 'sin contexto de audio todavía' })); return; }
    try {
      if (c.setSinkId) {
        const id = cfg.master ? await idByLabel(cfg.master) : '';
        if (id === null) { info.masterFound = false; } else { await c.setSinkId(id); }
      }
      route();
      if (S.mode === 'split' && S.cueEl) {
        const cid = cfg.cue ? await idByLabel(cfg.cue) : '';
        if (cid === null) info.cueFound = false;
        else if (S.cueEl.setSinkId) await S.cueEl.setSinkId(cid);
        S.cueEl.play().catch(() => { /* */ });
      }
      info.channels = S.channels; info.mode = S.mode;
      if (S.mode === 'quad' && S.channels < 4) { info.ok = false; info.msg = 'El dispositivo solo ofrece ' + S.channels + ' canales'; }
    } catch (e) { info.ok = false; info.msg = String(e && e.message || e); }
    post(info);
  }

  function setParams(p) {
    const c = S.ctx, n = S.n;
    if (!c || !n.trim) { Object.assign(S.pending, p); return; }
    const t = c.currentTime, k = 0.02;
    const T = (prm, v) => prm.setTargetAtTime(v, t, k);
    if (p.trim != null) T(n.trim.gain, p.trim);
    if (p.low != null) T(n.low.gain, p.low);
    if (p.mid != null) T(n.mid.gain, p.mid);
    if (p.high != null) T(n.high.gain, p.high);
    if (p.filter != null) {
      const f = p.filter;
      T(n.lp.frequency, f < 0 ? 200 * Math.pow(110, 1 + f) : 22000);
      T(n.hp.frequency, f > 0 ? 20 * Math.pow(150, f) : 10);
    }
    if (p.vol != null) T(n.vol.gain, p.vol);
    if (p.cuePre != null) T(n.cuePre.gain, p.cuePre);
    if (p.cuePost != null) T(n.cuePost.gain, p.cuePost);
  }

  function tone(target) {
    const c = S.ctx; if (!c) return;
    if (c.state === 'suspended') c.resume();
    const o = c.createOscillator(), g = c.createGain();
    o.frequency.value = target === 'cue' ? 660 : 440; g.gain.value = 0; o.connect(g);
    g.connect(target === 'cue' ? S.n.cueIn : S.n.masterIn);
    g.gain.setTargetAtTime(0.25, c.currentTime, 0.01); g.gain.setTargetAtTime(0, c.currentTime + 0.9, 0.05);
    o.start(); o.stop(c.currentTime + 1.3);
  }

  function ensure() {
    const v = document.querySelector('video');
    if (!v) return false;
    if (!S.ctx) {
      try { S.ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' }); }
      catch (e) { post({ type: 'status', state: 'error', msg: String(e) }); return false; }
      createNodes();
      if (S.cfg) applyOutput(S.cfg);
    }
    if (S.ctx.state === 'suspended') S.ctx.resume().catch(() => { /* */ });
    if (S.video !== v) {
      if (S.src) { try { S.src.disconnect(); } catch (e) { /* */ } }
      try { S.src = S.ctx.createMediaElementSource(v); }
      catch (e) { S.src = null; post({ type: 'status', state: 'error', msg: String(e && e.message || e) }); return false; }
      S.video = v; S.src.connect(S.n.trim); S.silence = 0; S.warned = false;
      post(state());
    }
    return true;
  }

  // medidores (20-30 Hz) y detección de "sin señal"
  const tbuf = new Float32Array(1024);
  let fbuf = null, lastMeter = 0;
  setInterval(() => {
    if (!S.ctx || !S.src) return;
    const v = S.video, playing = v && !v.paused && !v.ended && v.readyState > 2;
    const now = performance.now();
    if (!playing) { if (now - lastMeter > 250) { lastMeter = now; post({ type: 'meter', p: 0, r: 0, l: 0, m: 0, h: 0 }); } S.peak = 0; return; }
    const an = S.n.an;
    an.getFloatTimeDomainData(tbuf);
    let pk = 0, sum = 0;
    for (let i = 0; i < tbuf.length; i++) { const a = Math.abs(tbuf[i]); if (a > pk) pk = a; sum += tbuf[i] * tbuf[i]; }
    if (!fbuf) fbuf = new Uint8Array(an.frequencyBinCount);
    an.getByteFrequencyData(fbuf);
    const hz = S.ctx.sampleRate / an.fftSize, avg = (f0, f1) => {
      let a = Math.floor(f0 / hz), b = Math.min(fbuf.length - 1, Math.ceil(f1 / hz)), s = 0;
      for (let i = a; i <= b; i++) s += fbuf[i]; return s / ((b - a + 1) * 255);
    };
    S.peak = pk; lastMeter = now;
    post({ type: 'meter', p: +pk.toFixed(3), r: +Math.sqrt(sum / tbuf.length).toFixed(3), l: +avg(20, 250).toFixed(3), m: +avg(250, 4000).toFixed(3), h: +avg(4000, 16000).toFixed(3) });
  }, 33);

  setInterval(() => {
    ensure();
    const v = S.video;
    if (S.src && v && !v.paused && !v.muted && v.volume > 0 && v.currentTime > 1 && S.ctx.state === 'running') {
      S.silence = S.peak < 0.0003 ? S.silence + 0.5 : 0;
      if (S.silence >= 8 && !S.warned) { S.warned = true; post({ type: 'status', state: 'nosignal' }); }
    } else S.silence = 0;
  }, 500);

  window.addEventListener('message', ev => {
    if (ev.origin !== PARENT) return;
    const m = ev.data;
    if (!m || m.__adr !== 1) return;
    switch (m.cmd) {
      case 'init': S.deck = m.deck; ensure(); post(state()); break;
      case 'set': setParams(m.p || {}); break;
      case 'output': applyOutput(m.cfg || {}); break;
      case 'tone': tone(m.target); break;
      case 'devices': labels().then(d => post({ type: 'devices', list: d.filter(x => x.kind === 'audiooutput').map(x => x.label) })); break;
      default: break;
    }
  });
})();
