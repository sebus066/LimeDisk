'use strict';
const { parentPort: port, workerData: d } = require('worker_threads');
const emit = (progress) => port.postMessage({ type: 'progress', progress });
const done = (result) => port.postMessage({ type: 'done', result });

const tasks = {
  duplicates: () => done(require('./lib/duplicates').findDuplicates(d.options, emit)),
  cleanup: () => done(require('./lib/cleanup').scanCleanup(d.options.home, emit)),
  measure: async () => done(await require('./lib/transfer').measure(d.options.sources)),
  space() {
    const { SpaceTree } = require('./lib/space');
    const t = new SpaceTree(d.options.root, d.options, emit);
    port.on('message', (m) => {
      if (m.type === 'remove') m.paths.forEach((p) => t.remove(p));
      port.postMessage({ type: 'reply', id: m.id, result: { view: t.view(m.path) || t.view(t.root), top: t.top } });
    });
    done({ view: t.view(t.root), top: t.top, stats: t.stats });
  },
  async transfer() {
    const { Transfer } = require('./lib/transfer');
    const pending = new Map();
    let n = 0;
    const trash = (p) => new Promise((ok, no) => { pending.set(++n, { ok, no }); port.postMessage({ type: 'trash', id: n, path: p }); });
    const t = new Transfer(d.options, { emit, trash });
    port.on('message', (m) => {
      if (m.type === 'trashed') { const q = pending.get(m.id); pending.delete(m.id); if (m.error) q.no(new Error(m.error)); else q.ok(); } else t[m.type]();
    });
    done(await t.run());
    port.close();
  },
};
Promise.resolve().then(() => tasks[d.task]()).catch((e) => port.postMessage({ type: 'error', message: e.message }));
