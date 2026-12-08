'use strict';
/* ADRmixer · Ajustes: Audio · MIDI · Conectar · Diseño (único acceso a toda la configuración) */
(function () {
  const ADR = window.ADR, { $, h, store } = ADR;
  const sec = (title, ...k) => h('section', { class: 'set-sec' }, h('h3', {}, title), ...k);
  const fld = (label, ctl, hint) => h('label', { class: 'fld' }, h('span', { class: 'fl' }, label), ctl, hint ? h('small', {}, hint) : null);
  const sw = (on, fn) => h('input', { type: 'checkbox', class: 'sw', checked: on, onchange: e => fn(e.target.checked) });
  const sel = (opts, val, fn) => h('select', { onchange: e => fn(e.target.value) }, opts.map(([v, t]) => h('option', { value: v, selected: v === val }, t)));
  const rng = (min, max, step, val, fn) => h('input', { type: 'range', min, max, step, value: val, oninput: e => fn(+e.target.value) });
  const link = (url, t) => h('a', { href: url, style: { color: 'var(--a)' }, onclick: e => { e.preventDefault(); if (ADR.desktop) window.adrDesktop.openExternal(url); else window.open(url, '_blank', 'noopener'); } }, t);
  const TABS = [['audio', 'Audio'], ['midi', 'MIDI'], ['connect', 'Conectar'], ['design', 'Diseño']];

  const S = ADR.settings = {
    tab: 'audio',
    init() {
      const d = $('#settings');
      $('#settingsBtn').addEventListener('click', () => this.open());
      d.addEventListener('click', e => { if (e.target === d) this.close(); });
      ADR.bus.on('audio-state', () => { if (d.open && this.tab === 'audio') this.audioStatus(); });
      ADR.bus.on('midi-state', () => { if (d.open && this.tab === 'midi') this.render(); });
      ADR.bus.on('midi-map', () => { if (d.open && this.tab === 'midi') this.render(); });
      ADR.bus.on('midi-target', () => { if (d.open && this.tab === 'midi') this.render(); });
      ADR.bus.on('midi-msg', m => { const el = $('#midi-last'); if (el) el.textContent = m; });
    },
    open(tab) { if (tab) this.tab = tab; this.render(); const d = $('#settings'); if (!d.open) d.showModal(); },
    close() { const d = $('#settings'); if (d.open) d.close(); if (ADR.midi.target) ADR.midi.setTarget(null); },
    render() {
      const d = $('#settings'), keep = $('.set-body', d) ? $('.set-body', d).scrollTop : 0;
      const body = h('div', { class: 'set-body' });
      d.innerHTML = '';
      d.append(h('nav', { class: 'set-nav' }, h('h2', {}, 'Ajustes'),
        TABS.map(([k, t]) => h('button', { class: this.tab === k ? 'on' : '', onclick: () => { this.tab = k; this.render(); } }, t)),
        h('span', { class: 'grow' }), h('button', { onclick: () => this.close() }, 'Cerrar')), body);
      this[this.tab](body); body.scrollTop = keep;
    },

    /* ---------- AUDIO ---------- */
    audio(box) {
      const A = ADR.audio, c = A.cfg;
      const devSel = (key, label, hint) => {
        const s = h('select', { onchange: e => { c[key] = e.target.value; A.save(); A.applyOutput(); if (key === 'master' || key === 'quad') { if (c.mic.on) A.startMic(); } } }, h('option', { value: '' }, 'Predeterminado del sistema'));
        s.dataset.key = key; return fld(label, s, hint);
      };
      const midiHint = ADR.midi.active ? h('p', { class: 'hint' }, `Controlador ${ADR.midi.active.name} detectado. Con el driver de Pioneer instalado, su tarjeta de sonido aparece como dispositivo de salida. Prueba primero «4 canales» (1-2 master, 3-4 auriculares); si Windows solo ofrece 2 canales, elige «dispositivos distintos». Usa los botones de prueba para comprobar cada salida.`) : null;
      box.append(
        sec('Procesado de audio',
          fld('Audio avanzado', sw(c.advanced, on => A.setAdvanced(on).then(() => this.render())), 'EQ de 3 bandas, filtro, auriculares (CUE), vúmetros y forma de onda en directo. Si notaras silencio, desactívalo.'),
          h('div', { class: 'hint', id: 'aud-stat' })),
        sec('Salidas de audio',
          fld('Modo', sel([['default', 'Salida predeterminada del sistema'], ['split', 'Master y auriculares en dispositivos distintos'], ['quad', 'Una interfaz de 4 canales (1-2 master, 3-4 auriculares)']], c.mode, v => { c.mode = v; A.save(); A.applyOutput(); this.render(); })),
          c.mode === 'split' ? devSel('master', 'Salida master') : null, c.mode === 'split' ? devSel('cue', 'Salida de auriculares (CUE)') : null,
          c.mode === 'quad' ? devSel('quad', 'Interfaz de 4 canales') : null,
          midiHint,
          h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => this.fillDevices() }, 'Actualizar dispositivos'),
            h('button', { class: 'btn sm', onclick: () => A.testTone('master') }, 'Probar master'), h('button', { class: 'btn sm', onclick: () => A.testTone('cue') }, 'Probar auriculares')),
          !c.advanced ? h('p', { class: 'hint bad-t' }, 'Activa «Audio avanzado» para poder elegir salidas y usar auriculares.') : null),
        sec('Entrada de audio (micrófono)',
          fld('Activar micrófono', sw(c.mic.on, on => { c.mic.on = on; A.save(); if (on) A.startMic(); else A.stopMic(); })),
          (() => { const s = h('select', { onchange: e => { c.mic.device = e.target.value; A.save(); if (c.mic.on) A.startMic(); } }, h('option', { value: '' }, 'Predeterminado del sistema')); s.dataset.key = 'micdev'; return fld('Dispositivo de entrada', s); })(),
          fld('Nivel', rng(0, 1, 0.01, c.mic.level, v => A.setMicLevel(v)))),
        sec('Mezcla',
          fld('Duración del fundido automático', h('input', { type: 'number', min: 1, max: 60, value: store.get('fadeTime', 8), onchange: e => store.set('fadeTime', +e.target.value || 8) }), 'En segundos (botones ◀ A / B ▶ del crossfader).'),
          fld('Curva del crossfader', sel([['dj', 'DJ (ambos al centro)'], ['smooth', 'Suave (equal-power)'], ['cut', 'Corte (scratch)']], ADR.mixer.S.curve, v => ADR.mixer.setGlobal('curve', v)))));
      this.fillDevices(); this.audioStatus();
    },
    async fillDevices() {
      const A = ADR.audio, c = A.cfg, { outputs, inputs } = await A.devices();
      document.querySelectorAll('#settings select[data-key]').forEach(s => {
        const key = s.dataset.key, list = key === 'micdev' ? inputs : outputs, cur = key === 'micdev' ? c.mic.device : c[key];
        s.innerHTML = ''; s.append(h('option', { value: '' }, 'Predeterminado del sistema'));
        list.forEach(d => s.append(h('option', { value: d.label, selected: d.label === cur }, d.label)));
        if (cur && !list.some(d => d.label === cur)) s.append(h('option', { value: cur, selected: true }, cur + ' (no encontrado)'));
      });
    },
    audioStatus() {
      const el = $('#aud-stat'); if (!el) return; const A = ADR.audio;
      el.textContent = ['A', 'B'].map(id => `Deck ${id}: ${A.label(id)}${A.st[id].state === 'ok' ? ` · ${A.st[id].ch} canales` : ''}`).join('   ·   ');
    },

    /* ---------- MIDI ---------- */
    midi(box) {
      const M = ADR.midi, T = ADR.controls;
      const groups = {}; Object.values(T).forEach(c => { (groups[c.group] = groups[c.group] || []).push(c); });
      const order = ['Deck A', 'Deck B', 'Mixer', 'Biblioteca'];
      box.append(
        sec('Controladores',
          M.devices.length ? M.devices.map(n => h('div', { class: 'row' }, h('b', {}, n), M.PROFILES.find(p => p.match.test(n)) ? h('span', { class: 'ok-t' }, '· perfil disponible: ' + M.PROFILES.find(p => p.match.test(n)).name) : h('span', { class: 'hint' }, '· sin perfil: asígnalo a mano abajo')))
            : h('p', { class: 'hint' }, M.err || 'No hay ningún controlador conectado. Conéctalo por USB y aparecerá aquí.'),
          fld('Aplicar perfil al conectar', sw(M.auto, on => { M.setAuto(on); this.render(); }), 'Reconoce el controlador por su nombre y carga su mapeo completo (incluidos los LEDs).'),
          h('div', { class: 'row' },
            h('button', { class: 'btn sm primary', onclick: () => { const p = M.detectNow(); ADR.toast(p ? `Perfil aplicado: ${p.name}` : 'No he reconocido ningún controlador conocido. Asigna los controles a mano.', 4000); this.render(); } }, 'Detectar controlador y aplicar perfil'),
            h('button', { class: 'btn sm', onclick: () => { this.close(); M.startScreenLearn(); } }, 'Asignar tocando la pantalla'),
            h('button', { class: 'btn sm', onclick: () => { M.resetUser(); this.render(); } }, 'Restaurar perfil'),
            h('button', { class: 'btn sm', onclick: () => { if (confirm('¿Quitar todas las asignaciones?')) { M.clearAll(); this.render(); } } }, 'Borrar todo')),
          h('div', { class: 'mono', id: 'midi-last' }, M.last)),
        sec('Asignaciones',
          h('p', { class: 'hint' }, 'Pulsa «Aprender» en una fila y mueve o pulsa el control físico. Las asignaciones se guardan solas.'),
          order.filter(g => groups[g]).map(g => h('details', { open: g === 'Mixer' ? true : null },
            h('summary', {}, g), h('div', { class: 'inner' }, groups[g].map(c => {
              const keys = M.keysFor(c.id), learning = M.target === c.id;
              return h('div', { class: 'bind' + (learning ? ' learning' : '') },
                h('span', {}, c.label.replace(/^Deck [AB] · /, '')),
                h('code', {}, learning ? 'Esperando el control físico…' : (keys.length ? keys.map(k => M.describe(k)).join(' / ') : 'Sin asignar')),
                h('span', { class: 'row' },
                  c.type === 'abs' && keys.length ? h('label', { class: 'hint', title: 'Invertir el sentido' }, h('input', { type: 'checkbox', checked: !!(M.map()[keys[0]] || {}).inv, onchange: e => M.setInvert(c.id, e.target.checked) }), ' inv.') : null,
                  h('button', { class: 'btn xs', onclick: () => { M.setTarget(learning ? null : c.id); } }, learning ? 'Cancelar' : 'Aprender'),
                  keys.length ? h('button', { class: 'btn xs', onclick: () => M.unbind(c.id) }, 'Quitar') : null));
            }))))));
    },

    /* ---------- CONECTAR ---------- */
    async connect(box) {
      if (!ADR.desktop) { box.append(sec('YouTube Music', h('p', { class: 'hint' }, 'El inicio de sesión solo está disponible en la aplicación de escritorio de ADRmixer.'))); return; }
      let st; try { st = await window.adrDesktop.connect.status(); } catch (e) { box.append(h('p', { class: 'bad-t' }, 'No se pudo leer el estado: ' + e.message)); return; }
      if (this.tab !== 'connect') return;
      const g = st.google;
      const id = h('input', { type: 'text', value: g.clientId, placeholder: 'xxxxxxxx.apps.googleusercontent.com' });
      const secr = h('input', { type: 'password', placeholder: g.hasCreds ? '•••••••• (guardado)' : 'GOCSPX-…' });
      const msg = h('div', { class: 'hint' });
      const login = h('button', { class: 'btn sm primary', onclick: async () => {
        login.disabled = true; msg.className = 'hint'; msg.textContent = 'Se ha abierto tu navegador: inicia sesión y acepta el acceso de solo lectura…';
        try { await window.adrDesktop.connect.login('google', { clientId: id.value, clientSecret: secr.value || undefined }); ADR.toast('Cuenta conectada', 2500); ADR.bus.emit('connect-changed'); this.render(); }
        catch (e) { msg.className = 'hint bad-t'; msg.textContent = (e.message || String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); login.disabled = false; }
      } }, g.connected ? 'Volver a iniciar sesión' : 'Iniciar sesión con Google');
      box.append(
        sec('YouTube Music',
          h('p', { class: 'hint' }, 'Tus playlists aparecen en la pestaña «YouTube Music» de la biblioteca y se actualizan solas cuando haces cambios en la app (al abrir la pestaña, al volver a esta ventana y cada minuto y medio). ADRmixer solo lee tus listas; nunca las modifica.'),
          g.connected ? h('div', { class: 'row' }, h('span', { class: 'ok-t' }, '● Conectado como ' + (g.name || 'tu cuenta')), h('button', { class: 'btn sm', onclick: async () => { await window.adrDesktop.connect.logout('google'); ADR.bus.emit('connect-changed'); this.render(); } }, 'Cerrar sesión')) : h('div', { class: 'hint' }, 'No has iniciado sesión.'),
          fld('Client ID', id), fld('Client secret', secr), h('div', { class: 'row' }, login), msg,
          st.encrypted ? null : h('p', { class: 'hint bad-t' }, 'Aviso: el cifrado del sistema no está disponible; las credenciales se guardan sin cifrar.'),
          h('details', {}, h('summary', {}, 'Cómo obtener el Client ID (una sola vez, gratis)'), h('div', { class: 'inner hint' },
            h('div', {}, '1. Entra en ', link('https://console.cloud.google.com/projectcreate', 'Google Cloud Console'), ' y crea un proyecto.'),
            h('div', {}, '2. En «APIs y servicios», habilita ', link('https://console.cloud.google.com/apis/library/youtube.googleapis.com', 'YouTube Data API v3'), '.'),
            h('div', {}, '3. En «Pantalla de consentimiento de OAuth» elige Externo y añade tu cuenta de Google como usuario de prueba.'),
            h('div', {}, '4. En «Credenciales» crea un «ID de cliente de OAuth» de tipo ', h('b', {}, 'Aplicación de escritorio'), ' y pega aquí el ID y el secreto.'),
            h('div', {}, 'Si prefieres «Aplicación web», añade como URI de redirección exactamente: ', h('code', {}, st.redirectUri)),
            h('div', {}, 'Mientras la app de Google esté en modo «Prueba», la sesión caduca a los 7 días y habrá que iniciarla de nuevo.')))),
        sec('Búsqueda sin iniciar sesión (opcional)',
          fld('Clave de API de YouTube Data v3', h('input', { type: 'text', value: store.get('ytKey', ''), placeholder: 'AIza…', onchange: e => store.set('ytKey', e.target.value.trim()) }), 'Solo para buscar canciones y para encontrar una versión alternativa cuando un vídeo no se puede incrustar.')));
    },

    /* ---------- DISEÑO ---------- */
    design(box) {
      const T = ADR.theme, t = T.cur, up = p => T.set(p);
      const color = (label, key) => fld(label, h('input', { type: 'color', value: t[key], oninput: e => up({ [key]: e.target.value }) }));
      const tex = (label, kt, ki) => fld(label, h('div', { class: 'row' }, sel(Object.entries(T.TEXTURES), t[kt], v => up({ [kt]: v })), rng(0, 1, 0.05, t[ki], v => up({ [ki]: v }))));
      box.append(
        sec('Edición de interfaz',
          h('p', { class: 'hint' }, 'Mueve y cambia el tamaño de los decks, el mixer y la biblioteca para adaptarlos a tu pantalla. Todo se ajusta a la ventana, sin barras de desplazamiento.'),
          h('div', { class: 'row' }, h('button', { class: 'btn sm primary', onclick: () => { this.close(); ADR.layout.enter(); } }, 'Editar disposición'),
            h('button', { class: 'btn sm', onclick: () => { ADR.layout.reset(); require_save(); } }, 'Restablecer disposición')),
          fld('Mostrar pads de hot cue', sw(t.show.pads, v => T.setShow('pads', v))), fld('Mostrar loops', sw(t.show.loops, v => T.setShow('loops', v))),
          fld('Mostrar espectro sobre el vídeo', sw(t.show.wave, v => T.setShow('wave', v))), fld('Mostrar biblioteca', sw(t.show.library, v => T.setShow('library', v))),
          fld('Efectos (Delay · Brake · Reverb)', sw(t.show.fx, v => T.setShow('fx', v)))),
        sec('Tema',
          fld('Estilo predefinido', sel([...Object.entries(T.PRESETS).map(([k, p]) => [k, p.name])], t.preset, v => { T.preset(v); this.render(); })),
          h('div', { class: 'row' }, h('button', { class: 'btn sm', onclick: () => { T.reset(); this.render(); } }, 'Restablecer diseño'))),
        sec('Colores', color('Fondo', 'bg'), color('Paneles', 'panel'), color('Botones', 'btn'), color('Texto', 'text'), color('Texto secundario', 'muted'), color('Acento deck A', 'accentA'), color('Acento deck B', 'accentB')),
        sec('Texturas', tex('Fondo', 'bgTex', 'bgInt'), tex('Paneles', 'panelTex', 'panelInt'), tex('Botones', 'btnTex', 'btnInt')),
        sec('Forma y texto',
          fld('Redondeo de esquinas', rng(0, 22, 1, t.radius, v => up({ radius: v }))),
          fld('Tipografía', sel(Object.entries(T.FONTS).map(([k, f]) => [k, f[0]]), t.font, v => up({ font: v }))),
          fld('Tamaño del texto', rng(0.85, 1.3, 0.05, t.fontScale, v => up({ fontScale: v }))),
          fld('Grosor del texto', sel([['400', 'Fino'], ['500', 'Normal'], ['600', 'Seminegrita'], ['700', 'Negrita']], String(t.fontWeight), v => up({ fontWeight: +v })))));
      function require_save() { ADR.store.del('layout'); ADR.toast('Disposición restablecida', 1800); }
    }
  };
})();
