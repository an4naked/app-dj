'use strict';
/* ADRmixer · arranque, barra de modos y atajos de teclado */
(function () {
  const ADR = window.ADR, { $, h } = ADR;
  let booted = false;

  ADR.modebar = {
    show(text, btns) {
      const m = $('#modebar'); m.innerHTML = '';
      m.append(h('span', {}, text), ...btns.map(([t, fn, k]) => h('button', { class: 'btn sm ' + (k || ''), onclick: fn }, t)));
      m.classList.add('on');
    },
    hide() { $('#modebar').classList.remove('on'); }
  };

  function status() {
    const chip = $('#midiState'), M = ADR.midi;
    const ok = M.devices.length > 0;
    chip.classList.toggle('ok', ok);
    $('span', chip).textContent = M.err ? M.err : ok ? (M.active && M.auto ? M.active.name + ' · perfil cargado' : M.devices.join(', ')) : 'Sin controlador MIDI';
    chip.title = M.devices.join('\n');
  }

  function boot() {
    if (booted) return; booted = true;
    ADR.theme.load(); ADR.layout.load();
    ADR.audio.init();
    ['A', 'B'].forEach(id => { ADR.decks[id] = new ADR.Deck(id); });
    ADR.mixer.build($('#mixer'));
    ADR.library.build($('#library'));
    ADR.layout.init();
    ADR.settings.init();
    if (ADR.desktop) { $('#minBtn').onclick = () => window.adrDesktop.win.minimize(); $('#closeBtn').onclick = () => window.adrDesktop.win.close(); } else $('.wbtns').remove();
    ADR.bus.on('midi-state', status);
    ADR.midi.init().then(status);
    ADR.midi.markMapped();
    ADR.bus.on('meter', () => { /* el mixer pinta el master */ });

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { if (ADR.layout.editing) ADR.layout.exit(false); if (ADR.midi.screen) ADR.midi.stopLearn(); return; }
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey || $('#settings').open) return;
      const A = ADR.decks.A, B = ADR.decks.B, k = e.key.toLowerCase();
      const m = {
        q: () => A.togglePlay(), w: () => A.cue(), o: () => B.togglePlay(), p: () => B.cue(),
        1: () => A.hot(0), 2: () => A.hot(1), 3: () => A.hot(2), 4: () => A.hot(3), 7: () => B.hot(0), 8: () => B.hot(1), 9: () => B.hot(2), 0: () => B.hot(3),
        arrowleft: () => ADR.mixer.setXf(ADR.mixer.S.xf - 0.05), arrowright: () => ADR.mixer.setXf(ADR.mixer.S.xf + 0.05)
      };
      if (m[k]) { e.preventDefault(); m[k](); }
    });
  }

  window.onYouTubeIframeAPIReady = boot;
  window.addEventListener('DOMContentLoaded', () => setTimeout(() => { if (!booted) { ADR.toast('No se pudo cargar la API de YouTube: comprueba tu conexión.', 6000); boot(); } }, 6000));
})();
