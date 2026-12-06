'use strict';
const { app, BrowserWindow, Menu, session, shell, powerSaveBlocker } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

/*
 * Por qué un servidor local y no file://:
 *  - YouTube rechaza reproductores incrustados sin origen http(s) válido (error 153).
 *  - localStorage (biblioteca, asignaciones MIDI, claves…) se guarda por origen, así que
 *    el puerto tiene que ser FIJO para que los datos persistan entre sesiones.
 */
const PREFERRED_PORT = 47831;
const HOST = '127.0.0.1';
const APP_DIR = path.join(__dirname, 'app');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.json': 'application/json' };

let server = null;
let origin = '';
let win = null;

function handler(req, res) {
  let urlPath = '/';
  try { urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch (e) { res.writeHead(400); return res.end(); }
  if (urlPath === '/') urlPath = '/index.html';
  const file = path.normalize(path.join(APP_DIR, urlPath));
  if (!file.startsWith(APP_DIR + path.sep)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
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
  try { server = await listen(PREFERRED_PORT); }
  catch (e) { server = await listen(0); }   // puerto ocupado: uno aleatorio (los datos guardados no se compartirán)
  origin = `http://${HOST}:${server.address().port}`;
}

/* ---- estado de la ventana ---- */
const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');
function loadState() {
  try { return JSON.parse(fs.readFileSync(stateFile(), 'utf8')); } catch (e) { return {}; }
}
function saveState() {
  if (!win || win.isDestroyed()) return;
  try {
    const b = win.getNormalBounds();
    fs.writeFileSync(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  } catch (e) { /* no crítico */ }
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'Archivo',
      submenu: [{ role: 'quit', label: 'Salir' }]
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'reload', label: 'Recargar' },
        { role: 'togglefullscreen', label: 'Pantalla completa' },
        { type: 'separator' },
        { role: 'zoomIn', label: 'Acercar' },
        { role: 'zoomOut', label: 'Alejar' },
        { role: 'resetZoom', label: 'Tamaño normal' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Herramientas de desarrollo' }
      ]
    }
  ]));
}

function setupSession() {
  const ses = session.defaultSession;
  const ours = o => typeof o === 'string' && o.startsWith(origin);
  const allowed = new Set(['midi', 'midiSysex', 'fullscreen']);

  // MIDI y pantalla completa se conceden sin preguntar, solo a nuestra propia página
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(allowed.has(permission) && ours(details && details.requestingUrl || wc.getURL()));
  });
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin) => {
    return allowed.has(permission) && ours(requestingOrigin || (wc && wc.getURL()));
  });

  // Refuerzo: YouTube exige Referer en los reproductores incrustados
  ses.webRequest.onBeforeSendHeaders(
    { urls: ['https://www.youtube.com/*', 'https://www.youtube-nocookie.com/*'] },
    (details, cb) => {
      const h = details.requestHeaders;
      if (!h.Referer && !h.referer) h.Referer = origin + '/';
      cb({ requestHeaders: h });
    }
  );
}

function createWindow() {
  const st = loadState();
  win = new BrowserWindow({
    width: st.width || 1400,
    height: st.height || 900,
    x: st.x, y: st.y,
    minWidth: 820, minHeight: 600,
    backgroundColor: '#0b0d12',
    title: 'WebDJ',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      autoplayPolicy: 'no-user-gesture-required',
      backgroundThrottling: false   // que los loops y fundidos sigan al minimizar o tapar la ventana
    }
  });
  if (st.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', saveState);
  win.on('closed', () => { win = null; });

  // enlaces externos al navegador del sistema; nada de abrir ventanas nuevas
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(origin)) { e.preventDefault(); if (/^https:\/\//i.test(url)) shell.openExternal(url); }
  });
  // F11 también con el menú oculto
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });

  win.loadURL(origin + '/');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });

  app.whenReady().then(async () => {
    await startServer();
    setupSession();
    buildMenu();
    powerSaveBlocker.start('prevent-app-suspension');
    createWindow();
    app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
  });

  app.on('window-all-closed', () => { if (server) server.close(); app.quit(); });
}
