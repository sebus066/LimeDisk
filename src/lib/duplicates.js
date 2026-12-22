'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { protectedDirs, norm, SKIP_NAMES, SKIP_EXT, fileId, extOf, kindOf, isPackage, isDataless, throttle, readDir, reason } = require('./files');

const EDGE = 64 * 1024;
const CHUNK = 4 * 1024 * 1024;

/** Le paquet (photothèque, projet…) que désigne ce dossier ou qui le contient. */
function packageOf(root) {
  const found = (p) => p.split(path.sep).find((s) => isPackage(s));
  let real = root;
  try { real = fs.realpathSync(root); } catch { /* illisible : le parcours le signalera */ }
  return found(path.resolve(root)) || found(real);
}

function hashEdges(file, size) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(EDGE * 2);
    const a = fs.readSync(fd, buf, 0, EDGE, 0);
    const b = fs.readSync(fd, buf, a, EDGE, Math.max(0, size - EDGE));
    return crypto.createHash('sha256').update(buf.subarray(0, a + b)).digest('hex');
  } finally { fs.closeSync(fd); }
}

function hashFull(file, buf, onBytes) {
  const fd = fs.openSync(file, 'r');
  try {
    const h = crypto.createHash('sha256');
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) { h.update(buf.subarray(0, n)); onBytes(n); }
    return h.digest('hex');
  } finally { fs.closeSync(fd); }
}

/**
 * Trois passes, de la moins chère à la plus chère : taille, extrémités, contenu entier (SHA-256).
 * Seul un contenu intégralement identique donne un doublon.
 */
function findDuplicates({ roots, minSize = 1, hidden = false, home = os.homedir(), mounts = [] }, emit = () => {}) {
  // Les fichiers d'un paquet dépendent les uns des autres : en retirer un l'abîmerait.
  for (const r of roots) { const k = packageOf(r); if (k) throw new Error(`« ${k} » forme un tout : y supprimer des doublons l’abîmerait. Retire-le de la sélection.`); }
  const p = { phase: 'walk', files: 0, bytes: 0, candidates: 0, checked: 0, readBytes: 0, toRead: 0, groups: 0, reclaimable: 0, current: '' };
  const tick = throttle(() => emit({ ...p }));
  const skipped = { denied: 0, cloud: 0, changed: 0 };
  const rootSet = new Set(roots.map((r) => norm(path.resolve(r))));
  const never = new Set([...protectedDirs(home), ...mounts.filter((m) => m !== '/')].map(norm));
  const seen = new Set();
  const bySize = new Map();

  const addFile = (full, name) => {
    let st;
    try { st = fs.lstatSync(full); } catch { skipped.denied++; return; }
    if (!st.isFile()) return;
    p.files++; p.bytes += st.size; p.current = full; tick();
    if (st.size < Math.max(1, minSize)) return;
    if (isDataless(st)) { skipped.cloud++; return; }
    // Même inode = lien physique ou dossier choisi deux fois : supprimer ne libérerait rien.
    let id;
    try { id = fileId(full, st); } catch { skipped.denied++; return; }
    if (seen.has(id)) return;
    seen.add(id);
    const f = { path: full, name, size: st.size, mtime: st.mtimeMs, birth: st.birthtimeMs || st.mtimeMs };
    const l = bySize.get(st.size);
    if (l) l.push(f); else bySize.set(st.size, [f]);
  };

  const stack = [...new Map(roots.map((r) => [norm(path.resolve(r)), path.resolve(r)])).values()];
  while (stack.length) {
    const dir = stack.pop();
    for (const e of readDir(dir, () => { skipped.denied++; })) {
      if (!hidden && e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (rootSet.has(norm(full))) continue; // sera parcouru en tant que racine
        if (never.has(norm(full)) || isPackage(e.name) || SKIP_NAMES.has(e.name.toLowerCase())) continue;
        stack.push(full);
      } else if (e.isFile() && !SKIP_EXT.has(extOf(e.name))) addFile(full, e.name);
    }
  }

  const split = (list, key) => {
    const m = new Map();
    for (const f of list) {
      let k;
      try { k = key(f); } catch { skipped.denied++; continue; }
      const l = m.get(k);
      if (l) l.push(f); else m.set(k, [f]);
    }
    return [...m.values()].filter((l) => l.length > 1);
  };

  const sameSize = [...bySize.values()].filter((l) => l.length > 1);
  bySize.clear();
  p.phase = 'compare';
  p.candidates = sameSize.reduce((n, l) => n + l.length, 0);
  emit({ ...p });

  const suspects = [];
  for (const l of sameSize) {
    if (l[0].size <= EDGE * 2) { suspects.push(l); continue; }
    suspects.push(...split(l, (f) => { p.checked++; p.current = f.path; tick(); return hashEdges(f.path, f.size); }));
  }

  p.phase = 'verify';
  p.toRead = suspects.reduce((n, l) => n + l[0].size * l.length, 0);
  emit({ ...p });
  const buf = Buffer.allocUnsafe(CHUNK);
  const groups = [];
  for (const l of suspects) {
    for (const g of split(l, (f) => {
      p.current = f.path;
      const h = hashFull(f.path, buf, (n) => { p.readBytes += n; tick(); });
      const st = fs.lstatSync(f.path);
      if (st.size !== f.size || st.mtimeMs !== f.mtime) { skipped.changed++; return 'changed:' + f.path; }
      return h;
    })) {
      groups.push({ id: 'g' + groups.length, name: g[0].name, size: g[0].size, kind: kindOf(g[0].name), files: g });
      p.groups++; p.reclaimable += g[0].size * (g.length - 1);
    }
  }
  groups.sort((a, b) => b.size * (b.files.length - 1) - a.size * (a.files.length - 1));
  emit({ ...p, phase: 'done' });
  return { groups, scanned: { files: p.files, bytes: p.bytes }, reclaimable: p.reclaimable, skipped };
}

const intact = (f) => {
  try { const st = fs.lstatSync(f.path); return st.isFile() && st.size === f.size && st.mtimeMs === f.mtime; } catch { return false; }
};

/** Met à la corbeille les copies choisies, sans jamais laisser un groupe sans exemplaire intact. */
async function trashDuplicates(groups, request, trash, onProgress = () => {}) {
  const res = { trashed: [], failed: [], bytes: 0 };
  let done = 0;
  const total = request.reduce((n, r) => n + r.paths.length, 0);
  for (const { id, paths } of request) {
    const g = groups.get(id);
    if (!g) { for (const p of paths) res.failed.push({ path: p, reason: 'Groupe inconnu, relance l’analyse' }); continue; }
    const wanted = new Set(paths);
    for (const f of g.files.filter((x) => wanted.has(x.path))) {
      const keeper = g.files.some((x) => !wanted.has(x.path) && intact(x));
      if (!keeper) res.failed.push({ path: f.path, reason: 'Aucune autre copie intacte : fichier conservé' });
      else if (!intact(f)) res.failed.push({ path: f.path, reason: 'Modifié ou déplacé depuis l’analyse' });
      else {
        try { await trash(f.path); res.trashed.push(f.path); res.bytes += f.size; } catch (e) { res.failed.push({ path: f.path, reason: reason(e) }); }
      }
      onProgress(++done, total);
    }
    const gone = new Set(res.trashed);
    g.files = g.files.filter((x) => !gone.has(x.path));
  }
  return res;
}

module.exports = { findDuplicates, trashDuplicates };
