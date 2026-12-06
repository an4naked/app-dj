'use strict';
/* ADRmixer · deck: reproductor de YouTube + transporte, cues, loops, BPM y forma de onda en directo */
(function () {
  const ADR = window.ADR, { $, h, clamp, fmt, store } = ADR;
  const bpmMap = store.get('bpm', {});
  const NHOT = 8, WAVE_N = 240;

  const ERR = {
    2: 'ID de vídeo no válido', 5: 'Error del reproductor HTML5', 100: 'Vídeo no encontrado o privado',
    101: 'El propietario no permite insertar este vídeo', 150: 'El propietario no permite insertar este vídeo',
    153: 'YouTube ha rechazado la petición del reproductor; revisa tu conexión y reinicia la app'
  };

  // reproductor "mudo" para poder usar la interfaz aunque YouTube no cargue (sin conexión)
  const dummy = () => ({
    dummy: true, getPlayerState: () => -1, getCurrentTime: () => 0, getDuration: () => 0, setVolume() { }, playVideo() { }, pauseVideo() { },
    seekTo() { }, cueVideoById() { }, setPlaybackRate() { }, getPlaybackRate: () => 1, getVideoData: () => ({})
  });

  class Deck {
    constructor(id) {
      this.id = id; this.other = id === 'A' ? 'B' : 'A';
      this.root = $('#deck-' + id); this.build();
      this.ready = false; this.pending = null; this.vid = null; this.title = ''; this.meta = null; this.failed = new Set();
      this.rate = 1; this.bendUntil = 0; this.bpm = 0; this.taps = []; this.synced = false;
      this.cues = new Array(NHOT).fill(null); this.cuePoint = 0; this.loop = null; this.loopBeats = null; this.inPoint = null;
      this.t = 0; this.d = 0; this.playing = false; this.wave = new Array(WAVE_N).fill(null); this.wHead = 0;
      this.leds = {};
      this.registerControls();
      this.createPlayer();
      ADR.bus.on('meter', (id, m) => { if (id === this.id) this.pushWave(m); });
      ADR.bus.on('theme', () => this.drawWave());
      new ResizeObserver(() => this.sizeWave()).observe(this.r('wave'));
      setInterval(() => this.tick(), 40);
    }
    r(n) { return $(`[data-role="${n}"]`, this.root); }

    build() {
      const id = this.id;
      this.root.innerHTML = '';
      this.root.append(
        h('div', { class: 'dhead' },
          h('span', { class: 'badge' }, id),
          h('div', { class: 'dtitle', 'data-role': 'title' }, 'Sin pista · selecciona una en la biblioteca'),
          h('div', { class: 'dbpm' }, h('b', { 'data-role': 'ebpm' }, '--.-'), h('small', {}, 'BPM')),
          h('button', { class: 'btn sm load', 'data-role': 'load', title: 'Cargar la pista seleccionada de la biblioteca' }, 'CARGAR')),
        h('div', { class: 'dmedia' },
          h('div', { class: 'video' }, h('iframe', { id: 'yt-' + id, title: 'Reproductor ' + id, allow: 'autoplay; encrypted-media; picture-in-picture; speaker-selection; microphone', referrerpolicy: 'strict-origin-when-cross-origin' })),
          h('div', { class: 'dside' },
            h('div', { class: 'jog', 'data-role': 'jog', title: 'Arrastra para buscar en la pista' }, h('div', { class: 'plat', 'data-role': 'plat' }, h('i', {}))),
            h('div', { class: 'tempo' },
              h('span', { class: 'lbl' }, 'TEMPO'),
              h('div', { 'data-role': 'tempo', class: 'twrap' }, h('input', { class: 'v', orient: 'vertical', type: 'range', min: 500, max: 1500, step: 5, value: 1000 })),
              h('span', { class: 'rate', 'data-role': 'rate' }, '+0.0%'),
              h('button', { class: 'btn xs', 'data-role': 'rateReset' }, 'RESET')))),
        h('canvas', { class: 'wave', 'data-role': 'wave' }),
        h('div', { class: 'prog', 'data-role': 'prog' },
          h('div', { class: 'fill', 'data-role': 'fill' }), h('div', { class: 'loopband', 'data-role': 'loopband' }),
          Array.from({ length: NHOT }, (_, i) => h('i', { class: 'ctick', 'data-role': 'ct' + i }))),
        h('div', { class: 'transport' },
          h('button', { class: 'btn cue', 'data-role': 'cue' }, 'CUE'),
          h('button', { class: 'btn play', 'data-role': 'play' }, '▶'),
          h('button', { class: 'btn syncb', 'data-role': 'sync' }, 'SYNC'),
          h('div', { class: 'time' }, h('span', { 'data-role': 'tcur' }, '0:00.0'), h('small', { 'data-role': 'trem' }, '-0:00.0')),
          h('div', { class: 'bpmbox' }, h('input', { type: 'number', min: 40, max: 220, step: 0.1, 'data-role': 'bpm', placeholder: 'BPM' }), h('button', { class: 'btn sm', 'data-role': 'tap' }, 'TAP'))),
        h('div', { class: 'pads' }, Array.from({ length: NHOT }, (_, i) => h('button', { class: 'pad', 'data-role': 'hot' + i }, i + 1))),
        h('div', { class: 'loops' },
          h('button', { class: 'btn sm', 'data-role': 'in' }, 'IN'), h('button', { class: 'btn sm', 'data-role': 'out' }, 'OUT'), h('button', { class: 'btn sm', 'data-role': 'exit' }, 'EXIT'),
          [1, 2, 4, 8].map(n => h('button', { class: 'btn sm', 'data-role': 'l' + n }, n))));
    }

    createPlayer() {
      const id = this.id, f = $('#yt-' + id);
      if (!(window.YT && YT.Player)) { this.player = dummy(); this.ready = true; return; }
      const q = { enablejsapi: 1, controls: 0, disablekb: 1, rel: 0, modestbranding: 1, playsinline: 1, fs: 0, iv_load_policy: 3 };
      if (/^https?:$/.test(location.protocol)) q.origin = location.origin;
      f.src = 'https://www.youtube.com/embed/?' + new URLSearchParams(q);
      this.player = new YT.Player('yt-' + id, {
        events: {
          onReady: () => { this.ready = true; ADR.mixer.push(id); if (this.pending) { this.cueNow(this.pending); this.pending = null; } },
          onStateChange: e => { if (e.data === 1 || e.data === 5) this.refreshTitle(); },
          onError: e => ADR.library.onPlayerError(this, e.data)
        }
      });
    }

    registerControls() {
      const id = this.id, g = 'Deck ' + id;
      const R = (n, type, label, fn) => ADR.reg(`${id}.${n}`, type, `${g} · ${label}`, g, fn, this.r(n));
      R('play', 'button', 'Play/Pausa', () => this.togglePlay());
      R('cue', 'button', 'Cue', () => this.cue());
      R('sync', 'button', 'Sync', () => this.sync());
      R('tap', 'button', 'Tap BPM', () => this.tap());
      R('load', 'button', 'Cargar pista seleccionada', () => ADR.library.loadSelected(id));
      for (let i = 0; i < NHOT; i++) {
        R('hot' + i, 'button', 'Hot cue ' + (i + 1), () => this.hot(i));
        this.r('hot' + i).addEventListener('contextmenu', e => { e.preventDefault(); if (!document.body.classList.contains('learn')) this.clearHot(i); });
        ADR.reg(`${id}.hotdel${i}`, 'button', `${g} · Borrar hot cue ${i + 1}`, g, () => this.clearHot(i), null);
      }
      R('in', 'button', 'Loop IN', () => this.markIn());
      R('out', 'button', 'Loop OUT', () => this.markOut());
      R('exit', 'button', 'Loop EXIT', () => this.exitLoop());
      ADR.reg(`${id}.lhalf`, 'button', `${g} · Loop ÷2`, g, () => this.scaleLoop(0.5), null);
      ADR.reg(`${id}.ldouble`, 'button', `${g} · Loop ×2`, g, () => this.scaleLoop(2), null);
      [1, 2, 4, 8].forEach(n => R('l' + n, 'button', `Loop ${n} tiempos`, () => this.beatLoop(n)));
      R('tempo', 'abs', 'Tempo', n => this.setRate(0.5 + n));
      R('jog', 'rel', 'Jog (buscar)', d => this.jog(d));
      ADR.reg(`${id}.bend`, 'rel', `${g} · Anillo jog (nudge)`, g, d => this.bend(d), null);
      const tp = $('input', this.r('tempo'));
      tp.addEventListener('input', () => this.setRate(tp.value / 1000));
      this.r('rateReset').addEventListener('click', () => this.setRate(1));
      this.r('bpm').addEventListener('change', e => { this.bpm = +e.target.value || 0; this.saveBpm(); });
      this.r('prog').addEventListener('click', e => {
        if (document.body.classList.contains('learn') || !this.d) return;
        const b = e.currentTarget.getBoundingClientRect(); this.seek((e.clientX - b.left) / b.width * this.d);
      });
      const jog = this.r('jog'); let lastX = null;
      jog.addEventListener('pointerdown', e => { lastX = e.clientX; jog.setPointerCapture(e.pointerId); });
      jog.addEventListener('pointermove', e => { if (lastX == null) return; const dx = e.clientX - lastX; lastX = e.clientX; this.jog(dx * 0.6); });
      const end = () => { lastX = null; }; jog.addEventListener('pointerup', end); jog.addEventListener('pointercancel', end);
    }

    /* ---- carga ---- */
    load(item, opts = {}) {
      const vid = item.ytId || item.id;
      if (!opts.keepFailed) this.failed = new Set();
      this.vid = vid; this.meta = { title: item.title || '', artist: item.artist || '', src: item.src || null };
      this.title = item.title || ''; this.cues.fill(null); this.loop = null; this.loopBeats = null; this.inPoint = null; this.cuePoint = 0; this.synced = false;
      this.bpm = bpmMap[vid] || 0; this.r('bpm').value = this.bpm || '';
      this.r('title').textContent = (item.artist ? item.artist + ' – ' : '') + (item.title || 'Cargando…');
      this.updateButtons(); this.showRate(); this.clearWave();
      if (this.ready) this.cueNow(vid); else this.pending = vid;
    }
    cueNow(vid) { try { this.player.cueVideoById(vid); this.setRate(1); ADR.mixer.push(this.id); } catch (e) { /* */ } }
    refreshTitle() {
      try {
        const vd = this.player.getVideoData();
        if (vd && vd.title && vd.video_id === this.vid && !this.title) { this.title = vd.title; this.r('title').textContent = vd.title; }
      } catch (e) { /* */ }
    }

    /* ---- transporte ---- */
    isPlaying() { try { return this.player.getPlayerState() === 1; } catch (e) { return false; } }
    togglePlay() {
      if (!this.ready || !this.vid) return;
      if (this.isPlaying()) this.player.pauseVideo(); else { this.player.playVideo(); }
    }
    seek(t) { if (this.ready && this.vid) this.player.seekTo(clamp(t, 0, this.d || t), true); }
    cue() {
      if (!this.ready || !this.vid) return;
      if (this.isPlaying()) { this.player.pauseVideo(); this.seek(this.cuePoint); }
      else { this.cuePoint = this.t; ADR.toast(`Deck ${this.id}: cue en ${fmt(this.t)}`, 1200); }
    }
    jog(delta) { if (this.ready && this.vid) this.seek(this.t + delta * 0.04); }
    bend(delta) {
      if (!this.ready || !this.vid) return;
      const f = clamp(delta * 0.004, -0.12, 0.12);
      try { this.player.setPlaybackRate(clamp(this.rate * (1 + f), 0.25, 2)); } catch (e) { /* */ }
      clearTimeout(this._bt); this._bt = setTimeout(() => { try { this.player.setPlaybackRate(this.rate); } catch (e) { /* */ } }, 120);
    }
    setRate(r, manual = true) {
      r = clamp(r, 0.25, 2); this.rate = r; if (manual) this.synced = false;
      $('input', this.r('tempo')).value = Math.round(r * 1000);
      if (this.ready) {
        try { this.player.setPlaybackRate(r); } catch (e) { /* */ }
        setTimeout(() => {
          try { const a = this.player.getPlaybackRate(); if (a && Math.abs(a - r) > 0.001) { this.rate = a; $('input', this.r('tempo')).value = Math.round(a * 1000); this.showRate(); } } catch (e) { /* */ }
        }, 200);
      }
      this.showRate();
    }
    showRate() {
      const p = (this.rate - 1) * 100;
      this.r('rate').textContent = (p >= 0 ? '+' : '') + p.toFixed(1) + '%';
      this.r('ebpm').textContent = this.bpm ? (this.bpm * this.rate).toFixed(1) : '--.-';
    }

    /* ---- BPM ---- */
    saveBpm() { if (this.vid) { if (this.bpm) bpmMap[this.vid] = this.bpm; else delete bpmMap[this.vid]; store.set('bpm', bpmMap); } this.showRate(); }
    tap() {
      const now = performance.now();
      if (this.taps.length && now - this.taps[this.taps.length - 1] > 2000) this.taps = [];
      this.taps.push(now); if (this.taps.length > 8) this.taps.shift();
      if (this.taps.length >= 3) {
        const iv = (this.taps[this.taps.length - 1] - this.taps[0]) / (this.taps.length - 1);
        this.bpm = Math.round(60000 / iv * 10) / 10; this.r('bpm').value = this.bpm; this.saveBpm();
      }
    }
    sync() {
      const o = ADR.decks[this.other];
      if (!this.bpm || !o || !o.bpm) { ADR.toast('Para sincronizar indica el BPM de ambos decks (TAP o a mano)'); return; }
      this.setRate(o.bpm * o.rate / this.bpm, false); this.synced = true;
    }

    /* ---- hot cues y loops ---- */
    hot(i) {
      if (!this.ready || !this.vid) return;
      if (this.cues[i] == null) { this.cues[i] = this.t; this.updateButtons(); } else this.seek(this.cues[i]);
    }
    clearHot(i) { this.cues[i] = null; this.updateButtons(); }
    markIn() { this.inPoint = this.t; ADR.toast(`Deck ${this.id}: loop IN ${fmt(this.t)}`, 1000); }
    markOut() {
      if (this.inPoint == null || this.t <= this.inPoint + 0.05) { ADR.toast('Marca primero IN y luego OUT'); return; }
      this.loop = { in: this.inPoint, out: this.t }; this.loopBeats = null; this.updateButtons();
    }
    scaleLoop(f) { if (!this.loop) return; const len = (this.loop.out - this.loop.in) * f; if (len < 0.05) return; this.loop.out = this.loop.in + len; this.loopBeats = null; this.updateButtons(); }
    exitLoop() { this.loop = null; this.loopBeats = null; this.inPoint = null; this.updateButtons(); }
    beatLoop(n) {
      if (!this.vid) return;
      if (this.loop && this.loopBeats === n) { this.exitLoop(); return; }
      if (!this.bpm) { ADR.toast('Indica el BPM del deck (TAP o a mano) para usar loops por tiempos'); return; }
      this.loop = { in: this.t, out: this.t + n * 60 / this.bpm }; this.loopBeats = n; this.updateButtons();
    }
    led(name, on) { if (this.leds[name] !== on) { this.leds[name] = on; ADR.led(`${this.id}.${name}`, on); } }
    updateButtons() {
      for (let i = 0; i < NHOT; i++) {
        const b = this.r('hot' + i), c = this.cues[i];
        b.classList.toggle('set', c != null);
        b.title = c != null ? `Salta a ${fmt(c)} · clic derecho para borrar` : 'Vacío · clic para guardar la posición actual';
        this.led('hot' + i, c != null);
      }
      [1, 2, 4, 8].forEach(n => this.r('l' + n).classList.toggle('on', !!this.loop && this.loopBeats === n));
      this.r('out').classList.toggle('on', !!this.loop && this.loopBeats == null);
      this.led('out', !!this.loop);
    }

    /* ---- forma de onda en directo ---- */
    sizeWave() {
      const cv = this.r('wave'), dpr = window.devicePixelRatio || 1;
      cv.width = Math.max(1, Math.round(cv.clientWidth * dpr)); cv.height = Math.max(1, Math.round(cv.clientHeight * dpr));
      this.drawWave();
    }
    clearWave() { this.wave.fill(null); this.drawWave(); }
    pushWave(m) { this.wave[this.wHead] = m; this.wHead = (this.wHead + 1) % WAVE_N; this.drawWave(); }
    drawWave() {
      const cv = this.r('wave'); if (!cv || !cv.width) return;
      const c = cv.getContext('2d'), w = cv.width, hgt = cv.height, mid = hgt / 2, cs = getComputedStyle(document.documentElement);
      c.clearRect(0, 0, w, hgt);
      c.fillStyle = 'rgba(128,128,128,.16)'; c.fillRect(0, mid - 0.5, w, 1);
      const dx = w / WAVE_N;
      for (let i = 0; i < WAVE_N; i++) {
        const s = this.wave[(this.wHead + i) % WAVE_N]; if (!s) continue;
        const amp = Math.min(1, Math.sqrt(s.p) * 1.15) * mid * 0.95;
        const r = Math.min(255, 70 + s.l * 520), g = Math.min(255, 60 + s.m * 640), b = Math.min(255, 70 + s.h * 1100);
        c.fillStyle = `rgb(${r | 0},${g | 0},${b | 0})`; c.fillRect(i * dx, mid - amp, Math.ceil(dx), Math.max(1, amp * 2));
      }
      c.fillStyle = cs.getPropertyValue(this.id === 'A' ? '--a' : '--b') || '#fff'; c.fillRect(w - 2 * (window.devicePixelRatio || 1), 0, 2 * (window.devicePixelRatio || 1), hgt);
      if (!ADR.audio.cfg.advanced) {
        c.fillStyle = 'rgba(128,128,128,.7)'; c.font = `${Math.round(hgt * 0.34)}px sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.fillText('Forma de onda en directo: activa «Audio avanzado» en Ajustes', w / 2, mid);
      }
    }

    /* ---- actualización periódica ---- */
    tick() {
      if (!this.ready || !this.vid) return;
      let t = 0, d = 0, playing = false;
      try { t = this.player.getCurrentTime() || 0; d = this.player.getDuration() || 0; playing = this.player.getPlayerState() === 1; } catch (e) { return; }
      this.t = t; this.d = d; this.playing = playing;
      if (this.loop && playing && t >= this.loop.out - 0.02) this.seek(this.loop.in);
      if (!this.title) this.refreshTitle();
      this.r('tcur').textContent = fmt(t); this.r('trem').textContent = '-' + fmt(d - t);
      this.r('fill').style.width = (d ? t / d * 100 : 0) + '%';
      const pb = this.r('play'); pb.textContent = playing ? '⏸' : '▶'; pb.classList.toggle('on', playing);
      const lb = this.r('loopband');
      if (this.loop && d) { lb.style.display = 'block'; lb.style.left = this.loop.in / d * 100 + '%'; lb.style.width = (this.loop.out - this.loop.in) / d * 100 + '%'; } else lb.style.display = 'none';
      for (let i = 0; i < NHOT; i++) {
        const c = this.r('ct' + i);
        if (this.cues[i] != null && d) { c.style.display = 'block'; c.style.left = this.cues[i] / d * 100 + '%'; } else c.style.display = 'none';
      }
      if (playing) this.r('plat').style.transform = `rotate(${(t * 120 * this.rate) % 360}deg)`;
      this.led('play', playing); this.led('cue', !playing && Math.abs(t - this.cuePoint) < 0.1); this.led('sync', this.synced);
      this.r('sync').classList.toggle('on', this.synced);
    }
  }
  ADR.Deck = Deck; ADR.ytErr = ERR;
  ADR.decks = {};
})();
