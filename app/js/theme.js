'use strict';
/* ADRmixer · temas: colores, texturas y tipografía configurables */
(function () {
  const ADR = window.ADR;

  const PRESETS = {
    serato: { name: 'Serato · Oscuro', bg: '#0a0b0f', panel: '#13161d', btn: '#1e232d', text: '#e7ebf3', muted: '#8791a5', accentA: '#22d3ee', accentB: '#f472b6', warn: '#fbbf24', bgTex: 'none', bgInt: 0.5, panelTex: 'none', panelInt: 0.5, btnTex: 'glass', btnInt: 0.4 },
    traktor: { name: 'Traktor · Naranja', bg: '#0d0d0d', panel: '#171717', btn: '#262626', text: '#f1f1f1', muted: '#8c8c8c', accentA: '#ff8a00', accentB: '#35c2ff', warn: '#ffd24a', bgTex: 'carbon', bgInt: 0.45, panelTex: 'none', panelInt: 0.5, btnTex: 'brushed', btnInt: 0.5 },
    neon: { name: 'Neón', bg: '#07060f', panel: '#100e22', btn: '#1a1736', text: '#f0ecff', muted: '#8d86c2', accentA: '#00f0ff', accentB: '#ff2bd6', warn: '#faff4a', bgTex: 'grid', bgInt: 0.5, panelTex: 'none', panelInt: 0.5, btnTex: 'glass', btnInt: 0.55 },
    carbon: { name: 'Carbono', bg: '#0b0c0d', panel: '#151719', btn: '#22262a', text: '#e6e8ea', muted: '#868c93', accentA: '#4ade80', accentB: '#f87171', warn: '#fbbf24', bgTex: 'carbon', bgInt: 0.7, panelTex: 'carbon', panelInt: 0.35, btnTex: 'brushed', btnInt: 0.4 },
    claro: { name: 'Claro', bg: '#dfe3ea', panel: '#f4f6fa', btn: '#e3e7ef', text: '#1a1f2b', muted: '#5b6678', accentA: '#0891b2', accentB: '#db2777', warn: '#b45309', bgTex: 'noise', bgInt: 0.35, panelTex: 'none', panelInt: 0.5, btnTex: 'glass', btnInt: 0.5 }
  };
  const DEFAULT = Object.assign({
    preset: 'serato', radius: 9, font: 'system', fontScale: 1, fontWeight: 500,
    show: { pads: true, loops: true, wave: true, library: true, fx: true }, libH: 30
  }, PRESETS.serato);

  const FONTS = {
    system: ['Sistema', 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif'],
    segoe: ['Segoe UI', '"Segoe UI",system-ui,sans-serif'],
    bahn: ['Bahnschrift (estrecha)', 'Bahnschrift,"Arial Narrow","Segoe UI",sans-serif'],
    mono: ['Monoespaciada', 'ui-monospace,Consolas,"Cascadia Mono",monospace'],
    rounded: ['Redondeada', '"Segoe UI Variable Display","Trebuchet MS","Segoe UI",sans-serif']
  };
  const TEXTURES = { none: 'Sin textura', glass: 'Cristal', carbon: 'Fibra de carbono', brushed: 'Metal cepillado', noise: 'Grano', dots: 'Puntos', grid: 'Rejilla', stripes: 'Rayas' };

  // devuelve un valor CSS background-image; "i" (0..1) regula la intensidad
  function texture(kind, i) {
    const a = Math.max(0, Math.min(1, i));
    const K = (r, g, b, al) => `rgba(${r},${g},${b},${(al * a).toFixed(3)})`;
    switch (kind) {
      case 'glass': return `linear-gradient(180deg,${K(255, 255, 255, .22)} 0%,${K(255, 255, 255, .04)} 48%,${K(0, 0, 0, .12)} 52%,${K(0, 0, 0, .28)} 100%)`;
      case 'carbon': return `repeating-linear-gradient(45deg,${K(0, 0, 0, .55)} 0 2px,transparent 2px 4px),repeating-linear-gradient(-45deg,${K(255, 255, 255, .10)} 0 2px,transparent 2px 4px)`;
      case 'brushed': return `repeating-linear-gradient(90deg,${K(255, 255, 255, .10)} 0 1px,${K(0, 0, 0, .12)} 1px 2px,transparent 2px 3px),linear-gradient(115deg,transparent 22%,${K(255, 255, 255, .16)} 42%,transparent 62%)`;
      case 'dots': return `radial-gradient(${K(255, 255, 255, .35)} 1px,transparent 1.6px)`;
      case 'grid': return `linear-gradient(${K(255, 255, 255, .07)} 1px,transparent 1px),linear-gradient(90deg,${K(255, 255, 255, .07)} 1px,transparent 1px)`;
      case 'stripes': return `repeating-linear-gradient(135deg,${K(255, 255, 255, .07)} 0 6px,${K(0, 0, 0, .10)} 6px 12px)`;
      case 'noise': {
        const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><filter id='n'><feTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 .5  0 0 0 0 .5  0 0 0 0 .5  0 0 0 ${(0.5 * a).toFixed(3)} 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/></svg>`;
        return `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
      }
      default: return 'none';
    }
  }
  const texSize = k => ({ carbon: 'auto', dots: '8px 8px', grid: '18px 18px', noise: '160px 160px' }[k] || 'auto');

  const Theme = {
    PRESETS, FONTS, TEXTURES, DEFAULT,
    cur: null,
    load() { this.cur = Object.assign({}, DEFAULT, ADR.store.get('theme', {})); this.cur.show = Object.assign({}, DEFAULT.show, this.cur.show || {}); this.apply(); return this.cur; },
    save() { ADR.store.set('theme', this.cur); },
    set(patch, persist = true) { Object.assign(this.cur, patch); this.apply(); if (persist) this.save(); },
    setShow(key, on) { this.cur.show[key] = on; this.apply(); this.save(); },
    preset(id) { const p = PRESETS[id]; if (!p) return; const keep = { show: this.cur.show, libH: this.cur.libH, font: this.cur.font, fontScale: this.cur.fontScale, fontWeight: this.cur.fontWeight, radius: this.cur.radius }; this.cur = Object.assign({}, DEFAULT, p, keep, { preset: id }); this.apply(); this.save(); },
    reset() { this.cur = Object.assign({}, DEFAULT, { show: Object.assign({}, DEFAULT.show) }); this.apply(); this.save(); },
    apply() {
      const t = this.cur, r = document.documentElement.style, b = document.body.classList;
      const lum = hex => { const n = parseInt(hex.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255; };
      const mix = (hex, to, p) => { const n = parseInt(hex.slice(1), 16), m = parseInt(to.slice(1), 16); const c = s => Math.round(((n >> s) & 255) * (1 - p) + ((m >> s) & 255) * p); return '#' + [16, 8, 0].map(s => c(s).toString(16).padStart(2, '0')).join(''); };
      const light = lum(t.bg) > 0.6;
      const set = (k, v) => r.setProperty(k, v);
      set('--bg', t.bg); set('--panel', t.panel); set('--panel2', mix(t.panel, light ? '#000000' : '#ffffff', 0.06));
      set('--btn', t.btn); set('--btn-hi', mix(t.btn, light ? '#000000' : '#ffffff', 0.12));
      set('--line', mix(t.panel, light ? '#000000' : '#ffffff', 0.16));
      set('--text', t.text); set('--muted', t.muted); set('--a', t.accentA); set('--b', t.accentB); set('--warn', t.warn);
      set('--ink-on-accent', '#04070b');
      set('--radius', t.radius + 'px');
      set('--font', FONTS[t.font] ? FONTS[t.font][1] : FONTS.system[1]);
      set('--fs', String(t.fontScale)); set('--fw', String(t.fontWeight));
      set('--tex-bg', texture(t.bgTex, t.bgInt)); set('--tex-bg-size', texSize(t.bgTex));
      set('--tex-panel', texture(t.panelTex, t.panelInt)); set('--tex-panel-size', texSize(t.panelTex));
      set('--tex-btn', texture(t.btnTex, t.btnInt)); set('--tex-btn-size', texSize(t.btnTex));
      set('--lib-h', t.libH + 'vh');
      b.toggle('light', light);
      b.toggle('no-pads', !t.show.pads); b.toggle('no-loops', !t.show.loops); b.toggle('no-wave', !t.show.wave); b.toggle('no-lib', !t.show.library); b.toggle('no-fx', !t.show.fx);
      ADR.bus.emit('theme', t);
    }
  };
  ADR.theme = Theme;
})();
