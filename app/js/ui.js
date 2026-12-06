'use strict';
/* ADRmixer · controles de interfaz: potenciómetros (knobs) */
(function () {
  const ADR = window.ADR, { clamp } = ADR;
  const NS = 'http://www.w3.org/2000/svg';
  const A0 = -135, A1 = 135;                       // arco útil del knob (grados)
  const pol = (cx, cy, r, deg) => { const a = (deg - 90) * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
  const arc = (r, d0, d1) => {
    if (Math.abs(d1 - d0) < 0.5) return '';
    const [x0, y0] = pol(20, 20, r, d0), [x1, y1] = pol(20, 20, r, d1);
    return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${Math.abs(d1 - d0) > 180 ? 1 : 0} ${d1 > d0 ? 1 : 0} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  };

  class Knob {
    /* el: contenedor; opts: {value, def, center (bool), label, onInput(v)} ; v en 0..1 */
    constructor(el, opts) {
      this.el = el; this.opts = opts; this.v = opts.value != null ? opts.value : 0.5;
      this.def = opts.def != null ? opts.def : this.v; this.center = !!opts.center;
      el.classList.add('knob'); el.tabIndex = 0; el.title = opts.label || '';
      el.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true"><path class="k-track" d="${arc(16, A0, A1)}"/><path class="k-val" d=""/><circle class="k-cap" cx="20" cy="20" r="11"/><line class="k-ptr" x1="20" y1="20" x2="20" y2="11"/></svg>`;
      this.val = el.querySelector('.k-val'); this.ptr = el.querySelector('.k-ptr');
      let sy = 0, sv = 0, drag = false;
      el.addEventListener('pointerdown', e => {
        if (document.body.classList.contains('learn')) return;
        drag = true; sy = e.clientY; sv = this.v; el.setPointerCapture(e.pointerId); e.preventDefault();
      });
      el.addEventListener('pointermove', e => { if (!drag) return; this.set(sv + (sy - e.clientY) * (e.shiftKey ? 0.001 : 0.0055), true); });
      const end = () => { drag = false; };
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
      el.addEventListener('dblclick', () => this.set(this.def, true));
      el.addEventListener('wheel', e => { e.preventDefault(); this.set(this.v + (e.deltaY < 0 ? 0.03 : -0.03), true); }, { passive: false });
      el.addEventListener('keydown', e => {
        const k = { ArrowUp: 0.02, ArrowRight: 0.02, ArrowDown: -0.02, ArrowLeft: -0.02 }[e.key];
        if (k) { this.set(this.v + k, true); e.preventDefault(); }
      });
      this.paint();
    }
    set(v, fire) {
      v = clamp(v, 0, 1);
      if (this.center && Math.abs(v - 0.5) < 0.012) v = 0.5;       // "clic" en el centro
      this.v = v; this.paint();
      if (fire && this.opts.onInput) this.opts.onInput(v);
    }
    paint() {
      const ang = A0 + this.v * (A1 - A0);
      this.val.setAttribute('d', this.center ? arc(16, 0, ang) : arc(16, A0, ang));
      this.ptr.setAttribute('transform', `rotate(${ang} 20 20)`);
    }
  }
  ADR.Knob = Knob;

  // dibujo de arcos expuesto para pruebas
  ADR.svgNS = NS;
})();
