'use strict';
const { app, BrowserWindow, Menu, session, shell, powerSaveBlocker, ipcMain, webFrameMain } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');
const providers = require('./providers');

app.setName('ADRmixer');

/*
 * Servidor local con puerto FIJO:
 *  - YouTube rechaza reproductores incrustados sin origen http(s) válido (error 153).
 *  - localStorage (biblioteca, mapeos, tema…) se guarda por origen: el puerto debe ser estable.
 *  - Recibe también la redirección OAuth (/oauth/callback) de Google y Spotify.
 */
const PREFERRED_PORT = 47831;
const HOST = '127.0.0.1';
const APP_DIR = path.join(__dirname, 'app');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2' };

let server = null, origin = '', win = null, advancedAudio = false;
const bridgeSrc = () => fs.readFileSync(path.join(__dirname, 'audio-bridge.js'), 'utf8');

function handler(req, res) {
  let u;
  try { u = new URL(req.url, 'http://x'); } catch (e) { res.writeHead(400); return res.end(); }
  if (u.pathname === providers.CALLBACK_PATH) {
    const html = providers.handleCallback(u.searchParams);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(html);
  }
  let urlPath = decodeURIComponent(u.pathname);
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.normalize(path.join(APP_DIR, urlPath));
  if (!file.startsWith(APP_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}
function listen(port) {
  return new Promise((resolve, reject) => {
    const s = http.createServer(handler);
    s.once('error', reject);
    s.listen(port, HOST, () => resolve(s));
  });
}
async function startServer() {
  try { server = await listen(PREFERRED_PORT); } catch (e) { server = await listen(0); }
  origin = `http://${HOST}:${server.address().port}`;
  providers.setRedirect(origin);
}

/* ---- estado de la ventana ---- */
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadState() { try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch (e) { return {}; } }
function saveState() {
  if (!win || win.isDestroyed()) return;
  try { fs.mkdirSync(path.dirname(stateFile()), { recursive: true }); fs.writeFileSync(stateFile(), JSON.stringify(Object.assign({}, win.getNormalBounds(), { maximized: win.isMaximized() }))); } catch (e) { /* no crítico */ }
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Archivo', submenu: [{ role: 'quit', label: 'Salir' }] },
    {
      label: 'Ver', submenu: [
        { role: 'reload', label: 'Recargar' }, { role: 'togglefullscreen', label: 'Pantalla completa' }, { type: 'separator' },
        { role: 'zoomIn', label: 'Acercar' }, { role: 'zoomOut', label: 'Alejar' }, { role: 'resetZoom', label: 'Tamaño normal' }, { type: 'separator' },
        { role: 'toggleDevTools', label: 'Herramientas de desarrollo' }
      ]
    }
  ]));
}

/* ---- puente de audio (solo si el usuario activa "Audio avanzado") ---- */
const isPlayerFrame = url => /^https:\/\/www\.youtube(-nocookie)?\.com\/embed(\/|\?)/.test(url || '');
async function inject(frame) {
  try { await frame.executeJavaScript(bridgeSrc().replace('__PARENT_ORIGIN__', origin)); } catch (e) { /* el marco se recargó */ }
}
function injectAll() {
  if (!win || win.isDestroyed()) return;
  for (const f of win.webContents.mainFrame.framesInSubtree) if (isPlayerFrame(f.url)) inject(f);
}

function setupSession() {
  const ses = session.defaultSession;
  const ours = o => typeof o === 'string' && o.startsWith(origin);
  const ytOrigin = o => typeof o === 'string' && /^https:\/\/www\.youtube(-nocookie)?\.com/.test(o);
  const allowed = new Set(['midi', 'midiSysex', 'fullscreen', 'media']);
  const ok = (perm, o) => allowed.has(perm) && (ours(o) || (perm === 'media' && advancedAudio && ytOrigin(o)));
  ses.setPermissionRequestHandler((wc, permission, cb, details) => cb(ok(permission, (details && details.requestingUrl) || wc.getURL())));
  ses.setPermissionCheckHandler((wc, permission, reqOrigin) => ok(permission, reqOrigin || (wc && wc.getURL())));
  ses.webRequest.onBeforeSendHeaders({ urls: ['https://www.youtube.com/*', 'https://www.youtube-nocookie.com/*'] }, (details, cb) => {
    const h = details.requestHeaders;
    if (!h.Referer && !h.referer) h.Referer = origin + '/';
    cb({ requestHeaders: h });
  });
}

function setupIpc() {
  const fromApp = e => e.senderFrame && e.senderFrame.url && e.senderFrame.url.startsWith(origin);
  const guard = fn => async (e, ...a) => { if (!fromApp(e)) throw new Error('No autorizado'); return fn(...a); };
  ipcMain.handle('audio:advanced', guard(on => { advancedAudio = !!on; if (advancedAudio) injectAll(); return advancedAudio; }));
  ipcMain.handle('connect:status', guard(() => providers.status()));
  ipcMain.handle('connect:login', guard((p, creds) => providers.login(String(p), creds || {})));
  ipcMain.handle('connect:logout', guard(p => providers.logout(String(p))));
  ipcMain.handle('connect:playlists', guard(p => providers.playlists(String(p))));
  ipcMain.handle('connect:tracks', guard((p, id) => providers.tracks(String(p), String(id))));
  ipcMain.handle('connect:search', guard(q => providers.search(String(q))));
  ipcMain.handle('app:openExternal', guard(url => { if (/^https:\/\//i.test(String(url))) return shell.openExternal(String(url)); return false; }));
  ipcMain.handle('app:version', guard(() => app.getVersion()));
}

function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    width: st.width || 1600, height: st.height || 900, x: st.x, y: st.y,
    minWidth: 1180, minHeight: 700,
    backgroundColor: '#0a0b0f', title: 'ADRmixer',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true, show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false
    }
  });
  if (st.maximized !== false) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', saveState);
  win.on('closed', () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(origin)) { e.preventDefault(); if (/^https:\/\//i.test(url)) shell.openExternal(url); } });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
  win.webContents.on('did-frame-finish-load', (e, isMain, pid, rid) => {
    if (isMain || !advancedAudio) return;
    const f = webFrameMain.fromId(pid, rid);
    if (f && isPlayerFrame(f.url)) inject(f);
  });
  win.webContents.on('did-start-navigation', (e, url, inPlace, isMain) => { if (isMain) advancedAudio = false; });
  win.loadURL(origin + '/');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    await startServer();
    setupSession();
    setupIpc();
    buildMenu();
    powerSaveBlocker.start('prevent-app-suspension');
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });
  app.on('window-all-closed', () => { if (server) server.close(); app.quit(); });
}
