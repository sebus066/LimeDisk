'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeImage, nativeTheme, powerSaveBlocker, session, shell } = require('electron');
const { Worker } = require('worker_threads');
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const { listVolumes } = require('./lib/volumes');
const { trashDuplicates } = require('./lib/duplicates');
const { sizeOf } = require('./lib/cleanup');
const { reason } = require('./lib/files');

const mac = process.platform === 'darwin';
const win32 = process.platform === 'win32';
const home = app.getPath('home');
let win = null;
const send = (ch, d) => { if (win && !win.isDestroyed()) win.webContents.send(ch, d); };

// ---- Tâches de fond : une par type, une nouvelle remplace la précédente ----
const workers = {};
function stop(task) { const w = workers[task]; if (w) { delete workers[task]; w.finish({ cancelled: true }); w.terminate(); } }
function run(task, options, { keep = false } = {}) {
  stop(task);
  return new Promise((resolve, reject) => {
    const w = new Worker(path.join(__dirname, 'worker.js'), { workerData: { task, options } });
    workers[task] = w;
    w.finish = resolve;
    const end = () => { if (workers[task] === w) delete workers[task]; };
    w.on('message', async (m) => {
      if (m.type === 'progress') send('progress', { task, ...m.progress });
      else if (m.type === 'done') { resolve(m.result); if (!keep) end(); }
      else if (m.type === 'error') { reject(new Error(m.message)); end(); w.terminate(); }
      else if (m.type === 'trash') {
        let error = null;
        try { await shell.trashItem(m.path); } catch (e) { error = reason(e); }
        w.postMessage({ type: 'trashed', id: m.id, error });
      }
    });
    w.on('error', (e) => { reject(e); end(); });
    w.on('exit', end);
  });
}

// Le rendu ne peut faire supprimer que des chemins issus d'une analyse.
let dupGroups = new Map();
let cleanItems = new Map();
let spaceFiles = new Set();
let transferring = false;

async function trashAll(paths, allowed) {
  const res = { trashed: [], failed: [] };
  for (const p of paths) {
    if (!allowed(p)) { res.failed.push({ path: p, reason: 'Élément inconnu, relance l’analyse' }); continue; }
    try { await shell.trashItem(p); res.trashed.push(p); } catch (e) { res.failed.push({ path: p, reason: reason(e) }); }
    send('progress', { task: 'trash', done: res.trashed.length + res.failed.length, total: paths.length });
  }
  return res;
}

let askSeq = 0;
function askSpace(msg) {
  const w = workers.space;
  if (!w) return null;
  return new Promise((ok) => {
    const id = ++askSeq;
    const on = (m) => { if (m.type === 'reply' && m.id === id) { w.off('message', on); ok(m.result); } };
    w.on('message', on);
    w.postMessage({ ...msg, id });
  });
}
const noteSpace = (r) => { if (r?.top) spaceFiles = new Set(r.top.map((f) => f.path)); return r; };

const api = {
  volumes: async () => (await listVolumes()).volumes,
  places: () => ['desktop', 'documents', 'downloads', 'pictures', 'videos', 'music'].map((k) => { try { return { key: k, path: app.getPath(k) }; } catch { return null; } })
    .filter((p) => p && p.path !== home && fs.existsSync(p.path)).concat({ key: 'home', path: home }),
  pick: async ({ files = false, multi = true, title }) => {
    const r = await dialog.showOpenDialog(win, { message: title, title, buttonLabel: 'Choisir', properties: ['openDirectory', 'createDirectory', ...(files ? ['openFile'] : []), ...(multi ? ['multiSelections'] : [])] });
    return r.canceled ? [] : r.filePaths;
  },
  isDir: (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } },

  dupStart: async (o) => {
    const { mounts } = await listVolumes();
    const r = await run('duplicates', { ...o, home, mounts });
    if (r.groups) dupGroups = new Map(r.groups.map((g) => [g.id, structuredClone(g)]));
    return r;
  },
  dupTrash: (req) => trashDuplicates(dupGroups, req, (p) => shell.trashItem(p), (done, total) => send('progress', { task: 'trash', done, total })),

  cleanScan: async () => {
    const cats = await run('cleanup', { home });
    if (cats.cancelled) return cats;
    cleanItems = new Map(cats.flatMap((c) => c.items.map((i) => [i.path, i])));
    let trash = null; // illisible sans l'accès complet au disque
    if (mac) try { fs.readdirSync(path.join(home, '.Trash')); trash = sizeOf(path.join(home, '.Trash')); } catch { /* accès refusé */ }
    return { cats, trash };
  },
  cleanTrash: (paths) => trashAll(paths, (p) => cleanItems.has(p)),
  emptyTrash: () => new Promise((ok) => {
    if (win32) return execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue; exit 0'], { windowsHide: true }, (e) => ok(e ? { error: 'Windows n’a pas pu vider la corbeille.' } : {}));
    if (!mac) return ok({ error: 'Indisponible sur ce système' });
    execFile('/usr/bin/osascript', ['-e', 'with timeout of 3600 seconds', '-e', 'tell application "Finder" to if (count of items of trash) > 0 then empty trash', '-e', 'end timeout'],
      (e, _o, err) => ok(e ? { error: /-1743/.test(err) ? 'Autorise LimeDisk à contrôler le Finder dans Réglages Système › Confidentialité et sécurité › Automatisation.' : 'Le Finder n’a pas pu vider la corbeille.' } : {}));
  }),
  openTrash: () => { if (mac) shell.openPath(path.join(home, '.Trash')); else if (win32) execFile('explorer.exe', ['shell:RecycleBinFolder'], () => {}); },

  spaceStart: async (root) => noteSpace(await run('space', { root, mounts: (await listVolumes()).mounts }, { keep: true })),
  spaceView: (p) => askSpace({ type: 'view', path: p }),
  spaceTrash: async ({ paths, at }) => {
    const res = await trashAll(paths, (p) => spaceFiles.has(p));
    return { ...res, next: noteSpace(await askSpace({ type: 'remove', paths: res.trashed, path: at })) };
  },

  measure: async (sources) => run('measure', { sources }),
  xferStart: async (o) => {
    if (transferring) throw new Error('Un transfert est déjà en cours');
    transferring = true;
    const block = powerSaveBlocker.start('prevent-app-suspension');
    try { return await run('transfer', o); } finally { transferring = false; powerSaveBlocker.stop(block); if (win && !win.isDestroyed()) win.setProgressBar(-1); }
  },
  xferControl: (type) => { if (['pause', 'resume', 'cancel'].includes(type)) workers.transfer?.postMessage({ type }); },

  cancel: (task) => { if (['duplicates', 'cleanup', 'space', 'measure'].includes(task)) stop(task); },
  reveal: (p) => shell.showItemInFolder(p),
  preview: (p) => { if (mac) win.previewFile(p); else shell.openPath(p); },
  thumb: async ({ path: p, size }) => {
    try {
      let img;
      if (mac || win32) img = await nativeImage.createThumbnailFromPath(p, { width: size, height: size }).catch(() => null);
      else if (/\.(png|jpe?g)$/i.test(p) && fs.statSync(p).size < 2e7) { img = nativeImage.createFromPath(p); if (!img.isEmpty()) img = img.resize({ width: size }); }
      if (!img || img.isEmpty()) img = await app.getFileIcon(p, { size: 'normal' });
      return img.isEmpty() ? null : img.toDataURL();
    } catch { return null; }
  },
  fullAccess: () => {
    if (!mac) return true;
    try { fs.closeSync(fs.openSync(path.join(home, 'Library/Application Support/com.apple.TCC/TCC.db'), 'r')); return true; } catch { return false; }
  },
  openAccess: () => shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'),
};
for (const [name, fn] of Object.entries(api)) {
  ipcMain.handle(name, (e, arg) => { if (e.senderFrame !== win?.webContents.mainFrame) throw new Error('Refusé'); return fn(arg); });
}

function menu() {
  const go = (label, view, n) => ({ label, accelerator: 'CmdOrCtrl+' + n, click: () => send('go', view) });
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: 'LimeDisk', submenu: [{ role: 'about', label: 'À propos de LimeDisk' }, { type: 'separator' }, { role: 'hide', label: 'Masquer LimeDisk' }, { role: 'hideOthers', label: 'Masquer les autres' }, { role: 'unhide', label: 'Tout afficher' }, { type: 'separator' }, { role: 'quit', label: 'Quitter LimeDisk' }] }] : []),
    { label: 'Édition', submenu: [{ role: 'undo', label: 'Annuler' }, { role: 'redo', label: 'Rétablir' }, { type: 'separator' }, { role: 'cut', label: 'Couper' }, { role: 'copy', label: 'Copier' }, { role: 'paste', label: 'Coller' }, { role: 'selectAll', label: 'Tout sélectionner' }] },
    { label: 'Présentation', submenu: [go('Disques', 'home', 1), go('Doublons', 'duplicates', 2), go('Nettoyage', 'cleanup', 3), go('Espace disque', 'space', 4), go('Transfert', 'transfer', 5), { type: 'separator' }, { role: 'togglefullscreen', label: 'Plein écran' }] },
    { role: 'windowMenu', label: 'Fenêtre', submenu: [{ role: 'minimize', label: 'Réduire' }, { role: 'zoom', label: 'Réduire/agrandir' }, { role: 'close', label: 'Fermer' }] },
  ]));
}

/** Boutons de fenêtre de Windows, posés sur le papier. */
const overlay = () => (nativeTheme.shouldUseDarkColors ? { color: '#1c1b1b', symbolColor: '#f0edea', height: 29 } : { color: '#f6f5f3', symbolColor: '#1f1d1c', height: 29 });
if (win32) nativeTheme.on('updated', () => { if (win && !win.isDestroyed()) win.setTitleBarOverlay(overlay()); });

function create() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 1000, minHeight: 660, show: false, title: 'LimeDisk',
    ...(mac ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 19, y: 19 }, backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1b1b' : '#f6f5f3' } : { titleBarStyle: win32 ? 'hidden' : 'default', ...(win32 ? { titleBarOverlay: overlay() } : {}), backgroundColor: overlay().color }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('close', (e) => {
    if (!transferring) return;
    const c = dialog.showMessageBoxSync(win, { type: 'warning', message: 'Un transfert est en cours', detail: 'Les fichiers déjà copiés sont conservés. Celui en cours sera abandonné, et aucun original non vérifié n’est supprimé.', buttons: ['Continuer le transfert', 'Arrêter et fermer'], defaultId: 0, cancelId: 0 });
    e.preventDefault();
    if (c !== 1) return;
    const w = workers.transfer;
    const bye = () => { transferring = false; app.quit(); };
    if (!w) return bye();
    w.once('exit', bye);
    w.postMessage({ type: 'cancel' });
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.loadFile(path.join(__dirname, 'ui/index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  // Aucune connexion possible : même les services internes de Chromium ne trouvent ni proxy ni adresse.
  app.commandLine.appendSwitch('no-proxy-server');
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
  app.commandLine.appendSwitch('disable-background-networking');
  app.commandLine.appendSwitch('disable-component-update');
  app.whenReady().then(() => {
    // La page ne charge que les fichiers de l'app et les vignettes.
    session.defaultSession.setSpellCheckerEnabled(false);
    session.defaultSession.webRequest.onBeforeRequest((d, ok) => ok({ cancel: !/^(file|data|devtools):/.test(d.url) }));
    menu(); create();
  });
  app.on('window-all-closed', () => app.quit());
}
