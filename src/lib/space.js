'use strict';
const fs = require('fs');
const path = require('path');
const { diskSize, fileId, kindOf, isPackage, throttle, readDir } = require('./files');

const ORDER = ['image', 'video', 'audio', 'document', 'archive', 'app', 'other'];
const FILE_NODE_MIN = 1e6;
const TOP = 400;

/** Arborescence des tailles réellement occupées (blocs), interrogeable niveau par niveau. */
class SpaceTree {
  constructor(root, { mounts = [], topMin = 50e6 } = {}, emit = () => {}) {
    this.root = path.resolve(root);
    this.skip = new Set([...mounts.filter((m) => m !== '/' && m !== this.root), '/System/Volumes', '/Volumes', '/dev', '/proc', '/sys'].filter((m) => m !== this.root));
    this.topMin = topMin;
    this.top = [];
    this.links = new Set();
    this.stats = { files: 0, bytes: 0, denied: 0, current: '' };
    this.tick = throttle(() => emit({ ...this.stats }));
    this.tree = this.dir(this.root, path.basename(this.root) || '/', isPackage(this.root));
    this.trimTop();
    this.links.clear();
  }

  trimTop() { this.top.sort((a, b) => b.size - a.size); this.top.length = Math.min(this.top.length, TOP); }

  dir(full, name, inPackage) {
    const node = { name, dir: true, size: 0, count: 0, kinds: new Float64Array(ORDER.length), children: [], small: 0, smallCount: 0 };
    for (const e of readDir(full, () => { this.stats.denied++; })) {
      const p = path.join(full, e.name);
      if (e.isDirectory()) {
        if (this.skip.has(p)) continue;
        const pack = isPackage(e.name);
        const c = this.dir(p, e.name, inPackage || pack);
        if (pack || inPackage) {
          c.children = []; c.dir = false; c.pack = true; // un paquet se présente comme un seul élément
          if (pack && !inPackage) { c.kinds.fill(0); c.kinds[ORDER.indexOf(kindOf(e.name))] = c.size; this.addTop(p, e.name, c.size, full, true); }
        }
        node.size += c.size; node.count += c.count;
        for (let i = 0; i < ORDER.length; i++) node.kinds[i] += c.kinds[i];
        if (c.size && !inPackage) node.children.push(c);
      } else if (e.isFile()) {
        let st;
        try { st = fs.lstatSync(p); } catch { this.stats.denied++; continue; }
        if (st.nlink > 1) { let id; try { id = fileId(p, st); } catch { continue; } if (this.links.has(id)) continue; this.links.add(id); }
        const size = diskSize(st);
        const k = ORDER.indexOf(kindOf(e.name));
        this.stats.files++; this.stats.bytes += size; this.stats.current = p; this.tick();
        node.size += size; node.count++; node.kinds[k] += size;
        if (inPackage) continue;
        if (size >= FILE_NODE_MIN) { node.children.push({ name: e.name, size, count: 1, kind: ORDER[k] }); this.addTop(p, e.name, size, full, false, st); } else { node.small += size; node.smallCount++; }
      }
    }
    node.children.sort((a, b) => b.size - a.size);
    return node;
  }

  addTop(p, name, size, folder, pack, st) {
    if (size < this.topMin) return;
    if (!st) try { st = fs.lstatSync(p); } catch { return; }
    this.top.push({ path: p, name, size, folder, pack, kind: kindOf(name), mtime: st.mtimeMs, atime: st.atimeMs });
    if (this.top.length > TOP * 4) this.trimTop();
  }

  find(p) {
    let n = this.tree;
    const chain = [n];
    for (const s of path.relative(this.root, p).split(path.sep).filter(Boolean)) {
      n = n.children?.find((c) => c.name === s);
      if (!n) return null;
      chain.push(n);
    }
    return chain;
  }

  view(p, depth = 2) {
    const chain = this.find(p);
    if (!chain) return null;
    const brief = (n, full, d) => {
      const o = { name: n.name, path: full, size: n.size, count: n.count, dir: !!n.dir };
      o.kind = n.kind || ORDER[n.kinds.indexOf(Math.max(...n.kinds))];
      if (d > 0 && n.dir) {
        const max = d === depth ? 60 : 14;
        const shown = n.children.slice(0, max);
        o.children = shown.map((c) => brief(c, path.join(full, c.name), d - 1));
        const rest = n.children.slice(max);
        const size = n.small + rest.reduce((s, c) => s + c.size, 0);
        if (size > 0) o.children.push({ name: 'Petits éléments', size, count: n.smallCount + rest.reduce((s, c) => s + c.count, 0), rest: true, kind: 'other' });
      }
      return o;
    };
    let acc = this.root;
    const crumbs = chain.map((n, i) => { if (i) acc = path.join(acc, n.name); return { name: n.name, path: acc }; });
    const last = chain[chain.length - 1];
    return { ...brief(last, p, depth), crumbs, kinds: ORDER.map((k, i) => ({ kind: k, size: last.kinds ? last.kinds[i] : 0 })) };
  }

  remove(p) {
    const chain = this.find(p);
    this.top = this.top.filter((f) => f.path !== p);
    if (!chain || chain.length < 2) return;
    const n = chain[chain.length - 1];
    for (const a of chain.slice(0, -1)) {
      a.size -= n.size; a.count -= n.count;
      if (n.kinds) n.kinds.forEach((v, i) => { a.kinds[i] -= v; }); else a.kinds[ORDER.indexOf(n.kind)] -= n.size;
    }
    const parent = chain[chain.length - 2];
    parent.children = parent.children.filter((c) => c !== n);
  }
}

module.exports = { SpaceTree };
