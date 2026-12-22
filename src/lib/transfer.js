'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');
const { WIN, fileId, isInside, isPackage, throttle, reason } = require('./files');

const BIG = 8 * 1024 * 1024;
const fail = (msg) => Object.assign(new Error(msg), { plain: true });
const CANCELLED = Symbol('cancelled');
const FATAL = ['ENOSPC', 'EROFS', 'ENXIO'];
const partial = (dir) => path.join(dir, `.limedisk-${crypto.randomBytes(6).toString('hex')}.partial`);
// Les disques n'ont pas tous la même règle pour les majuscules et les accents : on prend la plus prudente.
const key = (p) => p.normalize('NFC').toLowerCase();
const lstat = (p) => fsp.lstat(p).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });

async function walk(src, rel, out, errors) {
  let st;
  try { st = await fsp.lstat(src); } catch (e) { errors.push({ path: src, reason: reason(e) }); return; }
  if (st.isDirectory()) {
    out.push({ type: 'dir', src, rel, st });
    let names;
    try { names = await fsp.readdir(src); } catch (e) { errors.push({ path: src, reason: reason(e) }); return; }
    for (const n of names) await walk(path.join(src, n), path.join(rel, n), out, errors);
  } else if (st.isSymbolicLink()) out.push({ type: 'link', src, rel, st });
  else if (st.isFile()) out.push({ type: 'file', src, rel, st });
  else errors.push({ path: src, reason: 'Type de fichier non pris en charge' });
}

async function measure(sources) {
  const items = [];
  for (const s of sources) {
    const out = [];
    const errors = [];
    await walk(s, path.basename(s), out, errors);
    const files = out.filter((e) => e.type === 'file');
    items.push({ path: s, name: path.basename(s), dir: out[0]?.type === 'dir', files: files.length, bytes: files.reduce((n, f) => n + f.st.size, 0) });
  }
  return items;
}

/**
 * Copie ou déplacement vérifié. Chaque fichier est écrit sous un nom provisoire, comparé
 * à l'original (SHA-256), puis renommé. En déplacement, l'original ne part à la corbeille
 * que si tout l'élément a été copié, vérifié et réellement écrit sur le disque.
 * Un paquet (photothèque, app…) est un tout : il n'est jamais mélangé à un autre du même nom.
 */
class Transfer {
  constructor({ sources, dest, move = false, verify = true, conflict = 'rename' }, { emit = () => {}, trash }) {
    Object.assign(this, { sources: [...new Set(sources.map((s) => path.resolve(s)))], dest: path.resolve(dest), move, verify: verify || move, conflict, trash });
    this.p = { phase: 'prepare', files: 0, doneFiles: 0, bytes: 0, copied: 0, work: 0, doneWork: 0, current: '', speed: 0, eta: null, paused: false };
    this.emit = emit;
    this.byBlocks = WIN; // pas de `cp` sous Windows
    this.tick = throttle(() => this.send(), 120);
    this.res = { copied: 0, skipped: 0, movedItems: 0, bytes: 0, errors: [], cancelled: false, dest: this.dest };
    this.mine = new Set(); // ce que ce transfert a déposé : jamais remplacé par la suite du même transfert
    this.active = 0; // temps effectif hors pause
  }

  send() {
    const now = Date.now();
    if (this.last && !this.p.paused) this.active += now - this.last;
    this.last = now;
    const s = this.active / 1000;
    if (s > 0.8) { this.p.speed = this.p.copied / s; this.p.eta = this.p.doneWork ? (this.p.work - this.p.doneWork) / (this.p.doneWork / s) : null; }
    this.emit({ ...this.p });
  }

  pause() { if (this.p.paused) return; this.send(); this.p.paused = true; this.gate = new Promise((ok) => { this.open = ok; }); this.child?.kill('SIGSTOP'); this.send(); }
  resume() { if (!this.p.paused) return; this.send(); this.p.paused = false; this.child?.kill('SIGCONT'); this.open(); this.send(); }
  cancel() { this.stop = true; this.resume(); this.child?.kill('SIGKILL'); }
  async check() { if (this.p.paused) await this.gate; if (this.stop) throw CANCELLED; }

  async run() {
    try { await this.main(); } catch (e) {
      if (e === CANCELLED) this.res.cancelled = true;
      else this.res.errors.push({ path: this.dest, reason: e.plain ? e.message : reason(e) });
    }
    this.p.phase = 'done'; this.p.current = ''; this.send();
    return this.res;
  }

  async main() {
    this.send();
    const dst = await fsp.stat(this.dest);
    if (!dst.isDirectory()) throw fail('La destination n’est pas un dossier');
    const realDest = await fsp.realpath(this.dest);
    // Une source contenue dans une autre serait copiée deux fois.
    const sources = this.sources.filter((s) => !this.sources.some((o) => o !== s && isInside(s, o)));
    const jobs = [];
    this.reals = [];
    for (const s of sources) {
      await this.check();
      const st = await lstat(s);
      if (!st) { this.err(s, 'Fichier introuvable'); continue; }
      const real = path.join(await fsp.realpath(path.dirname(s)), path.basename(s));
      if (path.dirname(real) === realDest) { this.err(s, 'Se trouve déjà dans le dossier de destination'); continue; }
      if (st.isDirectory() && isInside(realDest, real)) { this.err(s, 'La destination se trouve à l’intérieur de cet élément'); continue; }
      this.reals.push(real);
      const target = path.join(this.dest, path.basename(s));
      if (this.move && st.dev === dst.dev && !(await lstat(target))) {
        try { await fsp.rename(s, target); this.mine.add(key(target)); this.res.movedItems++; this.res.copied++; continue; } catch (e) { if (e.code !== 'EXDEV') { this.err(s, reason(e)); continue; } }
      }
      const entries = [];
      const errors = [];
      await walk(s, path.basename(s), entries, errors);
      this.res.errors.push(...errors);
      jobs.push({ src: s, entries, ok: errors.length === 0, unread: errors.map((e) => e.path) });
    }
    const files = jobs.flatMap((j) => j.entries.filter((e) => e.type === 'file'));
    this.p.files = files.length;
    this.p.bytes = files.reduce((n, f) => n + f.st.size, 0);
    this.p.work = this.p.bytes * (this.verify ? 2 : 1);
    const fsInfo = await fsp.statfs(this.dest);
    const room = fsInfo.bavail * fsInfo.bsize;
    if (this.p.bytes > room && await this.needed(files) > room) throw Object.assign(new Error(), { code: 'ENOSPC' });
    this.p.phase = 'copy';
    this.send();

    for (const j of jobs) {
      await this.copyAll(j, j.entries, (rel) => path.join(this.dest, rel));
      if (this.fatal) return;
      if (this.move) await this.release(j);
    }
  }

  /** Place à prévoir : ce qui est déjà arrivé lors d'un transfert interrompu n'est pas recopié. */
  async needed(files) {
    let n = 0;
    for (const f of files) {
      await this.check();
      const ex = await fsp.lstat(path.join(this.dest, f.rel)).catch(() => null);
      if (!ex || (ex.size !== f.st.size && this.conflict !== 'skip')) n += f.st.size;
    }
    return n;
  }

  /** Copie une liste d'éléments. `place` donne l'emplacement final de chacun. `whole` : la liste est un paquet déjà traité comme un tout. */
  async copyAll(j, entries, place, whole = false) {
    const dirs = [];
    let ok = true;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      await this.check();
      const target = place(e.rel);
      if (e.type !== 'dir') { if (!(await this.one(j, e, target))) ok = false; if (this.fatal) return false; continue; }
      let end = i + 1;
      while (end < entries.length && isInside(entries[end].rel, e.rel)) end++;
      const inside = entries.slice(i, end);
      try {
        const ex = await lstat(target);
        if (!ex) { await fsp.mkdir(target); dirs.push([e.rel, e.st]); continue; }
        if (ex.isSymbolicLink()) {
          const real = await fsp.realpath(target);
          if (this.reals.some((r) => isInside(real, r) || isInside(r, real))) throw fail('La destination contient un lien qui mène à l’original');
        }
        if (!(await fsp.stat(target)).isDirectory()) throw fail('Un fichier porte déjà le nom de ce dossier');
        if (whole || !isPackage(e.rel)) continue;
        if (!(await this.pack(j, e, inside, target))) ok = false;
        if (this.fatal) return false;
      } catch (err) {
        if (err === CANCELLED || this.stop) throw CANCELLED;
        ok = j.ok = false;
        this.err(e.src, err.plain ? err.message : reason(err));
        this.pass(inside);
        if (FATAL.includes(err.code)) { this.fatal = true; return false; }
      }
      i = end - 1; // tout le contenu vient d'être traité, ou ne peut pas l'être
    }
    for (const [rel, st] of dirs.reverse()) { const d = place(rel); await fsp.chmod(d, st.mode & 0o7777).catch(() => {}); await fsp.utimes(d, st.atime, st.mtime).catch(() => {}); }
    return ok;
  }

  async one(j, e, target) {
    const { doneWork, copied } = this.p;
    let ok = false;
    try { ok = await this.put(e, target); } catch (err) {
      if (err === CANCELLED || this.stop) throw CANCELLED;
      this.err(e.src, err.plain ? err.message : reason(err));
      if (FATAL.includes(err.code)) this.fatal = true;
    }
    if (!ok) j.ok = false;
    this.p.copied = copied; this.p.doneWork = doneWork;
    this.pass([e]);
    return ok;
  }

  /** Avancement : ces éléments sont derrière nous. */
  pass(entries) {
    for (const e of entries) {
      if (e.type !== 'file') continue;
      this.p.doneFiles++; this.p.copied += e.st.size; this.p.doneWork += e.st.size * (this.verify ? 2 : 1);
    }
    this.tick();
  }

  /** Un paquet du même nom existe : le reprendre s'il est une copie incomplète, sinon traiter le conflit d'un bloc. */
  async pack(j, e, entries, target) {
    const at = (root) => (rel) => path.join(root, path.relative(e.rel, rel));
    if (await this.resumes(entries, target)) return this.copyAll(j, entries, at(target), true);
    if (this.conflict === 'skip') { this.res.skipped++; j.ok = false; this.pass(entries); return false; }
    if (this.conflict === 'rename' || this.isMine(target)) {
      const { dir, name, ext } = path.parse(target);
      let free;
      for (let i = 2; ; i++) { free = path.join(dir, `${name} ${i}${ext}`); if (!(await lstat(free)) || (!this.isMine(free) && await this.resumes(entries, free))) break; }
      this.mine.add(key(free));
      return this.copyAll(j, entries, at(free), true);
    }
    if (j.unread.some((p) => isInside(p, e.src))) throw fail('En partie illisible : l’ancien a été conservé');
    // L'ancien ne part à la corbeille qu'une fois le nouveau complet.
    const tmp = partial(path.dirname(target));
    const before = { copied: this.res.copied, bytes: this.res.bytes };
    try {
      if (!(await this.copyAll(j, entries, at(tmp), true))) {
        Object.assign(this.res, before);
        await this.drop(tmp);
        if (!this.fatal) this.err(e.src, 'Copie incomplète : l’ancien a été conservé');
        return false;
      }
      if (this.move) await this.flush(entries);
      await this.check();
      await this.trash(target);
      await this.settle(tmp, target);
    } catch (err) {
      Object.assign(this.res, before);
      await this.drop(tmp);
      // L'avancement de ces fichiers est déjà compté.
      if (err === CANCELLED || this.stop) throw CANCELLED;
      j.ok = false; this.err(e.src, err.plain ? err.message : reason(err));
      return false;
    }
    for (const x of entries) x.final = null;
    this.mine.add(key(target));
    return true;
  }

  /** Des dossiers copiés en lecture seule empêcheraient l'effacement du provisoire. */
  async drop(tmp) {
    const open = async (d) => { await fsp.chmod(d, 0o700).catch(() => {}); for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) if (e.isDirectory()) await open(path.join(d, e.name)); };
    await open(tmp);
    await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
  }

  /** Vrai si `target` ne contient que des éléments identiques à ceux de la source : une copie interrompue. */
  async resumes(entries, target) {
    if ((await lstat(target)).isSymbolicLink()) return false;
    const root = entries[0].rel;
    const there = [];
    const errors = [];
    await walk(target, root, there, errors);
    if (errors.length) return false;
    const byRel = new Map(entries.map((e) => [e.rel.normalize('NFC'), e]));
    const pairs = [];
    for (const t of there) {
      const name = path.basename(t.rel);
      if (name === '.DS_Store' || /^\.limedisk-[0-9a-f]{12}\.partial$/.test(name)) continue;
      const e = byRel.get(t.rel.normalize('NFC'));
      if (!e && name.startsWith('._')) continue; // sur ExFAT ou FAT, macOS y range les attributs du fichier voisin
      if (!e || e.type !== t.type || (e.type === 'file' && e.st.size !== t.st.size)) return false;
      if (e.type !== 'dir') pairs.push([e, t]);
    }
    for (const [e, t] of pairs) { this.p.current = e.src; this.tick(); await this.check(); if (!(await this.same(e, t.src, t.st))) return false; }
    for (const [e] of pairs) e.known = true;
    return true;
  }

  isMine(p) { for (let d = p; ; d = path.dirname(d)) { if (this.mine.has(key(d))) return true; if (d === this.dest || d === path.dirname(d)) return false; } }

  /** Attend que les copies soient réellement écrites, et pas seulement en mémoire. */
  async flush(entries) {
    const files = entries.filter((e) => e.type === 'file' && e.final).map((e) => e.final);
    const list = [...files, ...(WIN ? [] : new Set(files.map((f) => path.dirname(f))))];
    const next = async () => {
      for (let f; (f = list.pop());) {
        await this.check();
        let fd;
        try { fd = await fsp.open(f, WIN ? 'r+' : 'r'); await fd.sync(); } catch (e) {
          // Demande non prise en charge par ce disque, ou fichier en lecture seule sous Windows.
          if (!['ENOTSUP', 'EINVAL', 'ENOTTY', 'EISDIR', 'EACCES', 'EPERM'].includes(e.code)) throw e;
        } finally { await fd?.close(); }
      }
    };
    await Promise.all(Array.from({ length: 16 }, next));
  }

  err(p, r) { this.res.errors.push({ path: p, reason: r }); }

  /** Retire l'original, seulement si rien n'a changé ni manqué depuis le début. */
  async release(j) {
    if (!j.ok) return;
    const again = [];
    const errors = [];
    await walk(j.src, path.basename(j.src), again, errors);
    const sig = (l) => l.map((e) => e.rel + (e.type === 'file' ? `|${e.st.size}|${e.st.mtimeMs}` : '')).sort().join('\n');
    if (errors.length || sig(again) !== sig(j.entries)) return this.err(j.src, 'Modifié pendant le transfert : copie faite, original conservé');
    try { await this.flush(j.entries); } catch (e) { if (e === CANCELLED) throw e; return this.err(j.src, 'Écriture non confirmée par le disque : original conservé (' + reason(e) + ')'); }
    try { await this.trash(j.src); this.res.movedItems++; } catch (e) { this.err(j.src, 'Copié, mais l’original n’a pas pu être mis à la corbeille (' + reason(e) + ')'); }
  }

  /** Renvoie true si la destination contient désormais ce contenu. */
  async put(e, target) {
    this.p.current = e.src; this.tick();
    if (e.known) { e.final = target; this.mine.add(key(target)); this.res.skipped++; return true; }
    const old = await lstat(target);
    let final = target;
    const replace = this.conflict === 'replace' && !this.isMine(target);
    if (old) {
      if (old.isDirectory()) throw fail('Un dossier porte déjà ce nom');
      if (await this.same(e, target, old)) { e.final = target; this.mine.add(key(target)); this.res.skipped++; return true; }
      if (this.conflict === 'skip') { this.res.skipped++; return false; }
      if (!replace) final = await this.freeName(target);
    }
    const tmp = partial(path.dirname(target));
    try {
      if (e.type === 'link') await fsp.symlink(await fsp.readlink(e.src), tmp);
      else {
        const clean = await this.copy(e, tmp);
        if (this.verify || !clean) {
          this.p.phase = 'verify';
          const [a, b] = await Promise.all([this.hash(e.src, true), this.hash(tmp, false)]);
          this.p.phase = 'copy';
          if (a !== b) throw fail('La copie ne correspond pas à l’original');
        }
        const now = await fsp.lstat(e.src);
        if (now.size !== e.st.size || now.mtimeMs !== e.st.mtimeMs) throw fail('Modifié pendant la copie');
        await fsp.utimes(tmp, e.st.atime, e.st.mtime).catch(() => {});
      }
      await this.check();
      if (old && replace) await this.trash(target);
      if (await lstat(final)) throw Object.assign(new Error(), { code: 'EEXIST' });
      await this.settle(tmp, final);
    } catch (err) { await fsp.rm(tmp, { force: true }).catch(() => {}); throw err; }
    e.final = final; this.mine.add(key(final));
    this.res.copied++; this.res.bytes += e.type === 'file' ? e.st.size : 0;
    return true;
  }

  async same(e, target, old) {
    if (e.type === 'link') return old.isSymbolicLink() && (await fsp.readlink(e.src)) === (await fsp.readlink(target));
    if (!old.isFile() || old.size !== e.st.size) return false;
    if (old.size > 0 && old.nlink === 1 && fileId(e.src, e.st) === fileId(target, old)) throw fail('La destination mène à l’original lui-même');
    const [a, b] = await Promise.all([this.hash(e.src, false), this.hash(target, false)]);
    return a === b;
  }

  async freeName(target) {
    const { dir, name, ext } = path.parse(target);
    for (let i = 2; ; i++) { const t = path.join(dir, `${name} ${i}${ext}`); if (!(await lstat(t))) return t; }
  }

  /** `cp -p` et copyFile conservent sur macOS les tags, attributs étendus et ACL. */
  async copy(e, tmp) {
    if (e.st.size < BIG) {
      try { await fsp.copyFile(e.src, tmp, fs.constants.COPYFILE_EXCL); this.p.copied += e.st.size; this.p.doneWork += e.st.size; return true; } catch (err) {
        if (!['ENOTSUP', 'EPERM', 'EINVAL'].includes(err.code)) throw err;
        await fsp.rm(tmp, { force: true });
      }
    }
    if (this.byBlocks) return this.stream(e, tmp);
    const base = this.p.copied;
    const work = this.p.doneWork;
    const poll = setInterval(() => fs.stat(tmp, (er, st) => {
      if (er || !this.child) return;
      const n = Math.min(st.size, e.st.size);
      this.p.copied = base + n; this.p.doneWork = work + n; this.tick();
    }), 150);
    let stderr = '';
    const code = await new Promise((ok, no) => {
      this.child = spawn('/bin/cp', ['-p', e.src, tmp], { stdio: ['ignore', 'ignore', 'pipe'] });
      this.child.stderr.on('data', (d) => { stderr += d; });
      this.child.on('error', no);
      this.child.on('close', ok);
      if (this.stop) this.child.kill('SIGKILL'); else if (this.p.paused) this.child.kill('SIGSTOP');
    }).finally(() => { clearInterval(poll); this.child = null; });
    // `cp -p` reprend le verrou du Finder, qui empêcherait de renommer la copie.
    if (process.platform === 'darwin') await new Promise((ok) => execFile('/usr/bin/chflags', ['nouchg', tmp], () => ok()));
    if (this.stop) throw CANCELLED;
    const st = await lstat(tmp);
    if (!st || st.size !== e.st.size) {
      if (/No space left/i.test(stderr)) throw Object.assign(new Error(), { code: 'ENOSPC' });
      if (/too large/i.test(stderr)) throw Object.assign(new Error(), { code: 'EFBIG' });
      if (/not configured/i.test(stderr)) throw Object.assign(new Error(), { code: 'ENXIO' });
      throw fail(stderr.trim().split(': ').pop() || 'Copie interrompue');
    }
    this.p.copied = base + e.st.size; this.p.doneWork = work + e.st.size;
    return code === 0; // sinon le contenu semble complet mais on impose la vérification
  }

  /** Copie par blocs : avancement, pause et annulation. Garde la marque « vient d'Internet » de Windows. */
  async stream(e, tmp) {
    const [from, to] = [await fsp.open(e.src, 'r'), await fsp.open(tmp, 'wx')];
    try {
      const buf = Buffer.allocUnsafe(4 << 20);
      for (;;) {
        await this.check();
        const { bytesRead: n } = await from.read(buf, 0, buf.length, null);
        if (!n) break;
        for (let o = 0; o < n;) o += (await to.write(buf, o, n - o, null)).bytesWritten;
        this.p.copied += n; this.p.doneWork += n; this.tick();
      }
      await to.sync();
    } finally { await from.close(); await to.close(); }
    if (WIN) await fsp.readFile(e.src + ':Zone.Identifier').then((z) => fsp.writeFile(tmp + ':Zone.Identifier', z)).catch(() => {});
    return true;
  }

  /** Un antivirus peut tenir brièvement le fichier qui vient d'être écrit. */
  async settle(tmp, final) {
    for (let i = 0; ; i++) {
      try { return await fsp.rename(tmp, final); } catch (err) {
        if (!WIN || i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
        await new Promise((ok) => setTimeout(ok, 60 * (i + 1)));
      }
    }
  }

  async hash(file, count) {
    const h = crypto.createHash('sha256');
    for await (const c of fs.createReadStream(file, { highWaterMark: 1 << 20 })) {
      h.update(c);
      if (count && this.verify) { this.p.doneWork += c.length; this.tick(); }
      await this.check();
    }
    return h.digest('hex');
  }
}

module.exports = { Transfer, measure };
