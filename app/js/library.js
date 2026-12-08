'use strict';
/* ADRmixer · biblioteca, búsqueda y playlists de YouTube Music (sincronizadas) + alternativa para vídeos no incrustables */
(function () {
  const ADR = window.ADR, { $, h, store, fmtDur, dec } = ADR;
  const clean = t => String(t || '').replace(/\s*[\(\[][^)\]]*(official|video|clip|oficial|lyric|mv)[^)\]]*[\)\]]/ig, '').trim();
  const norm = r => ({ ytId: r.ytId, title: dec(r.title || ''), artist: dec(r.artist || ''), thumb: r.thumb || '', dur: r.duration || r.dur || 0, bad: r.embeddable === false || !!r.bad });

  const L = ADR.library = {
    items: store.get('lib', []).map(i => ({ ytId: i.ytId || i.id, title: i.title, artist: i.artist, thumb: i.thumb, dur: i.dur, bad: i.bad })),
    tab: 'lib', files: store.get('local', []), embCache: store.get('emb', {}), altMap: store.get('altMap', {}), quotaUntil: 0, sel: null, conn: null, pls: null, plSel: null, tracks: [], note: '', msg: '', results: [], lastSync: 0, revs: {},

    save() { store.set('lib', this.items); },
    get googleOn() { return !!(this.conn && this.conn.google && this.conn.google.connected); },
    async refreshConn() {
      if (!ADR.desktop) { this.conn = null; return; }
      try { this.conn = await window.adrDesktop.connect.status(); } catch (e) { this.conn = null; }
    },

    build(root) {
      this.root = root;
      root.append(
        h('div', { class: 'lib-head' },
          h('div', { class: 'tabs', id: 'lib-tabs' }, [['lib', 'Biblioteca'], ['files', 'Mis archivos'], ['ytm', 'YouTube Music'], ['search', 'Buscar']].map(([k, t]) =>
            h('button', { class: 'btn sm', 'data-tab': k, onclick: () => this.setTab(k) }, t))),
          h('button', { class: 'btn sm primary', id: 'addFolder', title: 'Busca archivos de audio (mp3, wav, flac, m4a, ogg) en una carpeta', onclick: () => this.addFolder() }, 'Añadir carpeta'),
          h('input', { id: 'lib-in', type: 'search', placeholder: 'Busca en YouTube o pega uno o varios enlaces y pulsa Intro…', onkeydown: e => { if (e.key === 'Enter') this.submit(e.target); } })),
        h('div', { class: 'lib-body', id: 'lib-body' }));
      ADR.reg('lib.scroll', 'rel', 'Biblioteca · desplazar selección', 'Biblioteca', d => this.move(d), null);
      ADR.bus.on('connect-changed', async () => { await this.refreshConn(); this.pls = null; this.plSel = null; this.tracks = []; this.lastSync = 0; this.sync(true); this.paint(); });
      window.addEventListener('focus', () => this.sync(false));
      setInterval(() => { if (this.tab === 'ytm' && document.hasFocus()) this.sync(false, 85000); }, 30000);
      if (ADR.desktop && this.files.length) window.adrDesktop.files.resolve(this.files.map(f => f.path)).then(m => { this.files.forEach(f => { f.url = m[f.path]; }); this.files = this.files.filter(f => f.url); this.paint(); }).catch(() => { /* */ });
      this.refreshConn().then(() => { this.paint(); if (this.googleOn) this.sync(true); });
      this.paint();
    },

    async addFolder() {
      if (!ADR.desktop) { ADR.toast('Añadir carpeta solo está disponible en la aplicación de escritorio'); return; }
      try {
        const r = await window.adrDesktop.files.pickFolder(); if (!r) return;
        const have = new Set(this.files.map(f => f.path)); let n = 0;
        r.items.forEach(i => { if (!have.has(i.path)) { this.files.push(i); n++; } else { const o = this.files.find(f => f.path === i.path); o.url = i.url; } });
        this.saveFiles(); this.setTab('files');
        ADR.toast(r.items.length ? `${n} archivos de audio añadidos de «${r.dir}»` : 'No hay archivos de audio en esa carpeta', 3500);
      } catch (e) { ADR.toast('No se pudo leer la carpeta: ' + (e.message || e), 5000); }
    },
    saveFiles() { store.set('local', this.files.map(f => ({ id: f.id, ytId: f.ytId, local: true, title: f.title, artist: f.artist, path: f.path }))); },
    setTab(k) { this.tab = k; if (k === 'ytm') this.sync(false, 20000); this.paint(); },
    submit(inp) {
      const text = inp.value.trim(); if (!text) return;
      const ids = ADR.parseIds(text);
      if (ids.length) { this.add(ids); inp.value = ''; this.setTab('lib'); } else this.search(text);
    },
    async add(ids) {
      for (const id of ids) {
        if (this.items.some(v => v.ytId === id)) continue;
        const it = { ytId: id, title: 'Vídeo ' + id }; this.items.unshift(it);
        this.titleFor(id).then(t => { if (t) { it.title = t.title; it.artist = t.author; this.save(); this.paint(); } });
      }
      this.save(); this.paint();
    },
    async titleFor(id) {
      try { const j = await (await fetch('https://noembed.com/embed?url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))).json(); return j.title ? { title: j.title, author: (j.author_name || '').replace(/ - Topic$/, '') } : null; } catch (e) { return null; }
    },
    addItem(it) { if (!this.items.some(v => v.ytId === it.ytId)) { this.items.unshift({ ytId: it.ytId, title: it.title, artist: it.artist, thumb: it.thumb, dur: it.dur, bad: it.bad }); this.save(); ADR.toast('Añadida a la biblioteca', 1200); this.paint(); } },
    remove(id) { this.items = this.items.filter(v => v.ytId !== id); this.save(); this.paint(); },

    /* ---- búsqueda ---- */
    async searchRaw(q) {
      if (Date.now() < this.quotaUntil) throw new Error('QUOTA');
      if (ADR.desktop && this.googleOn) return (await window.adrDesktop.connect.search(q)).map(norm);
      const key = store.get('ytKey', ''); if (!key) throw new Error('NOAUTH');
      const j = await (await fetch('https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=10&q=' + encodeURIComponent(q) + '&key=' + encodeURIComponent(key))).json();
      if (j.error) throw new Error(this.isQuota(j.error.message) ? 'QUOTA' : j.error.message);
      return (j.items || []).map(i => norm({ ytId: i.id.videoId, title: i.snippet.title, artist: i.snippet.channelTitle, thumb: i.snippet.thumbnails && i.snippet.thumbnails.default && i.snippet.thumbnails.default.url }));
    },
    async search(q) {
      this.tab = 'search'; this.msg = 'Buscando…'; this.results = []; this.paint();
      try { this.results = await this.searchRaw(q); this.msg = this.results.length ? '' : 'Sin resultados'; }
      catch (e) { this.msg = e.message === 'QUOTA' ? 'Has agotado la cuota diaria de búsquedas de YouTube (se renueva a diario). Puedes seguir pegando enlaces o usando tus archivos locales.' : e.message === 'NOAUTH' ? 'Para buscar, inicia sesión con tu cuenta de YouTube o añade una clave de API en Ajustes → Conectar.' : 'Error de búsqueda: ' + e.message; }
      this.paint();
    },

    /* ---- playlists (YouTube Music) ---- */
    async sync(force, gap = 45000) {
      if (!ADR.desktop || !this.googleOn) return;
      if (!force && Date.now() - this.lastSync < gap) return;
      this.lastSync = Date.now();
      try {
        this.pls = await window.adrDesktop.connect.playlists('google');
        if (this.plSel && !this.pls.some(p => p.id === this.plSel)) { this.plSel = null; this.tracks = []; }
        if (this.plSel) await this.loadTracks(this.plSel, true);
        this.note = '';
      } catch (e) { this.note = 'No se pudieron leer las playlists: ' + (e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''); }
      this.paint();
    },
    async loadTracks(id, quiet) {
      this.plSel = id; if (!quiet) { this.tracks = []; this.msg = 'Cargando…'; this.paint(); }
      try { const r = await window.adrDesktop.connect.tracks('google', id); this.tracks = r.tracks.map(norm); this.msg = this.tracks.length ? '' : (r.note || 'Playlist vacía'); }
      catch (e) { this.msg = 'Error: ' + (e.message || e); }
      this.paint();
    },

    /* ---- carga en decks y alternativa ---- */
    isQuota(m) { return /quota/i.test(String(m || '')); },
    async embeddable(ids) {                       // videos.list: 1 unidad por 50 vídeos (la búsqueda cuesta 100)
      const need = ids.filter(i => !(i in this.embCache));
      if (need.length && ADR.desktop && this.googleOn) {
        try { Object.assign(this.embCache, await window.adrDesktop.connect.embeddable(need)); store.set('emb', this.embCache); } catch (e) { if (this.isQuota(e.message)) this.quotaUntil = Date.now() + 36e5; }
      }
      return Object.fromEntries(ids.map(i => [i, this.embCache[i]]));
    },
    visible() { return this.tab === 'lib' ? this.items : this.tab === 'files' ? this.files : this.tab === 'search' ? this.results : this.tracks; },
    select(it) { this.sel = it; this.paint(); },
    move(d) {
      const l = this.visible(); if (!l.length) return;
      const i = this.sel ? l.findIndex(x => x.ytId === this.sel.ytId) : -1;
      this.sel = l[Math.max(0, Math.min(l.length - 1, i + (d > 0 ? 1 : -1)))]; this.paint();
      const el = $('.item.sel', this.root); if (el) el.scrollIntoView({ block: 'nearest' });
    },
    loadSelected(deckId) { if (this.sel) this.loadTo(deckId, this.sel); else ADR.toast('Selecciona primero una pista en la biblioteca'); },
    loadTo(deckId, it) {
      const d = ADR.decks[deckId]; if (!d) return;
      if (it.local) { if (!it.url) { ADR.toast('El archivo ya no está disponible'); return; } d.load(it); return; }
      if (this.altMap[it.ytId]) { d.load({ ytId: this.altMap[it.ytId], title: it.title, artist: it.artist }); return; }
      if (it.bad || this.embCache[it.ytId] === false) { d.load(it); d.failed.add(it.ytId); this.alt(d, it); return; }
      d.load(it);
      if (!(it.ytId in this.embCache)) this.embeddable([it.ytId]).then(r => { if (r[it.ytId] === false && d.vid === it.ytId) { d.failed.add(it.ytId); this.alt(d, it); } });
    },
    onPlayerError(deck, code) {
      if ((code === 101 || code === 150) && deck.meta && !deck.failed.has(deck.vid)) {
        deck.failed.add(deck.vid);
        const it = this.items.find(v => v.ytId === deck.vid); if (it) { it.bad = true; this.save(); }
        this.alt(deck, { ytId: deck.vid, title: deck.meta.title, artist: deck.meta.artist }); return;
      }
      ADR.toast(`Deck ${deck.id}: ${(ADR.ytErr && ADR.ytErr[code]) || 'error ' + code}`, 6000);
    },
    async alt(deck, it) {
      if (deck.alting) return; deck.alting = true;
      const base = clean([it.artist, it.title].filter(Boolean).join(' ')).slice(0, 120);
      try {
        // 1) comprobar si es incrustable (1 ud.) · 2) máximo DOS búsquedas (100 ud. cada una) · 3) si falla, sin resultados
        for (const q of [base + ' audio', base]) {
          const res = (await this.searchRaw(q)).filter(r => r.ytId !== it.ytId && !deck.failed.has(r.ytId));
          const emb = await this.embeddable(res.map(r => r.ytId));
          const c = res.find(r => emb[r.ytId] !== false);
          if (c) {
            this.altMap[it.ytId] = c.ytId; store.set('altMap', this.altMap);
            deck.load({ ytId: c.ytId, title: c.title, artist: c.artist || it.artist }, { keepFailed: true });
            ADR.toast(`«${it.title}» no permite incrustarse: cargada otra versión («${c.title}»).`, 6000); return;
          }
        }
        ADR.toast(`«${it.title}»: no hay resultados posibles (no se puede incrustar y no hay otra versión).`, 6000);
      } catch (e) {
        ADR.toast(e.message === 'QUOTA' ? 'Cuota diaria de búsquedas de YouTube agotada: no se buscarán alternativas hasta mañana. Prueba con un archivo local.' : e.message === 'NOAUTH' ? `«${it.title}» no permite incrustarse. Para buscar una versión alternativa conecta tu cuenta en Ajustes → Conectar.` : 'No se pudo buscar una alternativa: ' + e.message, 7000);
        if (e.message === 'QUOTA') this.quotaUntil = Date.now() + 36e5;
      } finally { deck.alting = false; }
    },

    /* ---- pintado ---- */
    row(it, o = {}) {
      const sel = this.sel && this.sel.ytId === it.ytId;
      if (it.local) return h('div', { class: 'item' + (sel ? ' sel' : ''), onclick: () => this.select(it) },
        h('div', { class: 'ico' }, '♪'), h('div', { class: 't' }, h('b', {}, it.title), h('small', {}, it.artist || 'Archivo local')),
        h('button', { class: 'btn xs a', onclick: e => { e.stopPropagation(); this.loadTo('A', it); } }, 'A'), h('button', { class: 'btn xs b', onclick: e => { e.stopPropagation(); this.loadTo('B', it); } }, 'B'),
        h('button', { class: 'btn xs', title: 'Quitar', onclick: e => { e.stopPropagation(); this.files = this.files.filter(f => f.path !== it.path); this.saveFiles(); this.paint(); } }, '✕'));
      return h('div', { class: 'item' + (sel ? ' sel' : '') + (it.bad ? ' bad' : ''), onclick: () => this.select(it) },
        h('img', { src: it.thumb || `https://i.ytimg.com/vi/${it.ytId}/default.jpg`, loading: 'lazy', alt: '' }),
        h('div', { class: 't' }, h('b', {}, it.title), h('small', {}, [it.artist, it.dur ? fmtDur(it.dur) : ''].filter(Boolean).join(' · '))),
        it.bad ? h('span', { class: 'warn', title: 'El propietario no permite insertarla: se buscará otra versión al cargarla' }, '⚠') : null,
        h('button', { class: 'btn xs a', title: 'Cargar en deck A', onclick: e => { e.stopPropagation(); this.loadTo('A', it); } }, 'A'),
        h('button', { class: 'btn xs b', title: 'Cargar en deck B', onclick: e => { e.stopPropagation(); this.loadTo('B', it); } }, 'B'),
        o.add ? h('button', { class: 'btn xs', title: 'Guardar en la biblioteca', onclick: e => { e.stopPropagation(); this.addItem(it); } }, '＋') : null,
        o.remove ? h('button', { class: 'btn xs', title: 'Quitar', onclick: e => { e.stopPropagation(); this.remove(it.ytId); } }, '✕') : null);
    },
    paint() {
      const body = $('#lib-body'); if (!body) return;
      const keep = $('.list', body) ? $('.list', body).scrollTop : 0;
      $('#lib-tabs').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === this.tab));
      body.innerHTML = '';
      const list = (arr, o, empty) => h('div', { class: 'list' }, arr.length ? arr.map(i => this.row(i, o)) : h('div', { class: 'empty' }, empty));
      if (this.tab === 'lib') body.append(list(this.items, { remove: true }, 'Biblioteca vacía. Pega enlaces de YouTube arriba, busca canciones o abre tus playlists de YouTube Music.'));
      else if (this.tab === 'files') body.append(list(this.files, {}, 'Pulsa «Añadir carpeta» para buscar archivos de audio (mp3, wav, flac, m4a, ogg) en tu equipo.'));
      else if (this.tab === 'search') body.append(list(this.results, { add: true }, this.msg || 'Escribe arriba el nombre de una canción o artista y pulsa Intro.'));
      else if (!ADR.desktop) body.append(h('div', { class: 'empty' }, 'Las playlists de YouTube Music solo están disponibles en la aplicación de escritorio.'));
      else if (!this.googleOn) body.append(h('div', { class: 'empty' }, 'Conecta tu cuenta para ver aquí tus playlists de YouTube Music.', h('br'), h('button', { class: 'btn sm primary', onclick: () => ADR.settings.open('connect') }, 'Abrir Ajustes → Conectar')));
      else {
        body.append(
          h('div', { class: 'pls' }, this.pls ? this.pls.map(p => h('button', { class: 'btn sm' + (p.id === this.plSel ? ' sel' : ''), title: p.title, onclick: () => this.loadTracks(p.id) }, h('span', {}, p.title), h('small', {}, p.count != null ? p.count : ''))) : h('div', { class: 'empty' }, this.note || 'Cargando…')),
          this.plSel ? list(this.tracks, { add: true }, this.msg || 'Sin pistas') : h('div', { class: 'list' }, h('div', { class: 'empty' }, this.note || 'Elige una playlist. Se actualiza sola cuando haces cambios en YouTube Music.')));
      }
      const l = $('.list', body); if (l) l.scrollTop = keep;
    }
  };
})();
