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
  const mac = (x) => scanCleanup(x, () => {}, Date.now(), 'darwin');
  put(d, 'Library/Caches/com.spotify.client/x', 'xx'); put(d, 'Library/Caches/com.apple.Safari/x', 'xx'); put(d, 'Library/Caches/pip/x', 'xx');
  put(d, 'Downloads/App.dmg', 'xx'); put(d, 'Downloads/recent.txt', 'xx');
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
  put(d, 'AppData/Local/Temp/neuf', 'xx'); fs.utimesSync(put(d, 'AppData/Local/Temp/vieux', 'xx'), 1e9, 1e9); put(d, 'Downloads/setup.exe', 'xx');
  const c = Object.fromEntries(scanCleanup(d, () => {}, Date.now(), 'win32').map((x) => [x.id, x.items.map((i) => i.name)]));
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
