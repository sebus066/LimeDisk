'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { findDuplicates, trashDuplicates } = require('../src/lib/duplicates');
const { SpaceTree } = require('../src/lib/space');
const { scanCleanup } = require('../src/lib/cleanup');
const { parseMount } = require('../src/lib/volumes');
const { isDataless, isInside } = require('../src/lib/files');
const { Transfer } = require('../src/lib/transfer');

const WIN = process.platform === 'win32';
const box = (t) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'limedisk-'))); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const put = (d, rel, data) => { const p = path.join(d, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, data); return p; };
const read = (p) => fs.readFileSync(p, 'utf8');
const bin = (d) => async (p) => { fs.mkdirSync(path.join(d, 'BIN'), { recursive: true }); fs.renameSync(p, path.join(d, 'BIN', crypto.randomUUID())); };
const LATER = Date.now() + 200 * 864e5; // la date d'arrivée d'un fichier ne se falsifie pas : on avance l'horloge
const names = (d) => fs.readdirSync(d).filter((n) => !n.startsWith('._')).sort(); // sans les attributs que macOS ajoute sur ExFAT
const leftovers = (d) => fs.readdirSync(d, { recursive: true }).filter((f) => f.includes('.partial'));

test('doublons : contenu identique seulement, même si taille et extrémités coïncident', (t) => {
  const d = box(t);
  const a = crypto.randomBytes(400000);
  const b = Buffer.from(a); b[200000] ^= 1;
  put(d, 'a.jpg', a); put(d, 'x/copie.jpg', a); put(d, 'milieu.jpg', b); put(d, 'vide1', ''); put(d, 'vide2', '');
  put(d, 's1.txt', 'abc'); put(d, 's2.txt', 'abc'); put(d, 's3.txt', 'abd');
  const r = findDuplicates({ roots: [d], home: '/nope' });
  assert.equal(r.groups.length, 2);
  assert.deepEqual(r.groups[0].files.map((f) => f.name).sort(), ['a.jpg', 'copie.jpg']);
  assert.equal(r.reclaimable, 400003);
});

test('doublons : liens physiques, racines imbriquées, paquets et fichiers cachés ignorés', (t) => {
  const d = box(t);
  const p = put(d, 'sub/a', 'données'); fs.linkSync(p, path.join(d, 'lien')); if (!WIN) fs.symlinkSync(p, path.join(d, 'sym'));
  put(d, 'X.app/a', 'données'); put(d, '.cache/a', 'données'); put(d, 'node_modules/a', 'données');
  assert.equal(findDuplicates({ roots: [d, path.join(d, 'sub')], home: '/nope' }).groups.length, 0);
});

test('corbeille : jamais la dernière copie, jamais un fichier modifié', async (t) => {
  const d = box(t);
  const trashBox = box(t);
  const [a, b, c] = ['a', 'b', 'c'].map((n) => put(d, n, 'pareil'));
  const mk = () => new Map(findDuplicates({ roots: [d], home: '/nope' }).groups.map((g) => [g.id, g]));
  let r = await trashDuplicates(mk(), [{ id: 'g0', paths: [a, b, c] }], bin(trashBox));
  assert.equal(r.trashed.length, 0); assert.equal(r.failed.length, 3);
  let g = mk(); fs.writeFileSync(a, 'changé!');
  r = await trashDuplicates(g, [{ id: 'g0', paths: [a, b] }], bin(trashBox));
  assert.deepEqual(r.trashed, [b]); assert.equal(read(a), 'changé!');
  put(d, 'b', 'pareil'); g = mk(); fs.rmSync(c); // l'exemplaire à garder a disparu
  r = await trashDuplicates(g, [{ id: 'g0', paths: [b] }], bin(trashBox));
  assert.equal(r.trashed.length, 0); assert.ok(fs.existsSync(b));
});

test('espace : totaux cohérents et retrait', (t) => {
  const d = box(t);
  const v = put(d, 'films/v.mp4', crypto.randomBytes(3e6)); put(d, 'films/s.txt', 'x'); put(d, 'P.app/Contents/x', crypto.randomBytes(2e6));
  const tree = new SpaceTree(d, { topMin: 1e6 });
  const all = tree.view(d);
  assert.equal(all.children.reduce((n, c) => n + c.size, 0), all.size);
  assert.equal(all.kinds.reduce((n, k) => n + k.size, 0), all.size);
  assert.deepEqual(tree.top.map((f) => f.name), ['v.mp4', 'P.app']);
  tree.remove(v);
  assert.equal(tree.view(d).size, all.size - fs.statSync(v).blocks * 512);
  assert.equal(tree.top.length, 1);
  assert.equal(tree.view(path.join(d, 'films')).crumbs.length, 2);
});

test('nettoyage : seulement les emplacements prévus', (t) => {
  const d = box(t);
  const mac = (x) => scanCleanup(x, () => {}, LATER, 'darwin');
  put(d, 'Library/Caches/com.spotify.client/x', 'xx'); put(d, 'Library/Caches/com.apple.Safari/x', 'xx'); put(d, 'Library/Caches/pip/x', 'xx');
  fs.utimesSync(put(d, 'Downloads/App.dmg', 'xx'), LATER / 1000, LATER / 1000); fs.utimesSync(put(d, 'Downloads/recent.txt', 'xx'), LATER / 1000, LATER / 1000);
  const old = put(d, 'Downloads/vieux.txt', 'xx'); fs.utimesSync(old, 1e9, 1e9);
  const c = Object.fromEntries(mac(d).map((x) => [x.id, x.items.map((i) => i.name)]));
  assert.deepEqual(c.caches, ['com.spotify.client']); assert.deepEqual(c.dev, ['pip']);
  if (!WIN) assert.deepEqual(c.installers, ['App.dmg']);
  assert.deepEqual(c.downloads, ['vieux.txt']);
});

test('volumes : lecture de la sortie de mount', () => {
  const m = parseMount('/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)\n/dev/disk5s1 on /Volumes/Mon Disque (2) (exfat, local, nodev)\n//u@nas/s on /Volumes/s (smbfs, nodev)\n');
  assert.deepEqual(m.map((x) => [x.mount, x.fs]), [['/', 'apfs'], ['/Volumes/Mon Disque (2)', 'exfat'], ['/Volumes/s', 'smbfs']]);
});

test('règles : fichiers iCloud et chemins', () => {
  assert.ok(isDataless({ size: 10, blocks: 0 }, 'darwin')); assert.ok(!isDataless({ size: 10, blocks: 8 }, 'darwin'));
  assert.ok(isInside('/a/..b', '/a')); assert.ok(!isInside('/ab', '/a'));
});

// Un second volume est nécessaire pour emprunter le vrai chemin « d'un disque à l'autre ».
const VOLUME = process.env.LIMEDISK_TEST_VOLUME || (fs.existsSync('/dev/shm') ? '/dev/shm' : null);
const second = { skip: VOLUME ? false : 'définir LIMEDISK_TEST_VOLUME=/Volumes/…' };
const other = (t) => { const d = fs.mkdtempSync(path.join(VOLUME, 'limedisk-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('transfert : copie fidèle (gros fichier, lien, dates, dossier vide)', second, async (t) => {
  const s = box(t); const d = other(t);
  const big = crypto.randomBytes(12e6);
  const p = put(s, 'P/big.mov', big); put(s, 'P/été/ç.txt', 'accents'); fs.mkdirSync(path.join(s, 'P/vide')); if (!WIN) fs.symlinkSync('big.mov', path.join(s, 'P/lien'));
  fs.utimesSync(p, 1e9, 1e9); fs.chmodSync(p, 0o640);
  const r = await new Transfer({ sources: [path.join(s, 'P')], dest: d }, {}).run();
  assert.deepEqual(r.errors, []);
  assert.ok(fs.readFileSync(path.join(d, 'P/big.mov')).equals(big));
  const st = fs.statSync(path.join(d, 'P/big.mov')); assert.equal(st.mtimeMs, 1e12); if (!WIN) assert.equal(st.mode & 0o777, 0o640);
  if (!WIN) assert.equal(fs.readlinkSync(path.join(d, 'P/lien')), 'big.mov');
  assert.ok(fs.existsSync(path.join(d, 'P/vide')));
  assert.ok(fs.existsSync(p)); assert.deepEqual(leftovers(d), []);
});

test('transfert : conflits', second, async (t) => {
  for (const [conflict, a, b] of [['rename', 'ancien', 'nouveau'], ['skip', 'ancien', null], ['replace', 'nouveau', null]]) {
    const s = box(t); const d = other(t); const trashed = [];
    const src = put(s, 'f.txt', 'nouveau'); put(d, 'f.txt', 'ancien');
    const r = await new Transfer({ sources: [src], dest: d, move: true, conflict }, { trash: async (p) => { trashed.push([p, read(p)]); fs.rmSync(p); } }).run();
    assert.deepEqual(r.errors, []);
    assert.equal(read(path.join(d, 'f.txt')), a);
    if (b) assert.equal(read(path.join(d, 'f 2.txt')), b);
    assert.equal(fs.existsSync(src), conflict === 'skip', conflict);
    if (conflict === 'replace') assert.equal(trashed[0][1], 'ancien');
  }
});

test('transfert : copie corrompue détectée, original gardé', second, async (t) => {
  const s = box(t); const d = other(t);
  const src = put(s, 'f.bin', crypto.randomBytes(5000));
  const x = new Transfer({ sources: [src], dest: d, move: true }, { trash: async () => assert.fail('ne doit rien jeter') });
  const copy = x.copy.bind(x);
  x.copy = async (e, tmp) => { const r = await copy(e, tmp); fs.writeFileSync(tmp, crypto.randomBytes(5000)); return r; };
  const r = await x.run();
  assert.match(r.errors[0].reason, /ne correspond pas/); assert.ok(fs.existsSync(src)); assert.deepEqual(fs.readdirSync(d), []);
});

test('transfert : fichier ajouté en cours de route, original gardé', second, async (t) => {
  const s = box(t); const d = other(t);
  put(s, 'D/a', 'a');
  const x = new Transfer({ sources: [path.join(s, 'D')], dest: d, move: true }, { trash: async () => assert.fail('ne doit rien jeter') });
  const copy = x.copy.bind(x);
  x.copy = async (e, tmp) => { put(s, 'D/nouveau', 'n'); return copy(e, tmp); };
  const r = await x.run();
  assert.match(r.errors[0].reason, /original conservé/);
});

test('transfert : refus d’une destination contenue dans la source', async (t) => {
  const s = box(t); put(s, 'A/in/x', 'x');
  const r = await new Transfer({ sources: [path.join(s, 'A')], dest: path.join(s, 'A/in') }, {}).run();
  assert.equal(r.errors.length, 1); assert.deepEqual(fs.readdirSync(path.join(s, 'A/in')), ['x']);
  const r2 = await new Transfer({ sources: [path.join(s, 'A')], dest: s }, {}).run();
  assert.match(r2.errors[0].reason, /déjà/);
});

test('transfert : pause, reprise, annulation sans résidu', second, async (t) => {
  const s = box(t); const d = other(t);
  for (let i = 0; i < 6; i++) put(s, `D/${i}.bin`, crypto.randomBytes(20e6));
  const x = new Transfer({ sources: [path.join(s, 'D')], dest: d, move: true }, { trash: async () => assert.fail('ne doit rien jeter') });
  const run = x.run();
  await new Promise((r) => setTimeout(r, 60)); x.pause();
  await new Promise((r) => setTimeout(r, 200)); const at = x.p.doneFiles;
  await new Promise((r) => setTimeout(r, 200)); assert.equal(x.p.doneFiles, at);
  x.resume(); await new Promise((r) => setTimeout(r, 40)); x.cancel();
  const r = await run;
  assert.ok(r.cancelled); assert.deepEqual(leftovers(d), []); assert.equal(fs.readdirSync(path.join(s, 'D')).length, 6);
});

// Windows : ce qui se vérifie depuis n'importe quel système.
test('Windows : lecture des lecteurs', () => {
  const { parseDrives } = require('../src/lib/volumes');
  const v = parseDrives('[{"DeviceID":"C:","VolumeName":"","FileSystem":"NTFS","DriveType":3,"Size":100,"FreeSpace":40},{"DeviceID":"E:","VolumeName":"Clé","FileSystem":"exFAT","DriveType":2,"Size":50,"FreeSpace":10},{"DeviceID":"D:","DriveType":5,"Size":null,"FreeSpace":null}]', 'C:');
  assert.deepEqual(v.map((x) => [x.path, x.name, x.used, x.boot]), [['C:\\', 'Disque local (C:)', 60, true], ['E:\\', 'Clé (E:)', 40, false]]);
});

test('Windows : emplacements à nettoyer', (t) => {
  const d = box(t);
  put(d, 'AppData/Local/Google/Chrome/User Data/Default/Cache/x', 'xx'); put(d, 'AppData/Local/Google/Chrome/User Data/Default/History', 'xx');
  fs.utimesSync(put(d, 'AppData/Local/Temp/neuf', 'xx'), LATER / 1000, LATER / 1000); fs.utimesSync(put(d, 'AppData/Local/Temp/vieux', 'xx'), 1e9, 1e9); put(d, 'Downloads/setup.exe', 'xx');
  const c = Object.fromEntries(scanCleanup(d, () => {}, LATER, 'win32').map((x) => [x.id, x.items.map((i) => i.name)]));
  assert.deepEqual(c.caches, ['Chrome, Default']); assert.deepEqual(c.logs, ['vieux']);
  if (process.platform === 'win32') assert.deepEqual(c.installers, ['setup.exe']);
});

test('Windows : copie par blocs, fidèle et annulable', second, async (t) => {
  const s = box(t); const d = other(t);
  const big = crypto.randomBytes(21e6); const src = put(s, 'gros.bin', big);
  const x = new Transfer({ sources: [src], dest: d }, {}); x.byBlocks = true;
  assert.deepEqual((await x.run()).errors, []);
  assert.ok(fs.readFileSync(path.join(d, 'gros.bin')).equals(big));
  fs.rmSync(path.join(d, 'gros.bin'));
  const y = new Transfer({ sources: [src], dest: d }, {}); y.byBlocks = true; y.tick = () => y.cancel(); // annulée dès le premier bloc
  assert.ok((await y.run()).cancelled); assert.deepEqual(fs.readdirSync(d), []);
});

test('place occupée : petits fichiers NTFS et fichiers en ligne', () => {
  const { diskSize } = require('../src/lib/files');
  assert.equal(diskSize({ blocks: 0, size: 300 }, 'win32'), 300);
  assert.equal(diskSize({ blocks: 0, size: 5e6 }, 'win32'), 0);
  assert.equal(diskSize({ blocks: 8, size: 300 }, 'darwin'), 4096);
});

// ---- Défauts trouvés à la relecture de la 1.2.0 ----
const jeter = (s) => { const l = []; return { l, trash: async (p) => { l.push(p); fs.mkdirSync(path.join(s, 'BIN'), { recursive: true }); fs.cpSync(p, path.join(s, 'BIN', crypto.randomUUID()), { recursive: true, verbatimSymlinks: true }); fs.rmSync(p, { recursive: true }); } }; };
const DB = 'P.photoslibrary/Photos.sqlite';
const libs = (t) => { const s = box(t); const d = other(t); put(s, DB, 'NEUF'); put(s, 'P.photoslibrary/o/neuf.jpg', 'n'); put(d, DB, 'VIEUX'); put(d, 'P.photoslibrary/o/vieux.jpg', 'v'); return [s, d, path.join(s, 'P.photoslibrary')]; };

test('paquet du même nom : gardé à part, ignoré ou remplacé, jamais mélangé', second, async (t) => {
  for (const conflict of ['rename', 'skip', 'replace']) {
    const [s, d, src] = libs(t); const b = jeter(s);
    const r = await new Transfer({ sources: [src], dest: d, move: true, conflict }, b).run();
    assert.deepEqual(r.errors, []); assert.deepEqual(leftovers(d), []);
    assert.equal(read(path.join(d, DB)), conflict === 'replace' ? 'NEUF' : 'VIEUX');
    assert.equal(fs.existsSync(path.join(d, 'P.photoslibrary/o/neuf.jpg')), conflict === 'replace');
    assert.equal(fs.existsSync(path.join(d, 'P.photoslibrary/o/vieux.jpg')), conflict !== 'replace');
    if (conflict === 'rename') assert.deepEqual(names(path.join(d, 'P 2.photoslibrary')), ['Photos.sqlite', 'o']);
    assert.equal(fs.existsSync(src), conflict === 'skip');
  }
});

test('paquet : remplacement incomplet ou annulé, l’ancien reste', second, async (t) => {
  for (const mode of ['échec', 'annulation']) {
    const [, d, src] = libs(t);
    const x = new Transfer({ sources: [src], dest: d, move: true, conflict: 'replace' }, { trash: async () => assert.fail('ne doit rien jeter') });
    const copy = x.copy.bind(x);
    x.copy = async (e, tmp) => { if (e.rel.endsWith('neuf.jpg')) { if (mode === 'annulation') x.cancel(); else throw Object.assign(new Error(), { code: 'EIO' }); } return copy(e, tmp); };
    const r = await x.run();
    assert.equal(r.cancelled, mode === 'annulation'); if (mode === 'échec') assert.ok(r.errors.length);
    assert.equal(r.copied, 0); assert.equal(read(path.join(d, DB)), 'VIEUX'); assert.deepEqual(leftovers(d), []); assert.ok(fs.existsSync(src));
  }
});

test('paquet : une copie interrompue est complétée', second, async (t) => {
  const s = box(t); const d = other(t); put(s, DB, 'NEUF'); put(s, 'P.photoslibrary/o/a.jpg', 'a'); put(d, DB, 'NEUF');
  const r = await new Transfer({ sources: [path.join(s, 'P.photoslibrary')], dest: d, move: true }, jeter(s)).run();
  assert.deepEqual([r.errors, r.skipped, r.copied, r.movedItems], [[], 1, 1, 1]); assert.deepEqual(names(d), ['P.photoslibrary']);
});

test('remplacer : deux sources du même nom arrivent toutes les deux', second, async (t) => {
  for (const same of [false, true]) {
    const s = box(t); const d = other(t); const a = put(s, 'a/photo.jpg', 'AAA'); const b = put(s, 'b/photo.jpg', 'BBBB'); put(d, 'photo.jpg', same ? 'AAA' : 'ancien');
    const r = await new Transfer({ sources: [a, b], dest: d, move: true, conflict: 'replace' }, jeter(s)).run();
    assert.deepEqual(r.errors, []); assert.equal(read(path.join(d, 'photo.jpg')), 'AAA'); assert.equal(read(path.join(d, 'photo 2.jpg')), 'BBBB');
  }
});

test('un lien vers l’original n’est pas une copie', { skip: WIN || second.skip }, async (t) => {
  const s = box(t); const d = other(t); put(s, 'Docs/sous/x.txt', 'unique');
  const never = { trash: async () => assert.fail('ne doit rien jeter') };
  fs.symlinkSync(path.join(s, 'Docs'), path.join(d, 'Docs'));
  let r = await new Transfer({ sources: [path.join(s, 'Docs')], dest: d, move: true }, never).run();
  assert.match(r.errors[0].reason, /original/); assert.equal(read(path.join(s, 'Docs/sous/x.txt')), 'unique');
  fs.rmSync(path.join(d, 'Docs')); fs.mkdirSync(path.join(d, 'Docs')); fs.symlinkSync(path.join(s, 'Docs/sous'), path.join(d, 'Docs/sous'));
  r = await new Transfer({ sources: [path.join(s, 'Docs')], dest: d, move: true }, never).run();
  assert.match(r.errors[0].reason, /original/); assert.ok(fs.existsSync(path.join(s, 'Docs/sous/x.txt')));
});

test('reprise : seule la place manquante est exigée', second, async (t) => {
  const s = box(t); const d = other(t); for (const n of ['a', 'b', 'c']) put(s, 'D/' + n, crypto.randomBytes(1000));
  fs.mkdirSync(path.join(d, 'D')); fs.copyFileSync(path.join(s, 'D/a'), path.join(d, 'D/a')); fs.copyFileSync(path.join(s, 'D/b'), path.join(d, 'D/b'));
  const real = fs.promises.statfs; t.after(() => { fs.promises.statfs = real; });
  fs.promises.statfs = async () => ({ bavail: 1500, bsize: 1 });
  const r = await new Transfer({ sources: [path.join(s, 'D')], dest: d }, {}).run();
  assert.deepEqual([r.errors, r.skipped, r.copied], [[], 2, 1]);
  fs.promises.statfs = async () => ({ bavail: 500, bsize: 1 });
  fs.rmSync(path.join(d, 'D/c'));
  assert.match((await new Transfer({ sources: [path.join(s, 'D')], dest: d }, {}).run()).errors[0].reason, /insuffisant/);
});

test('fichiers verrouillés dans le Finder : copiés sans résidu', { skip: process.platform !== 'darwin' || second.skip }, async (t) => {
  const { execFileSync } = require('child_process');
  const s = box(t); const d = other(t); const l = [put(s, 'petit', crypto.randomBytes(1000)), put(s, 'gros', crypto.randomBytes(9e6))];
  execFileSync('chflags', ['uchg', ...l]);
  try { assert.deepEqual((await new Transfer({ sources: l, dest: d }, {}).run()).errors, []); } finally { execFileSync('chflags', ['nouchg', ...l]); }
  assert.deepEqual(names(d), ['gros', 'petit']);
});

test('déplacement : écriture non confirmée, original gardé', second, async (t) => {
  const s = box(t); const d = other(t); const src = put(s, 'f', 'x');
  const x = new Transfer({ sources: [src], dest: d, move: true }, { trash: async () => assert.fail('ne doit rien jeter') });
  x.flush = async () => { throw Object.assign(new Error(), { code: 'EIO' }); };
  assert.match((await x.run()).errors[0].reason, /original conservé/); assert.ok(fs.existsSync(src));
});

test('nettoyage : un vieux dossier au contenu récent, ou un vieux fichier arrivé hier, n’est pas proposé', (t) => {
  const d = box(t); const cat = (now, os, id) => scanCleanup(d, () => {}, now, os).find((c) => c.id === id).items.map((i) => i.name);
  const deep = put(d, 'Downloads/Projet/src/x', 'x'); fs.utimesSync(path.join(d, 'Downloads/Projet'), 1e9, 1e9); fs.utimesSync(put(d, 'Downloads/recu.pdf', 'x'), 1e9, 1e9);
  const temp = put(d, 'AppData/Local/Temp/app/session', 'x');
  assert.deepEqual(cat(Date.now(), 'darwin', 'downloads'), []);
  for (const f of [deep, temp]) fs.utimesSync(f, LATER / 1000, LATER / 1000);
  assert.deepEqual(cat(LATER, 'darwin', 'downloads'), ['recu.pdf']); assert.deepEqual(cat(LATER, 'win32', 'logs'), []);
});

test('doublons : l’intérieur d’un paquet n’est jamais analysé', (t) => {
  const d = box(t); for (const p of ['P.photoslibrary/a/1', 'P.photoslibrary/b/1', 'R.scriv/a/1', 'R.scriv/b/1']) put(d, p, 'pareil');
  assert.equal(findDuplicates({ roots: [d], home: '/nope' }).groups.length, 0);
  for (const r of ['P.photoslibrary', 'P.photoslibrary/a']) assert.throws(() => findDuplicates({ roots: [path.join(d, r)], home: '/nope' }), /forme un tout/);
});

test('doublons : « garder un dossier précis » garde toutes ses copies', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/ui/views/duplicates.js'), 'utf8');
  const fn = src.slice(src.indexOf('function choose('), src.indexOf('function auto('));
  const S = { picked: new Set() };
  const choose = new Function('S', 'under', 'depth', fn + ';return choose')(S, (p, dir) => p.startsWith(dir + '/'), (p) => p.split('/').length);
  const g = { files: ['/G/1/a', '/G/2/a', '/X/a'].map((p, i) => ({ path: p, mtime: i })) };
  choose(g, 'dir', '/G'); assert.deepEqual([...S.picked], ['/X/a']);
  choose(g, 'new'); assert.deepEqual([...S.picked], ['/G/1/a', '/G/2/a']);
});
