'use strict';
const fs = require('fs');
const path = require('path');
const { diskSize, readDir, extOf, WIN } = require('./files');

function sizeOf(p) {
  let st;
  try { st = fs.lstatSync(p); } catch { return 0; }
  if (!st.isDirectory()) return diskSize(st);
  let n = 0;
  for (const e of readDir(p)) n += sizeOf(path.join(p, e.name));
  return n;
}

const DEV_CACHES = new Set(['homebrew', 'pip', 'yarn', 'pnpm', 'cocoapods', 'go-build', 'node-gyp', 'typescript', 'ms-playwright', 'electron', 'org.swift.swiftpm', 'jetbrains']);
const INSTALLERS = new Set(WIN ? ['.exe', '.msi', '.msix', '.iso'] : ['.dmg', '.pkg', '.iso', '.xip']);
const OLD = 180 * 864e5;

/** Quelque chose a-t-il bougé depuis `since` ? On regarde aussi l'intérieur, et la date d'arrivée de l'élément lui-même. */
function touched(p, since, top = true) {
  let st;
  try { st = fs.lstatSync(p); } catch { return true; } // illisible : on ne le propose pas
  if (Math.max(st.mtimeMs, st.birthtimeMs || 0, top ? st.ctimeMs : 0) >= since) return true;
  if (!st.isDirectory()) return false;
  let blind = false;
  const kids = readDir(p, () => { blind = true; });
  return blind || kids.some((e) => e.name !== '.DS_Store' && touched(path.join(p, e.name), since, false));
}

/** Emplacements connus uniquement : rien n'est deviné, rien hors du dossier de l'utilisateur. */
function scanCleanup(home, emit = () => {}, now = Date.now(), platform = process.platform) {
  const h = (...s) => path.join(home, ...s);
  const kids = (dir, keep = () => true) => readDir(dir).filter((e) => e.name !== '.DS_Store' && !e.isSymbolicLink() && keep(e)).map((e) => ({ path: path.join(dir, e.name), name: e.name }));
  const one = (p, name) => (fs.existsSync(p) ? [{ path: path.normalize(p), name }] : []);
  const caches = h('Library/Caches');
  const dl = h('Downloads');
  const visible = (e) => !e.name.startsWith('.');

  const macCats = () => [
    { id: 'caches', title: 'Caches des applications', safe: true, note: 'Recréés automatiquement. Ferme tes applications avant de les nettoyer.',
      list: () => kids(caches, (e) => e.isDirectory() && !e.name.startsWith('com.apple.') && !/limedisk/i.test(e.name) && !DEV_CACHES.has(e.name.toLowerCase())) },
    { id: 'logs', title: 'Journaux', safe: true, note: 'Historiques techniques et rapports de plantage.', list: () => kids(h('Library/Logs')) },
    { id: 'dev', title: 'Caches de développement', safe: true, note: 'Xcode, npm, Homebrew, pip… Retéléchargés ou recompilés au besoin.',
      list: () => [...kids(h('Library/Developer/Xcode/DerivedData')), ...one(h('Library/Developer/CoreSimulator/Caches'), 'Simulateurs iOS (caches)'),
        ...one(h('.npm/_cacache'), 'npm'), ...one(h('.gradle/caches'), 'Gradle'), ...one(h('.cargo/registry/cache'), 'Cargo'),
        ...kids(caches, (e) => DEV_CACHES.has(e.name.toLowerCase()))] },
    { id: 'installers', title: 'Installeurs téléchargés', safe: false, note: 'Images disque et paquets dans Téléchargements, inutiles une fois l’application installée.',
      list: () => kids(dl, (e) => INSTALLERS.has(extOf(e.name))) },
    { id: 'downloads', title: 'Anciens téléchargements', safe: false, note: 'Éléments de Téléchargements où rien n’a changé depuis plus de six mois.',
      list: () => kids(dl, (e) => visible(e) && !INSTALLERS.has(extOf(e.name)) && !touched(path.join(dl, e.name), now - OLD)) },
    { id: 'devices', title: 'Symboles d’appareils iOS', safe: false, note: 'Utilisés par Xcode pour déboguer sur un iPhone ou un iPad.', list: () => kids(h('Library/Developer/Xcode/iOS DeviceSupport'), (e) => e.isDirectory()) },
    { id: 'backups', title: 'Sauvegardes d’iPhone et d’iPad', safe: false, note: 'Ne supprime que les sauvegardes dont tu n’as plus besoin.', list: () => kids(h('Library/Application Support/MobileSync/Backup'), (e) => e.isDirectory()) },
  ];
  // Windows : mêmes catégories, rangées dans AppData. Les identifiants sont ceux de l'interface.
  const local = (...p) => h('AppData', 'Local', ...p);
  const roam = (...p) => h('AppData', 'Roaming', ...p);
  const profiles = (dir, names, label) => kids(dir, (e) => e.isDirectory()).flatMap((p) => names.flatMap((n) => one(path.join(p.path, n), `${label}, ${p.name}`)));
  // Spotify n'y est pas : son dossier contient aussi la musique téléchargée pour l'écoute hors ligne.
  const winCats = () => [
    { id: 'caches', title: 'Caches des applications', safe: true, note: 'Recréés automatiquement. Ferme tes applications avant de les nettoyer.',
      list: () => [...profiles(local('Google/Chrome/User Data'), ['Cache', 'Code Cache'], 'Chrome'), ...profiles(local('Microsoft/Edge/User Data'), ['Cache', 'Code Cache'], 'Edge'),
        ...profiles(local('BraveSoftware/Brave-Browser/User Data'), ['Cache', 'Code Cache'], 'Brave'), ...profiles(local('Mozilla/Firefox/Profiles'), ['cache2'], 'Firefox'),
        ...one(roam('discord/Cache'), 'Discord'), ...one(roam('Slack/Cache'), 'Slack'), ...one(roam('Code/Cache'), 'VS Code'), ...one(roam('Code/CachedData'), 'VS Code (données)'), ...one(local('D3DSCache'), 'Cache graphique DirectX')] },
    { id: 'logs', title: 'Fichiers temporaires et rapports', safe: true, note: 'Fichiers temporaires de plus de deux jours et rapports de plantage.',
      list: () => [...kids(local('Temp'), (e) => !touched(path.join(local('Temp'), e.name), now - 2 * 864e5)), ...kids(local('CrashDumps'))] },
    { id: 'dev', title: 'Caches de développement', safe: true, note: 'npm, pip, NuGet, Yarn… Retéléchargés au besoin.',
      list: () => [...one(local('npm-cache/_cacache'), 'npm'), ...one(local('pip/Cache'), 'pip'), ...one(local('Yarn/Cache'), 'Yarn'), ...one(local('NuGet/v3-cache'), 'NuGet'), ...one(h('.gradle/caches'), 'Gradle'), ...one(h('.cargo/registry/cache'), 'Cargo')] },
    { id: 'installers', title: 'Installeurs téléchargés', safe: false, note: 'Programmes et images disque de Téléchargements. Certains .exe s’utilisent sans installation.', list: () => kids(dl, (e) => INSTALLERS.has(extOf(e.name))) },
    { id: 'downloads', title: 'Anciens téléchargements', safe: false, note: 'Éléments de Téléchargements où rien n’a changé depuis plus de six mois.', list: () => kids(dl, (e) => visible(e) && e.name.toLowerCase() !== 'desktop.ini' && !INSTALLERS.has(extOf(e.name)) && !touched(path.join(dl, e.name), now - OLD)) },
    { id: 'backups', title: 'Sauvegardes d’iPhone et d’iPad', safe: false, note: 'Ne supprime que les sauvegardes dont tu n’as plus besoin.', list: () => [...kids(roam('Apple Computer/MobileSync/Backup'), (e) => e.isDirectory()), ...kids(h('Apple/MobileSync/Backup'), (e) => e.isDirectory())] },
  ];
  const cats = (platform === 'win32' ? winCats : macCats)();
  return cats.map(({ list, ...c }, i) => {
    emit({ title: c.title, index: i, total: cats.length });
    const items = list().map((it) => {
      let m = 0;
      try { m = fs.lstatSync(it.path).mtimeMs; } catch { /* disparu entre-temps */ }
      return { ...it, size: sizeOf(it.path), mtime: m };
    }).filter((it) => it.size > 0).sort((a, b) => b.size - a.size);
    return { ...c, items, size: items.reduce((n, it) => n + it.size, 0) };
  });
}

module.exports = { scanCleanup, sizeOf };
