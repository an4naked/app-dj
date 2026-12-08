'use strict';
/* ADRmixer · deck: YouTube o archivo local + transporte, cues, loops, FX, BPM, kick y forma de onda sobre el vídeo */
(function () {
  const ADR = window.ADR, { $, h, clamp, fmt, store } = ADR;
  const bpmMap = store.get('bpm', {});
  const NHOT = 8, WAVE_N = 240;
  const ERR = {
    2: 'ID de vídeo no válido', 5: 'Error del reproductor HTML5', 100: 'Vídeo no encontrado o privado',
    101: 'El propietario no permite insertar este vídeo', 150: 'El propietario no permite insertar este vídeo',
    153: 'YouTube ha rechazado la petición del reproductor; revisa tu conexión y reinicia la app'
  };
  const dummy = () => ({ dummy: true, getPlayerState: () => -1, getCurrentTime: () => 0, getDuration: () => 0, setVolume() { }, playVideo() { }, pauseVideo() { }, seekTo() { }, cueVideoById() { }, setPlaybackRate() { }, getPlaybackRate: () => 1, getVideoData: () => ({}) });

  class Deck {
    constructor(id) {
      this.id = id; this.other = id === 'A' ? 'B' : 'A';
      this.root = $('#deck-' + id); this.build();
      Object.assign(this, { ready: false, pending: null, vid: null, title: '', meta: null, failed: new Set(), rate: 1, bpm: 0, autoBpm: 0, kicks: [], taps: [], synced: false, local: false, lp: null, yt: null, brk: null,
        cues: new Array(NHOT).fill(null), cuePoint: 0, loop: null, loopBeats: null, inPoint: null, t: 0, d: 0, playing: false, wave: new Array(WAVE_N).fill(null), wHead: 0, leds: {} });
      this.registerControls(); this.createPlayer();
      ADR.bus.on('meter', (id, m) => { if (id === this.id) this.pushWave(m); });
      ADR.bus.on('theme', () => this.drawWave());
      new ResizeObserver(() => this.sizeWave()).observe(this.r('wave'));
      setInterval(() => this.tick(), 40);
    }
    r(n) { return $(`[data-role="${n}"]`, this.root); }

    build() {
      const id = this.id, on = store.get('wave.' + id, true);
      this.root.innerHTML = '';
      this.root.append(
        h('div', { class: 'dhead' },
          h('span', { class: 'badge' }, id),
          h('div', { class: 'dtitle', 'data-role': 'title' }, 'Sin pista · selecciona una en la biblioteca'),
          h('div', { class: 'dbpm' }, h('i', { class: 'kdot', 'data-role': 'kdot', title: 'Se enciende con cada kick detectado' }), h('b', { 'data-role': 'ebpm' }, '--.-'), h('small', {}, 'BPM')),
          h('button', { class: 'btn xs' + (on ? ' on' : ''), 'data-role': 'wavebtn', title: 'Mostrar u ocultar el espectro sobre el vídeo' }, 'ONDA'),
          h('button', { class: 'btn xs load', 'data-role': 'load', title: 'Cargar la pista seleccionada de la biblioteca' }, 'CARGAR')),
        h('div', { class: 'dmedia' },
          h('div', { class: 'video' }, h('div', { class: 'vbox' },
            h('iframe', { id: 'yt-' + id, title: 'Reproductor ' + id, allow: 'autoplay; encrypted-media; picture-in-picture; speaker-selection; microphone', referrerpolicy: 'strict-origin-when-cross-origin' }),
            h('div', { class: 'localart', 'data-role': 'art' }, h('b', { 'data-role': 'artt' }), h('small', { 'data-role': 'arta' })),
            h('canvas', { class: 'wave', 'data-role': 'wave' }))),
          h('div', { class: 'dside' }, h('div', { class: 'tempo' },
            h('span', { class: 'lbl' }, 'TEMPO'),
            h('div', { 'data-role': 'tempo', class: 'twrap' }, h('input', { class: 'v', orient: 'vertical', type: 'range', min: 500, max: 1500, step: 5, value: 1000 })),
            h('span', { class: 'rate', 'data-role': 'rate' }, '+0.0%'), h('button', { class: 'btn xs', 'data-role': 'rateReset' }, 'RESET')))),
        h('div', { class: 'prog', 'data-role': 'prog' }, h('div', { class: 'fill', 'data-role': 'fill' }), h('div', { class: 'loopband', 'data-role': 'loopband' }), Array.from({ length: NHOT }, (_, i) => h('i', { class: 'ctick', 'data-role': 'ct' + i }))),
        h('div', { class: 'transport' },
          h('button', { class: 'btn cue', 'data-role': 'cue' }, 'CUE'), h('button', { class: 'btn play', 'data-role': 'play' }, '▶'), h('button', { class: 'btn syncb', 'data-role': 'sync' }, 'SYNC'),
          h('div', { class: 'time' }, h('span', { 'data-role': 'tcur' }, '0:00.0'), h('small', { 'data-role': 'trem' }, '-0:00.0')),
          h('div', { class: 'bpmbox' }, h('input', { type: 'number', min: 40, max: 220, step: 0.1, 'data-role': 'bpm', placeholder: 'BPM' }), h('button', { class: 'btn sm', 'data-role': 'tap' }, 'TAP'))),
        h('div', { class: 'pads' }, Array.from({ length: NHOT }, (_, i) => h('button', { class: 'pad', 'data-role': 'hot' + i }, i + 1))),
        h('div', { class: 'loops' }, h('button', { class: 'btn sm', 'data-role': 'in' }, 'IN'), h('button', { class: 'btn sm', 'data-role': 'out' }, 'OUT'), h('button', { class: 'btn sm', 'data-role': 'exit' }, 'EXIT'), [1, 2, 4, 8].map(n => h('button', { class: 'btn sm', 'data-role': 'l' + n }, n))),
        h('div', { class: 'fx' }, h('span', { class: 'lbl' }, 'FX'),
          h('button', { class: 'btn sm', 'data-role': 'fxDelay' }, 'DELAY'), h('button', { class: 'btn sm', 'data-role': 'fxBrake' }, 'BRAKE'), h('button', { class: 'btn sm', 'data-role': 'fxReverb' }, 'REVERB'),
          h('div', { 'data-role': 'fxk' })));
      this.r('wave').style.display = on ? '' : 'none';
    }

    createPlayer() {
      const id = this.id, f = $('#yt-' + id);
      if (!(window.YT && YT.Player)) { this.yt = this.player = dummy(); this.ready = true; return; }
      const q = { enablejsapi: 1, controls: 0, disablekb: 1, rel: 0, modestbranding: 1, playsinline: 1, fs: 0, iv_load_policy: 3 };
      if (/^https?:$/.test(location.protocol)) q.origin = location.origin;
      f.src = 'https://www.youtube.com/embed/?' + new URLSearchParams(q);
      this.yt = this.player = new YT.Player('yt-' + id, { events: {
        onReady: () => { this.ready = true; ADR.mixer.push(id); if (this.pending) { this.cueNow(this.pending); this.pending = null; } },
        onStateChange: e => { if (e.data === 1 || e.data === 5) this.refreshTitle(); },
        onError: e => ADR.library.onPlayerError(this, e.data) } });
    }

    registerControls() {
      const id = this.id, g = 'Deck ' + id;
      const R = (n, type, label, fn) => ADR.reg(`${id}.${n}`, type, `${g} · ${label}`, g, fn, this.r(n));
      R('play', 'button', 'Play/Pausa', () => this.togglePlay()); R('cue', 'button', 'Cue', () => this.cue()); R('sync', 'button', 'Sync', () => this.sync());
      R('tap', 'button', 'Tap BPM', () => this.tap()); R('load', 'button', 'Cargar pista seleccionada', () => ADR.library.loadSelected(id));
      R('wavebtn', 'button', 'Mostrar/ocultar espectro', () => this.toggleWave());
      for (let i = 0; i < NHOT; i++) {
        R('hot' + i, 'button', 'Hot cue ' + (i + 1), () => this.hot(i));
        this.r('hot' + i).addEventListener('contextmenu', e => { e.preventDefault(); if (!document.body.classList.contains('learn')) this.clearHot(i); });
        ADR.reg(`${id}.hotdel${i}`, 'button', `${g} · Borrar hot cue ${i + 1}`, g, () => this.clearHot(i), null);
      }
      R('in', 'button', 'Loop IN', () => this.markIn()); R('out', 'button', 'Loop OUT', () => this.markOut()); R('exit', 'button', 'Loop EXIT', () => this.exitLoop());
      ADR.reg(`${id}.lhalf`, 'button', `${g} · Loop ÷2`, g, () => this.scaleLoop(0.5), null);
      ADR.reg(`${id}.ldouble`, 'button', `${g} · Loop ×2`, g, () => this.scaleLoop(2), null);
      [1, 2, 4, 8].forEach(n => R('l' + n, 'button', `Loop ${n} tiempos`, () => this.beatLoop(n)));
      R('fxDelay', 'button', 'FX Delay', () => this.toggleFx('delay')); R('fxBrake', 'button', 'FX Brake/Start', () => this.brake()); R('fxReverb', 'button', 'FX Reverb', () => this.toggleFx('reverb'));
      this.fxKnob = new ADR.Knob(this.r('fxk'), { value: 0.5, def: 0.5, label: 'Cantidad de efecto', onInput: v => ADR.mixer.set(id, 'fxAmt', v, true) });
      ADR.reg(`${id}.fxAmt`, 'abs', `${g} · Cantidad de efecto`, g, v => this.fxKnob.set(v, true), this.r('fxk'));
      R('tempo', 'abs', 'Tempo', n => this.setRate(0.5 + n)); ADR.reg(`${id}.jog`, 'rel', `${g} · Jog (buscar)`, g, d => this.jog(d), null);
      ADR.reg(`${id}.bend`, 'rel', `${g} · Anillo jog (nudge)`, g, d => this.bend(d), null);
      const tp = $('input', this.r('tempo')); tp.addEventListener('input', () => this.setRate(tp.value / 1000));
      this.r('rateReset').addEventListener('click', () => this.setRate(1));
      this.r('bpm').addEventListener('change', e => { this.bpm = +e.target.value || 0; this.saveBpm(); });
      this.r('prog').addEventListener('click', e => { if (document.body.classList.contains('learn') || !this.d) return; const b = e.currentTarget.getBoundingClientRect(); this.seek((e.clientX - b.left) / b.width * this.d); });
    }

    /* ---- carga ---- */
    reset(item) {
      this.vid = item.ytId; this.meta = { title: item.title || '', artist: item.artist || '' }; this.title = item.title || '';
      this.cues.fill(null); this.loop = null; this.loopBeats = null; this.inPoint = null; this.cuePoint = 0; this.synced = false; this.autoBpm = 0; this.kicks = []; this.brk = null;
      this.bpm = bpmMap[this.vid] || 0; this.r('bpm').value = this.bpm || '';
      this.r('title').textContent = (item.artist ? item.artist + ' – ' : '') + (item.title || 'Cargando…');
      this.updateButtons(); this.showRate(); this.clearWave();
    }
    load(item, opts = {}) {
      if (!opts.keepFailed) this.failed = new Set();
      if (item.local) { this.useLocal(item); return; }
      if (this.local) this.useYT();
      this.reset(item); this.ready = this.ready || false;
      if (this.ready) this.cueNow(item.ytId); else this.pending = item.ytId;
    }
    useLocal(item) {
      try { this.yt.pauseVideo(); } catch (e) { /* */ }
      if (!this.lp) this.lp = new ADR.LocalPlayer(this.id);
      this.local = true; this.player = this.lp; this.ready = true; this.root.classList.add('is-local');
      this.reset(item); this.r('artt').textContent = item.title; this.r('arta').textContent = item.artist || 'Archivo local';
      this.lp.load(item.url); this.setRate(1); ADR.mixer.push(this.id); ADR.audio.applyOutput();
    }
    useYT() {
      if (this.lp) this.lp.pauseVideo();
      this.local = false; this.player = this.yt; this.ready = !!(this.yt && (this.yt.dummy || this.ytReady)); this.root.classList.remove('is-local');
      this.ready = true;
    }
    cueNow(vid) { try { this.player.cueVideoById(vid); this.setRate(1); ADR.mixer.push(this.id); } catch (e) { /* */ } }
    refreshTitle() { try { const vd = this.player.getVideoData(); if (vd && vd.title && vd.video_id === this.vid && !this.title) { this.title = vd.title; this.r('title').textContent = vd.title; } } catch (e) { /* */ } }

    /* ---- transporte ---- */
    isPlaying() { try { return this.player.getPlayerState() === 1; } catch (e) { return false; } }
    togglePlay() { if (!this.ready || !this.vid) return; this.brk = null; if (this.isPlaying()) this.player.pauseVideo(); else this.player.playVideo(); }
    seek(t) { if (this.ready && this.vid) this.player.seekTo(clamp(t, 0, this.d || t), true); }
    cue() {
      if (!this.ready || !this.vid) return;
      if (this.isPlaying()) { this.player.pauseVideo(); this.seek(this.cuePoint); } else { this.cuePoint = this.t; ADR.toast(`Deck ${this.id}: cue en ${fmt(this.t)}`, 1200); }
    }
    jog(delta) { if (this.ready && this.vid) this.seek(this.t + delta * 0.04); }
    bend(delta) {
      if (!this.ready || !this.vid || this.brk) return;
      try { this.player.setPlaybackRate(clamp(this.rate * (1 + clamp(delta * 0.004, -0.12, 0.12)), 0.25, 2)); } catch (e) { /* */ }
      clearTimeout(this._bt); this._bt = setTimeout(() => { try { this.player.setPlaybackRate(this.rate); } catch (e) { /* */ } }, 120);
    }
    setRate(r, manual = true) {
      r = clamp(r, 0.25, 2); this.rate = r; if (manual) this.synced = false;
      $('input', this.r('tempo')).value = Math.round(r * 1000);
      if (this.ready) {
        try { this.player.setPlaybackRate(r); } catch (e) { /* */ }
        setTimeout(() => { try { const a = this.player.getPlaybackRate(); if (a && Math.abs(a - r) > 0.001 && !this.brk) { this.rate = a; $('input', this.r('tempo')).value = Math.round(a * 1000); this.showRate(); } } catch (e) { /* */ } }, 200);
      }
      this.showRate();
    }
    effBpm() { return this.bpm || this.autoBpm; }
    showRate() {
      const p = (this.rate - 1) * 100, b = this.effBpm();
      this.r('rate').textContent = (p >= 0 ? '+' : '') + p.toFixed(1) + '%';
      this.r('ebpm').textContent = b ? (this.bpm ? '' : '~') + (b * this.rate).toFixed(1) : '--.-';
    }

    /* ---- BPM ---- */
    saveBpm() { if (this.vid) { if (this.bpm) bpmMap[this.vid] = this.bpm; else delete bpmMap[this.vid]; store.set('bpm', bpmMap); } this.showRate(); }
    tap() {
      const now = performance.now(); if (this.taps.length && now - this.taps[this.taps.length - 1] > 2000) this.taps = [];
      this.taps.push(now); if (this.taps.length > 8) this.taps.shift();
      if (this.taps.length >= 3) { const iv = (this.taps[this.taps.length - 1] - this.taps[0]) / (this.taps.length - 1); this.bpm = Math.round(60000 / iv * 10) / 10; this.r('bpm').value = this.bpm; this.saveBpm(); }
    }
    kick() {
      const now = performance.now(), el = this.r('kdot'); el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit');
      if (this.kicks.length && now - this.kicks[this.kicks.length - 1] > 2000) this.kicks = [];
      this.kicks.push(now); if (this.kicks.length > 24) this.kicks.shift();
      if (this.kicks.length < 6) return;
      const iv = []; for (let i = 1; i < this.kicks.length; i++) { const d = this.kicks[i] - this.kicks[i - 1]; if (d > 200 && d < 2000) iv.push(d); }
      if (iv.length < 4) return;
      iv.sort((a, b) => a - b); let bpm = 60000 / iv[Math.floor(iv.length / 2)]; while (bpm < 70) bpm *= 2; while (bpm > 180) bpm /= 2;
      bpm = Math.round(bpm / this.rate * 10) / 10;
      this.autoBpm = this.autoBpm && Math.abs(this.autoBpm - bpm) / bpm < 0.03 ? Math.round((this.autoBpm * 0.7 + bpm * 0.3) * 10) / 10 : bpm; this.showRate();
    }
    sync() {
      const o = ADR.decks[this.other], a = this.effBpm(), b = o && o.effBpm();
      if (!a || !b) { ADR.toast('Para sincronizar hace falta el BPM de ambos decks (detectado, TAP o a mano)'); return; }
      this.setRate(b * o.rate / a, false); this.synced = true;
    }

    /* ---- hot cues y loops ---- */
    hot(i) { if (!this.ready || !this.vid) return; if (this.cues[i] == null) { this.cues[i] = this.t; this.updateButtons(); } else this.seek(this.cues[i]); }
    clearHot(i) { this.cues[i] = null; this.updateButtons(); }
    markIn() { this.inPoint = this.t; ADR.toast(`Deck ${this.id}: loop IN ${fmt(this.t)}`, 1000); }
    markOut() { if (this.inPoint == null || this.t <= this.inPoint + 0.05) { ADR.toast('Marca primero IN y luego OUT'); return; } this.loop = { in: this.inPoint, out: this.t }; this.loopBeats = null; this.updateButtons(); }
    scaleLoop(f) { if (!this.loop) return; const len = (this.loop.out - this.loop.in) * f; if (len < 0.05) return; this.loop.out = this.loop.in + len; this.loopBeats = null; this.updateButtons(); }
    exitLoop() { this.loop = null; this.loopBeats = null; this.inPoint = null; this.updateButtons(); }
    beatLoop(n) {
      if (!this.vid) return; if (this.loop && this.loopBeats === n) { this.exitLoop(); return; }
      const b = this.effBpm(); if (!b) { ADR.toast('Aún no hay BPM: espera a que se detecte, usa TAP o escríbelo'); return; }
      this.loop = { in: this.t, out: this.t + n * 60 / (b * this.rate) }; this.loopBeats = n; this.updateButtons();
    }
    led(name, on) { if (this.leds[name] !== on) { this.leds[name] = on; ADR.led(`${this.id}.${name}`, on); } }
    updateButtons() {
      for (let i = 0; i < NHOT; i++) {
        const b = this.r('hot' + i), c = this.cues[i]; b.classList.toggle('set', c != null);
        b.title = c != null ? `Salta a ${fmt(c)} · clic derecho para borrar` : 'Vacío · clic para guardar la posición actual'; this.led('hot' + i, c != null);
      }
      [1, 2, 4, 8].forEach(n => this.r('l' + n).classList.toggle('on', !!this.loop && this.loopBeats === n));
      this.r('out').classList.toggle('on', !!this.loop && this.loopBeats == null); this.led('out', !!this.loop);
      const S = ADR.mixer.S[this.id];
      this.r('fxDelay').classList.toggle('on', !!S.fxDelay); this.r('fxReverb').classList.toggle('on', !!S.fxReverb);
      this.led('fxDelay', !!S.fxDelay); this.led('fxReverb', !!S.fxReverb); this.led('fxBrake', !!this.brk);
    }

    /* ---- efectos ---- */
    toggleFx(k) {
      if (!ADR.audio.active(this.id)) { ADR.toast('Delay y reverb necesitan «Audio avanzado» (Ajustes → Audio) o una pista local'); return; }
      const key = k === 'delay' ? 'fxDelay' : 'fxReverb'; ADR.mixer.set(this.id, key, !ADR.mixer.S[this.id][key]); this.updateButtons();
    }
    brake() {
      if (!this.ready || !this.vid) return;
      clearInterval(this._bk);
      const floor = this.local ? 0.05 : 0.25, p = this.player, cur = () => { try { return p.getPlaybackRate() || this.rate; } catch (e) { return this.rate; } };
      if (this.local) p.a.preservesPitch = false;
      const ramp = (from, to, ms, done) => { const t0 = performance.now(); this._bk = setInterval(() => { const k = Math.min(1, (performance.now() - t0) / ms); try { p.setPlaybackRate(from + (to - from) * k); } catch (e) { /* */ } if (k >= 1) { clearInterval(this._bk); done(); } }, 30); };
      if (this.isPlaying() && !this.brk) {
        this.brk = 'braking'; this.updateButtons();
        ramp(cur(), floor, 1100, () => { p.pauseVideo(); this.brk = 'stopped'; this.updateButtons(); });
      } else {
        this.brk = 'starting'; this.updateButtons(); try { p.setPlaybackRate(floor); } catch (e) { /* */ } p.playVideo();
        ramp(floor, this.rate, 650, () => { this.brk = null; if (this.local) p.a.preservesPitch = true; try { p.setPlaybackRate(this.rate); } catch (e) { /* */ } this.updateButtons(); });
      }
    }

    /* ---- espectro sobre el vídeo ---- */
    toggleWave() { const cv = this.r('wave'), on = cv.style.display === 'none'; cv.style.display = on ? '' : 'none'; this.r('wavebtn').classList.toggle('on', on); store.set('wave.' + this.id, on); if (on) this.sizeWave(); }
    sizeWave() { const cv = this.r('wave'), dpr = window.devicePixelRatio || 1; cv.width = Math.round(cv.clientWidth * dpr); cv.height = Math.round(cv.clientHeight * dpr); this.drawWave(); }
    clearWave() { this.wave.fill(null); this.drawWave(); }
    pushWave(m) { this.wave[this.wHead] = m; this.wHead = (this.wHead + 1) % WAVE_N; if (m.k) this.kick(); this.drawWave(); }
    drawWave() {
      const cv = this.r('wave'); if (!cv || !cv.width) return;
      const c = cv.getContext('2d'), w = cv.width, hgt = cv.height, mid = hgt / 2, cs = getComputedStyle(document.documentElement), dpr = window.devicePixelRatio || 1;
      c.clearRect(0, 0, w, hgt); c.fillStyle = 'rgba(0,0,0,.35)'; c.fillRect(0, 0, w, hgt);
      const dx = w / WAVE_N, acc = cs.getPropertyValue(this.id === 'A' ? '--a' : '--b') || '#fff';
      for (let i = 0; i < WAVE_N; i++) {
        const s = this.wave[(this.wHead + i) % WAVE_N]; if (!s) continue;
        const amp = Math.min(1, Math.sqrt(s.p) * 1.15) * mid * 0.95;
        c.fillStyle = `rgb(${Math.min(255, 70 + s.l * 520) | 0},${Math.min(255, 60 + s.m * 640) | 0},${Math.min(255, 70 + s.h * 1100) | 0})`; c.fillRect(i * dx, mid - amp, Math.ceil(dx), Math.max(1, amp * 2));
        if (s.k) { c.fillStyle = '#ffffff'; c.fillRect(i * dx - dpr, 0, Math.ceil(dx) + 2 * dpr, hgt); c.fillStyle = acc; c.fillRect(i * dx - dpr, hgt - 6 * dpr, Math.ceil(dx) + 2 * dpr, 6 * dpr); }
      }
      c.fillStyle = acc; c.fillRect(w - 2 * dpr, 0, 2 * dpr, hgt);
      if (!ADR.audio.active(this.id)) { c.fillStyle = 'rgba(255,255,255,.8)'; c.font = `${Math.round(hgt * 0.16)}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('Espectro: activa Audio avanzado', w / 2, mid); }
    }

    /* ---- actualización periódica ---- */
    tick() {
      if (!this.ready || !this.vid) return;
      let t = 0, d = 0, playing = false;
      try { t = this.player.getCurrentTime() || 0; d = this.player.getDuration() || 0; playing = this.player.getPlayerState() === 1; } catch (e) { return; }
      this.t = t; this.d = d; this.playing = playing;
      if (this.loop && playing && t >= this.loop.out - 0.02) this.seek(this.loop.in);
      if (!this.title) this.refreshTitle();
      this.r('tcur').textContent = fmt(t); this.r('trem').textContent = '-' + fmt(d - t); this.r('fill').style.width = (d ? t / d * 100 : 0) + '%';
      const pb = this.r('play'); pb.textContent = playing ? '⏸' : '▶'; pb.classList.toggle('on', playing);
      const lb = this.r('loopband');
      if (this.loop && d) { lb.style.display = 'block'; lb.style.left = this.loop.in / d * 100 + '%'; lb.style.width = (this.loop.out - this.loop.in) / d * 100 + '%'; } else lb.style.display = 'none';
      for (let i = 0; i < NHOT; i++) { const c = this.r('ct' + i); if (this.cues[i] != null && d) { c.style.display = 'block'; c.style.left = this.cues[i] / d * 100 + '%'; } else c.style.display = 'none'; }
      this.led('play', playing); this.led('cue', !playing && Math.abs(t - this.cuePoint) < 0.1); this.led('sync', this.synced); this.r('sync').classList.toggle('on', this.synced);
    }
  }
  ADR.Deck = Deck; ADR.ytErr = ERR; ADR.decks = {};
})();
