'use strict';
/* ADRmixer · disposición: secciones movibles y redimensionables sobre una rejilla de 48×32 (sin scroll de página) */
(function () {
  const ADR = window.ADR, { $, $$, h, clamp, store } = ADR;
  const COLS = 48, ROWS = 32;
  const DEF = { A: { x: 0, y: 0, w: 19, h: 22 }, mixer: { x: 19, y: 0, w: 10, h: 22 }, B: { x: 29, y: 0, w: 19, h: 22 }, library: { x: 0, y: 22, w: 48, h: 10 } };
  const MIN = { A: { w: 12, h: 14 }, B: { w: 12, h: 14 }, mixer: { w: 8, h: 14 }, library: { w: 12, h: 5 } };
  const NAME = { A: 'Deck A', B: 'Deck B', mixer: 'Mixer', library: 'Biblioteca' };
  const clone = o => JSON.parse(JSON.stringify(o));

  const L = ADR.layout = {
    cur: null, snap: null, editing: false, z: 10, DEF,
    fit(id, v) {
      const m = MIN[id];
      v.w = clamp(Math.round(v.w), m.w, COLS); v.h = clamp(Math.round(v.h), m.h, ROWS);
      v.x = clamp(Math.round(v.x), 0, COLS - v.w); v.y = clamp(Math.round(v.y), 0, ROWS - v.h);
      return v;
    },
    load() { const s = store.get('layout', {}); this.cur = {}; Object.keys(DEF).forEach(id => { this.cur[id] = this.fit(id, Object.assign({}, DEF[id], s[id] || {})); }); },
    place(id) {
      const el = $(`[data-panel="${id}"]`), v = this.cur[id]; if (!el) return;
      Object.assign(el.style, { left: `calc(${v.x / COLS * 100}% + 3px)`, top: `calc(${v.y / ROWS * 100}% + 3px)`, width: `calc(${v.w / COLS * 100}% - 6px)`, height: `calc(${v.h / ROWS * 100}% - 6px)` });
    },
    apply() { Object.keys(DEF).forEach(id => this.place(id)); },
    init() {
      $$('.panel').forEach(el => {
        const id = el.dataset.panel;
        const ui = h('div', { class: 'edit-ui' }, h('b', {}, NAME[id]), h('small', {}, 'Arrastra para mover · esquina para cambiar el tamaño'), h('i', { class: 'rz' }));
        el.append(ui); this.bind(el, ui, id);
      });
      this.apply();
    },
    bind(el, ui, id) {
      let mode = null, sx = 0, sy = 0, o = null;
      ui.addEventListener('pointerdown', e => {
        if (!this.editing) return;
        mode = e.target.classList.contains('rz') ? 'rz' : 'mv'; sx = e.clientX; sy = e.clientY; o = Object.assign({}, this.cur[id]);
        ui.setPointerCapture(e.pointerId); el.style.zIndex = ++this.z; e.preventDefault();
      });
      ui.addEventListener('pointermove', e => {
        if (!mode) return;
        const st = $('#stage'), dx = Math.round((e.clientX - sx) / (st.clientWidth / COLS)), dy = Math.round((e.clientY - sy) / (st.clientHeight / ROWS));
        const v = Object.assign({}, o);
        if (mode === 'mv') { v.x = o.x + dx; v.y = o.y + dy; } else { v.w = o.w + dx; v.h = o.h + dy; }
        this.cur[id] = this.fit(id, v); this.place(id);
      });
      const end = () => { mode = null; };
      ui.addEventListener('pointerup', end); ui.addEventListener('pointercancel', end);
    },
    enter() {
      this.snap = clone(this.cur); this.editing = true; document.body.classList.add('editing');
      ADR.modebar.show('Edición de interfaz: mueve y redimensiona las secciones', [['Restablecer', () => this.reset()], ['Cancelar', () => this.exit(false)], ['Guardar', () => this.exit(true), 'primary']]);
    },
    exit(save) {
      if (!this.editing) return;
      if (save) store.set('layout', this.cur); else { this.cur = this.snap; this.apply(); }
      this.editing = false; document.body.classList.remove('editing'); ADR.modebar.hide();
    },
    reset() { this.cur = clone(DEF); this.apply(); }
  };
})();
