'use strict';
/* ADRmixer · mixer: ganancia, EQ, filtro, faders, crossfader, master y auriculares */
(function () {
  const ADR = window.ADR, { $, h, clamp, store } = ADR;
  const DEFAULTS = { master: 0.8, phones: 0.7, phonesMix: 0.5, xf: 0.5, curve: 'dj' };
  const chan = () => ({ gain: 0.5, hi: 0.5, mid: 0.5, low: 0.5, filter: 0.5, vol: 0.8, pfl: false, fxDelay: false, fxReverb: false, fxAmt: 0.5 });

  const db2g = db => Math.pow(10, db / 20);
  const eqDb = n => (n < 0.5 ? -40 * (1 - 2 * n) : 9 * (2 * n - 1));        // 0 = anulado, 0.5 = 0 dB, 1 = +9 dB
  const taper = n => Math.pow(clamp(n, 0, 1), 1.6);
  const masterTaper = n => (n <= 0.8 ? n / 0.8 : 1 + (n - 0.8) * 1.25);      // 0.8 = ganancia unidad

  const Mixer = {
    S: Object.assign({ A: chan(), B: chan() }, DEFAULTS, store.get('mixer', {})),
    knobs: {}, raf: null, fadeRaf: null, meterPeaks: { A: 0, B: 0 },

    save() { const { master, phones, phonesMix, curve } = this.S; store.set('mixer', { master, phones, phonesMix, curve }); },

    curveGains() {
      const x = this.S.xf, c = this.S.curve;
      if (c === 'smooth') return { A: Math.cos(x * Math.PI / 2), B: Math.sin(x * Math.PI / 2) };
      if (c === 'cut') return { A: x < 0.98 ? 1 : 0, B: x > 0.02 ? 1 : 0 };
      return { A: x <= 0.5 ? 1 : 2 * (1 - x), B: x >= 0.5 ? 1 : 2 * x };
    },
    paramsFor(id) {
      const s = this.S[id], S = this.S;
      const vol = this.curveGains()[id] * taper(s.vol) * masterTaper(S.master);
      const ph = taper(S.phones);
      const mix = S.phonesMix;
      return {
        trim: db2g((s.gain - 0.5) * 24), low: eqDb(s.low), mid: eqDb(s.mid), high: eqDb(s.hi), filter: (s.filter - 0.5) * 2,
        fxDelay: s.fxDelay ? 0.25 + s.fxAmt * 0.75 : 0, fxReverb: s.fxReverb ? 0.25 + s.fxAmt * 0.75 : 0, fxTime: 0.2 + s.fxAmt * 0.6,
        vol, cuePre: s.pfl ? ph * (mix <= 0.5 ? 1 : 2 * (1 - mix)) : 0, cuePost: ph * (mix >= 0.5 ? 1 : 2 * mix)
      };
    },
    push(id) {
      const d = ADR.decks && ADR.decks[id]; if (!d || !d.ready) return;
      const p = this.paramsFor(id);
      if (ADR.audio.active(id)) {
        if (!d.local) { try { d.player.setVolume(100); } catch (e) { /* */ } }
        ADR.audio.send(id, { cmd: 'set', p });
      } else {
        try { d.player.setVolume(Math.round(clamp(p.vol, 0, 1) * 100)); } catch (e) { /* */ }
      }
    },
    refreshAll() { this.push('A'); this.push('B'); },

    set(id, key, v, fromUi) {
      this.S[id][key] = v;
      const k = this.knobs[id + '.' + key];
      if (k && !fromUi) k.set(v, false);
      if (key === 'vol') { const f = $('#fader-' + id); if (f) f.value = Math.round(v * 1000); }
      this.push(id);
      if (key === 'pfl' || key === 'vol') this.paintPfl();
      if (key === 'fxDelay' || key === 'fxReverb') { const d = ADR.decks[id]; if (d) d.updateButtons(); }
    },
    setGlobal(key, v, fromUi) {
      this.S[key] = v;
      const k = this.knobs[key];
      if (k && !fromUi) k.set(v, false);
      if (key === 'xf') { const f = $('#xfader'); if (f) f.value = Math.round(v * 1000); }
      if (key !== 'xf') this.save();
      this.refreshAll();
    },
    setXf(n, keepFade) {
      if (!keepFade && this.fadeRaf) { cancelAnimationFrame(this.fadeRaf); this.fadeRaf = null; }
      this.setGlobal('xf', clamp(n, 0, 1));
    },
    fade(to) {
      if (this.fadeRaf) cancelAnimationFrame(this.fadeRaf);
      const dest = ADR.decks[to === 0 ? 'A' : 'B'];
      if (dest && dest.ready && dest.vid && !dest.isPlaying()) dest.player.playVideo();
      const from = this.S.xf, dur = clamp(+ADR.store.get('fadeTime', 8) || 8, 1, 60) * 1000, t0 = performance.now();
      const step = now => {
        const p = clamp((now - t0) / dur, 0, 1);
        this.setXf(from + (to - from) * p, true);
        this.fadeRaf = p < 1 ? requestAnimationFrame(step) : null;
      };
      this.fadeRaf = requestAnimationFrame(step);
    },
    togglePfl(id) {
      if (!ADR.audio.cueAvailable()) { ADR.toast('Para usar auriculares activa «Audio avanzado» y configura la salida en Ajustes → Audio', 4500); return; }
      this.set(id, 'pfl', !this.S[id].pfl);
    },
    paintPfl() {
      ['A', 'B'].forEach(id => {
        const b = $('#pfl-' + id); if (b) b.classList.toggle('on', this.S[id].pfl);
        ADR.led(id + '.pfl', this.S[id].pfl);
      });
    },

    /* ---- construcción de la interfaz ---- */
    build(root) {
      const row = (label, key) => h('div', { class: 'mx-row' },
        h('div', { class: 'k a', id: `k-A-${key}` }), h('span', { class: 'mx-lbl' }, label), h('div', { class: 'k b', id: `k-B-${key}` }));
      root.append(
        h('div', { class: 'mic', id: 'micbox' },
          h('button', { class: 'btn xs', id: 'micBtn', title: 'Activar o desactivar el micrófono' }, 'MIC'),
          h('div', { class: 'micmeter', id: 'micMeter' }, h('i', {}))),
        h('div', { class: 'mx-title' }, 'MIXER'),
        h('div', { class: 'mx-top' },
          h('div', { class: 'mx-k' }, h('div', { class: 'k', id: 'k-master' }), h('span', {}, 'MASTER')),
          h('div', { class: 'mx-k' }, h('div', { class: 'k', id: 'k-phones' }), h('span', {}, 'AURIC.')),
          h('div', { class: 'mx-k' }, h('div', { class: 'k', id: 'k-phonesMix' }), h('span', {}, 'CUE·MST'))),
        h('div', { class: 'mx-knobs' }, row('GAIN', 'gain'), row('HI', 'hi'), row('MID', 'mid'), row('LOW', 'low'), row('FILTRO', 'filter')),
        h('div', { class: 'mx-faders' },
          this.strip('A'),
          h('div', { class: 'mx-mid' }, h('div', { class: 'mx-xlabel' }, 'VOL')),
          this.strip('B')),
        h('div', { class: 'mx-xf' },
          h('div', { class: 'mx-xrow' },
            h('button', { id: 'fadeA', class: 'btn sm a', title: 'Fundido automático hacia A' }, '◀ A'),
            h('span', { class: 'mx-xlabel' }, 'CROSSFADER'),
            h('button', { id: 'fadeB', class: 'btn sm b', title: 'Fundido automático hacia B' }, 'B ▶')),
          h('div', { id: 'wrap-xf', class: 'xfwrap' }, h('input', { id: 'xfader', type: 'range', min: 0, max: 1000, value: 500 }))));

      const mk = (id, ctlId, label, group, opts) => {
        const el = $('#' + id, root);
        const m = id.match(/^k-([AB])-(\w+)$/);
        const deck = m ? m[1] : null, key = m ? m[2] : id.slice(2);
        const knob = new ADR.Knob(el, Object.assign({ label, onInput: v => (deck ? this.set(deck, key, v, true) : this.setGlobal(key, v, true)) }, opts));
        this.knobs[deck ? deck + '.' + key : key] = knob;
        ADR.reg(ctlId, 'abs', label, group, v => knob.set(v, true), el);
      };
      ['A', 'B'].forEach(d => {
        const s = this.S[d];
        [['gain', 'Ganancia'], ['hi', 'Agudos'], ['mid', 'Medios'], ['low', 'Graves'], ['filter', 'Filtro']].forEach(([key, name]) =>
          mk(`k-${d}-${key}`, `${d}.${key}`, `Deck ${d} · ${name}`, 'Deck ' + d, { value: s[key], def: 0.5, center: true }));
        const wrap = $('#wrap-vol-' + d, root), fader = $('#fader-' + d, root);
        fader.value = Math.round(s.vol * 1000);
        fader.addEventListener('input', () => this.set(d, 'vol', fader.value / 1000, true));
        ADR.reg(`${d}.vol`, 'abs', `Deck ${d} · Fader de canal`, 'Deck ' + d, v => this.set(d, 'vol', v), wrap);
        ADR.reg(`${d}.pfl`, 'button', `Deck ${d} · Auriculares (PFL)`, 'Deck ' + d, () => this.togglePfl(d), $('#pfl-' + d, root));
      });
      mk('k-master', 'master', 'Volumen master', 'Mixer', { value: this.S.master, def: 0.8 });
      mk('k-phones', 'phones', 'Volumen de auriculares', 'Mixer', { value: this.S.phones, def: 0.7 });
      mk('k-phonesMix', 'phonesMix', 'Mezcla auriculares CUE/MASTER', 'Mixer', { value: this.S.phonesMix, def: 0.5, center: true });
      const xf = $('#xfader', root);
      xf.value = Math.round(this.S.xf * 1000);
      xf.addEventListener('input', () => this.setXf(xf.value / 1000));
      ADR.reg('xfade', 'abs', 'Crossfader', 'Mixer', v => this.setXf(v), $('#wrap-xf', root));
      ADR.reg('fadeA', 'button', 'Fundido automático hacia A', 'Mixer', () => this.fade(0), $('#fadeA', root));
      ADR.reg('fadeB', 'button', 'Fundido automático hacia B', 'Mixer', () => this.fade(1), $('#fadeB', root));

      const mb = $('#micBtn', root), paintMic = () => mb.classList.toggle('on', !!ADR.audio.cfg.mic.on);
      mb.addEventListener('click', () => this.toggleMic()); paintMic(); this.paintMic = paintMic;
      ADR.reg('mic', 'button', 'Micrófono on/off', 'Mixer', () => this.toggleMic(), mb);
      ADR.bus.on('mic', p => { const i = $('#micMeter i'); if (i) i.style.width = (Math.min(1, Math.sqrt(p) * 1.1) * 100).toFixed(0) + '%'; });
      ADR.bus.on('meter', (id, m) => { this.meterPeaks[id] = m; if (!this.raf) this.raf = requestAnimationFrame(() => this.paintMeters()); });
      this.paintPfl();
    },
    async toggleMic() {
      const c = ADR.audio.cfg.mic; c.on = !c.on; ADR.audio.save();
      if (c.on) await ADR.audio.startMic(); else await ADR.audio.stopMic();
      this.paintMic(); ADR.bus.emit('audio-state');
    },
    strip(d) {
      return h('div', { class: 'mx-strip ' + d.toLowerCase() },
        h('div', { class: 'mx-fwrap' },
          h('div', { class: 'meter', id: 'meter-' + d }, h('i', {})),
          h('div', { class: 'fwrap', id: 'wrap-vol-' + d }, h('input', { id: 'fader-' + d, type: 'range', min: 0, max: 1000, value: 800, class: 'v', orient: 'vertical' }))),
        h('button', { class: 'btn sm pfl', id: 'pfl-' + d, title: 'Pre-escucha en auriculares (PFL)' }, 'CUE'));
    },
    paintMeters() {
      this.raf = null;
      let top = 0;
      ['A', 'B'].forEach(id => {
        const m = this.meterPeaks[id], p = m && m.p ? Math.min(1, Math.sqrt(m.p) * 1.05) : 0;
        const el = $('#meter-' + id + ' i'); if (el) el.style.height = (p * 100).toFixed(0) + '%';
        top = Math.max(top, p * Math.min(1, this.paramsFor(id).vol));
      });
      const mm = $('#masterMeter i'); if (mm) mm.style.width = (top * 100).toFixed(0) + '%';
    }
  };
  ADR.mixer = Mixer;
})();
