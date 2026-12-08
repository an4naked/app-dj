'use strict';
/*
 * Conexiones con cuentas (YouTube / Google) en el proceso principal.
 * - OAuth 2.0 con PKCE en el navegador del sistema (Google bloquea los inicios de sesión embebidos).
 * - Los tokens y las credenciales se guardan cifrados con safeStorage (DPAPI en Windows)
 *   y nunca llegan a la página.
 * - Solo se LEE (playlists y pistas): la app no modifica nada en tus cuentas.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app, safeStorage, shell } = require('electron');

const CALLBACK_PATH = '/oauth/callback';
let redirectUri = '';
const pending = new Map();           // state -> {resolve, reject, timer}
let vault = null;

const b64url = buf => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const vaultFile = () => path.join(app.getPath('userData'), 'vault.json');

function loadVault() {
  if (vault) return vault;
  vault = {};
  try {
    const raw = JSON.parse(fs.readFileSync(vaultFile(), 'utf8'));
    for (const k of Object.keys(raw)) {
      try {
        const v = raw[k];
        vault[k] = JSON.parse(v.enc ? safeStorage.decryptString(Buffer.from(v.d, 'base64')) : v.d);
      } catch (e) { /* entrada ilegible: se ignora */ }
    }
  } catch (e) { /* primera ejecución */ }
  return vault;
}
function saveVault() {
  const out = {};
  const enc = safeStorage.isEncryptionAvailable();
  for (const k of Object.keys(vault)) {
    const s = JSON.stringify(vault[k]);
    out[k] = enc ? { enc: true, d: safeStorage.encryptString(s).toString('base64') } : { enc: false, d: s };
  }
  fs.mkdirSync(path.dirname(vaultFile()), { recursive: true });
  fs.writeFileSync(vaultFile(), JSON.stringify(out));
}

function setRedirect(origin) { redirectUri = origin + CALLBACK_PATH; }

/* ---- callback del navegador (lo llama el servidor local) ---- */
function handleCallback(query) {
  const state = query.get('state'), p = pending.get(state);
  const page = (title, msg) => `<!doctype html><meta charset="utf-8"><title>ADRmixer</title><body style="font:16px system-ui;background:#0b0d12;color:#e7ebf3;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h1 style="margin:0 0 8px">${title}</h1><p style="color:#8791a5">${msg}</p></div>`;
  if (!p) return page('Enlace caducado', 'Vuelve a ADRmixer e inicia sesión de nuevo.');
  pending.delete(state); clearTimeout(p.timer);
  if (query.get('error')) {
    const e = query.get('error');
    p.reject(new Error(e === 'access_denied' ? 'Google ha denegado el acceso (access_denied): la app está en modo «Prueba» y tu correo no figura como usuario de prueba. En Google Cloud → Pantalla de consentimiento OAuth → Público → Usuarios de prueba, añade tu correo (o publica la app).' : 'Google devolvió: ' + e));
    return page('No se pudo conectar', e === 'access_denied' ? 'Acceso denegado: añade tu correo en Google Cloud → Pantalla de consentimiento OAuth → Público → Usuarios de prueba (o publica la app). Después vuelve a intentarlo.' : 'Puedes cerrar esta pestaña.');
  }
  p.resolve({ code: query.get('code') });
  return page('ADRmixer conectado', 'Ya puedes cerrar esta pestaña y volver a la aplicación.');
}
function waitCallback(state) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(state); reject(new Error('Tiempo de espera agotado (3 min)')); }, 180000);
    pending.set(state, { resolve, reject, timer });
  });
}

async function http(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* no JSON */ }
  if (!res.ok) {
    const msg = (json && (json.error_description || (json.error && (json.error.message || json.error)))) || text.slice(0, 200) || res.statusText;
    const err = new Error(`${res.status}: ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`); err.status = res.status; throw err;
  }
  return json;
}
const form = o => new URLSearchParams(Object.entries(o).filter(([, v]) => v != null && v !== '')).toString();

/* ---- definición de proveedores ---- */
const P = {
  google: {
    label: 'YouTube / YouTube Music',
    auth: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/youtube.readonly',
    needsSecret: true,
    authParams: () => ({ access_type: 'offline', prompt: 'consent' }),
    async profile(call) {
      const j = await call('https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&mine=true');
      const c = (j.items || [])[0];
      return { name: c ? c.snippet.title : 'Cuenta de Google', likes: c && c.contentDetails && c.contentDetails.relatedPlaylists ? c.contentDetails.relatedPlaylists.likes : null };
    }
  }
};

function slot(provider) {
  if (!P[provider]) throw new Error('Proveedor desconocido');
  const v = loadVault(); v[provider] = v[provider] || {}; return v[provider];
}

async function login(provider, creds) {
  const def = P[provider], s = slot(provider);
  const clientId = (creds && creds.clientId || s.clientId || '').trim();
  const clientSecret = (creds && creds.clientSecret != null ? creds.clientSecret : s.clientSecret || '').trim();
  if (!clientId) throw new Error('Falta el Client ID');
  if (def.needsSecret && !clientSecret) throw new Error('Falta el Client secret');
  if (!redirectUri) throw new Error('El servidor local no está listo');

  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const state = b64url(crypto.randomBytes(16));
  const url = def.auth + '?' + form(Object.assign({
    client_id: clientId, response_type: 'code', redirect_uri: redirectUri, scope: def.scope,
    state, code_challenge: challenge, code_challenge_method: 'S256'
  }, def.authParams()));
  const wait = waitCallback(state);
  wait.catch(() => { /* se gestiona abajo */ });
  await shell.openExternal(url);
  const { code } = await wait;
  if (!code) throw new Error('No se recibió el código de autorización');

  const tok = await http(def.token, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, client_id: clientId, client_secret: clientSecret, code_verifier: verifier })
  });
  s.clientId = clientId; s.clientSecret = clientSecret;
  s.access = tok.access_token; s.refresh = tok.refresh_token || s.refresh; s.exp = Date.now() + (tok.expires_in || 3600) * 1000;
  saveVault();
  s.profile = await def.profile(url2 => call(provider, url2));
  saveVault();
  return status();
}

async function refresh(provider) {
  const def = P[provider], s = slot(provider);
  if (!s.refresh) throw new Error('Sesión caducada: inicia sesión de nuevo');
  const tok = await http(def.token, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'refresh_token', refresh_token: s.refresh, client_id: s.clientId, client_secret: s.clientSecret })
  });
  s.access = tok.access_token; if (tok.refresh_token) s.refresh = tok.refresh_token;
  s.exp = Date.now() + (tok.expires_in || 3600) * 1000; saveVault();
}

async function call(provider, url, opts = {}) {
  const s = slot(provider);
  if (!s.access) throw new Error('No has iniciado sesión');
  if (Date.now() > (s.exp || 0) - 60000) await refresh(provider);
  const go = () => http(url, Object.assign({}, opts, { headers: Object.assign({ Authorization: 'Bearer ' + s.access }, opts.headers || {}) }));
  try { return await go(); }
  catch (e) { if (e.status === 401 && s.refresh) { await refresh(provider); return go(); } throw e; }
}

function logout(provider) {
  const v = loadVault(), s = v[provider];
  if (s) { delete s.access; delete s.refresh; delete s.exp; delete s.profile; saveVault(); }
  return status();
}

function status() {
  const v = loadVault(), out = { redirectUri, encrypted: safeStorage.isEncryptionAvailable() };
  for (const k of Object.keys(P)) {
    const s = v[k] || {};
    out[k] = { label: P[k].label, needsSecret: P[k].needsSecret, hasCreds: !!s.clientId, clientId: s.clientId || '', connected: !!(s.refresh || s.access), name: s.profile ? s.profile.name : '' };
  }
  return out;
}

/* ---- datos: playlists y pistas ---- */
const isoDur = d => { const m = /PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(d || ''); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };

async function playlists(provider) {
  const s = slot(provider), out = [];
  if (provider === 'google') {
    let page = '', n = 0;
    do {
      const j = await call('google', 'https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=50' + (page ? '&pageToken=' + page : ''));
      for (const it of j.items || []) out.push({ id: it.id, title: it.snippet.title, count: it.contentDetails.itemCount, rev: it.etag, thumb: it.snippet.thumbnails && it.snippet.thumbnails.default ? it.snippet.thumbnails.default.url : '' });
      page = j.nextPageToken; n++;
    } while (page && n < 10);
    if (s.profile && s.profile.likes) out.unshift({ id: s.profile.likes, title: 'Vídeos que me gustan', count: null, rev: '' });
  }
  return out;
}

async function tracks(provider, id) {
  if (!/^[A-Za-z0-9_-]{2,64}$/.test(String(id))) throw new Error('Identificador de playlist no válido');
  const out = [];
  if (provider === 'google') {
    let page = '', n = 0;
    do {
      const j = await call('google', 'https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=' + encodeURIComponent(id) + (page ? '&pageToken=' + page : ''));
      for (const it of j.items || []) {
        const t = it.snippet.title;
        if (t === 'Private video' || t === 'Deleted video' || !it.contentDetails.videoId) continue;
        out.push({ ytId: it.contentDetails.videoId, title: t, artist: (it.snippet.videoOwnerChannelTitle || '').replace(/ - Topic$/, ''), thumb: it.snippet.thumbnails && it.snippet.thumbnails.default ? it.snippet.thumbnails.default.url : '', embeddable: null, duration: 0 });
      }
      page = j.nextPageToken; n++;
    } while (page && n < 10);
    // estado de incrustación y duración (1 unidad de cuota por cada 50 vídeos)
    for (let i = 0; i < out.length; i += 50) {
      const ids = out.slice(i, i + 50).map(x => x.ytId).join(',');
      try {
        const j = await call('google', 'https://www.googleapis.com/youtube/v3/videos?part=status,contentDetails&id=' + ids);
        const m = new Map((j.items || []).map(v => [v.id, v]));
        out.slice(i, i + 50).forEach(t => { const v = m.get(t.ytId); if (v) { t.embeddable = !!v.status.embeddable; t.duration = isoDur(v.contentDetails.duration); } });
      } catch (e) { /* datos opcionales */ }
    }
    return { tracks: out };
  }
  throw new Error('Proveedor no admitido');
}

async function search(q) {
  if (typeof q !== 'string' || !q.trim()) return [];
  const j = await call('google', 'https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=10&q=' + encodeURIComponent(q.slice(0, 200)));
  return (j.items || []).filter(i => i.id && i.id.videoId).map(i => ({ ytId: i.id.videoId, title: i.snippet.title, artist: i.snippet.channelTitle, thumb: i.snippet.thumbnails && i.snippet.thumbnails.default ? i.snippet.thumbnails.default.url : '' }));
}

async function embeddable(ids) {         // 1 unidad de cuota por cada 50 ids (la búsqueda cuesta 100)
  const out = {};
  for (let i = 0; i < ids.length; i += 50) {
    const j = await call('google', 'https://www.googleapis.com/youtube/v3/videos?part=status&id=' + ids.slice(i, i + 50).map(encodeURIComponent).join(','));
    (j.items || []).forEach(v => { out[v.id] = !!(v.status && v.status.embeddable); });
  }
  return out;
}

module.exports = { embeddable, setRedirect, handleCallback, login, logout, status, playlists, tracks, search, CALLBACK_PATH };
