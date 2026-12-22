import { api, h, icon, size, count, date, pathEl, toast, ask, showFailures, fill, under, FILES, KIND, errorText } from '../util.js';
import { addSources } from './transfer.js';

export const title = 'Espace disque';
const S = { step: 'setup', view: null, top: [], picked: new Set(), stats: null, prog: null, stale: false };
let ctx;
let ui = {};
export const value = () => (S.step === 'scan' ? 'Analyse en cours…' : S.step === 'setup' ? 'À analyser' : `${S.view.crumbs[0].name}, ${size(S.view.size)}`);
export const work = () => (S.step === 'scan' ? { fraction: null } : null);
export function center() {
  if (S.step !== 'results') return null;
  const l = picked();
  return l.length ? [size(l.reduce((n, f) => n + f.size, 0)), count(l.length, 'fichier choisi', 'fichiers choisis')] : [size(S.view.size), count(S.view.count, 'fichier')];
}
export function action() {
  if (S.step !== 'results') return null;
  const l = picked();
  return { label: 'Mettre à la corbeille', disabled: !l.length, run: () => remove(l) };
}
export const markStale = () => { S.stale = true; };
const picked = () => S.top.filter((f) => S.picked.has(f.path));
const redraw = () => ctx.update('space');

export function render(c) {
  ctx = c; ui = {};
  const el = h('div', { class: 'view' });
  if (S.step === 'setup') {
    const home = ctx.state.places.find((p) => p.key === 'home');
    const line = (name, sub, path, ic, right) => h('button', { class: 'card', onclick: () => start(ctx, path) }, h('div', { class: 'th' }, icon(ic)), h('div', { class: 'grow' }, h('b', { class: 'trunc' }, name), h('span', { class: 'dim trunc' }, sub)), right && h('span', { class: 'right' }, right), icon('chev'));
    el.append(h('header', { class: 'head' }, h('h1', null, 'Qu’est-ce qui prend de la place ?')), h('p', { class: 'sub' }, 'LimeDisk dessine la carte du disque : plus un bloc est grand, plus il pèse.'),
      h('div', { class: 'scroll fill' }, line('Dossier personnel', 'Tes documents, photos, films et téléchargements', home.path, 'home'), ctx.state.volumes.map((v) => line(v.name, v.boot ? 'Tout le disque de démarrage' : v.format, v.path, 'disk', size(v.used) + ' utilisés')),
        h('button', { class: 'card', onclick: async () => { const [d] = await api.pick({ multi: false, title: 'Dossier à analyser' }); if (d) start(ctx, d); } }, h('div', { class: 'th' }, icon('folder')), h('div', { class: 'grow' }, h('b', null, 'Un autre dossier…')), icon('chev'))));
  } else if (S.step === 'scan') {
    el.classList.add('working');
    ui.n = h('p', { class: 'num', style: 'font-size:17px' }, 'Ouverture du dossier…'); ui.s = h('p', { class: 'dim num' }); ui.cur = h('div', { style: 'height:19px;align-self:stretch' });
    el.append(h('h1', null, 'Lecture du disque'), ui.n, ui.s, h('div', { class: 'fill' }), ui.cur, h('button', { class: 'btn', onclick: () => api.cancel('space') }, 'Annuler'));
    if (S.prog) progress(S.prog);
  } else results(el);
  return el;
}
export function progress(p) { S.prog = p; if (!ui.n) return; ui.n.textContent = size(p.bytes); ui.s.textContent = count(p.files, 'fichier lu', 'fichiers lus'); ui.cur.replaceChildren(pathEl(p.current)); }

export async function start(c, root) {
  ctx = c; S.step = 'scan'; S.prog = null; redraw();
  try {
    const r = await api.spaceStart(root);
    if (r.cancelled) { if (S.step === 'scan') S.step = 'setup'; } else Object.assign(S, r, { step: 'results', picked: new Set(), stale: false });
  } catch (e) { S.step = 'setup'; toast('L’analyse a échoué : ' + errorText(e)); }
  redraw();
}

function results(el) {
  Object.assign(ui, { title: h('h1'), crumbs: h('div', { class: 'crumbs' }), map: h('div', { class: 'map fill' }), rows: h('div', { class: 'scroll files' }), foot: h('div', { class: 'status' }) });
  el.append(h('header', { class: 'head' }, ui.title, S.stale ? h('button', { class: 'btn', title: 'Des fichiers ont bougé depuis cette analyse', onclick: () => start(ctx, S.view.crumbs[0].path) }, 'Actualiser') : '', h('button', { class: 'btn', onclick: () => { S.step = 'setup'; redraw(); } }, 'Autre dossier')),
    ui.crumbs, ui.map, h('h3', { style: 'margin-bottom:-8px' }, 'Les plus gros fichiers'), ui.rows, ui.foot);
  new ResizeObserver(draw).observe(ui.map);
  head(); rows(); foot();
}
async function open(p) { const r = await api.spaceView(p); if (r) { S.view = r.view; head(); draw(); rows(); ctx.plate(); } }
function head() {
  const v = S.view;
  ui.title.textContent = v.name;
  ui.crumbs.replaceChildren(...v.crumbs.flatMap((c, i) => [i ? h('span', { class: 'dim' }, '›') : '', h('button', { onclick: () => open(c.path) }, c.name)]),
    h('div', { class: 'legend' }, v.kinds.filter((k) => k.size > v.size * 0.004).map((k) => h('span', { class: 'k-' + k.kind }, h('i'), KIND[k.kind], h('span', { class: 'num' }, size(k.size))))));
}

/** Carte « squarifiée » : des blocs aussi carrés que possible, faciles à comparer. */
function squarify(items, x, y, w, hh) {
  const out = [];
  const total = items.reduce((n, i) => n + i.size, 0);
  if (!total || w <= 0 || hh <= 0) return out;
  const k = (w * hh) / total;
  let l = items.filter((i) => i.size > 0).map((i) => ({ i, a: i.size * k }));
  const worst = (row, s, side) => Math.max((side * side * row[0].a) / (s * s), (s * s) / (side * side * row[row.length - 1].a));
  while (l.length) {
    const side = Math.min(w, hh);
    const row = [l[0]];
    let s = l[0].a;
    let n = 1;
    while (n < l.length && worst([...row, l[n]], s + l[n].a, side) <= worst(row, s, side)) { row.push(l[n]); s += l[n].a; n++; }
    const d = s / side;
    let o = 0;
    for (const r of row) { const len = r.a / d; out.push(w >= hh ? { i: r.i, x, y: y + o, w: d, h: len } : { i: r.i, x: x + o, y, w: len, h: d }); o += len; }
    if (w >= hh) { x += d; w -= d; } else { y += d; hh -= d; }
    l = l.slice(n);
  }
  return out;
}
const sorted = (c) => [...c].sort((a, b) => b.size - a.size);
function draw() {
  if (!ui.map) return;
  const { width, height } = ui.map.getBoundingClientRect();
  const tip = document.getElementById('tip');
  const box = (r) => `left:${r.x + 1}px;top:${r.y + 1}px;width:${Math.max(0, r.w - 2)}px;height:${Math.max(0, r.h - 2)}px`;
  ui.map.replaceChildren(...squarify(sorted(S.view.children || []), 0, 0, width, height).filter((r) => r.w > 3 && r.h > 3).map((r) => {
    const i = r.i;
    const inner = i.children?.length && r.w > 70 && r.h > 60 ? squarify(sorted(i.children), 5, 26, r.w - 12, r.h - 33).filter((q) => q.w > 4 && q.h > 4) : [];
    return h('button', { class: 'tile k-' + i.kind, style: box(r), 'aria-label': `${i.name}, ${size(i.size)}`, onclick: () => (i.dir ? open(i.path) : i.rest ? null : api.reveal(i.path)),
      onmousemove: (e) => { tip.hidden = false; tip.replaceChildren(h('b', null, i.name), h('div', { class: 'num' }, `${size(i.size)} · ${((i.size / S.view.size) * 100).toFixed(1).replace('.', ',')} %`), h('div', null, i.dir ? `${count(i.count, 'fichier')}, surtout ${KIND[i.kind].toLowerCase()} — cliquer pour ouvrir` : i.rest ? count(i.count, 'fichier') : 'Cliquer pour afficher dans ' + FILES)); tip.style.left = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = Math.min(e.clientY + 16, innerHeight - tip.offsetHeight - 8) + 'px'; },
      onmouseleave: () => { tip.hidden = true; } },
    r.w > 46 && r.h > 24 && h('span', null, i.name, r.w > 110 && h('em', { class: 'num' }, size(i.size))),
    inner.map((q) => h('div', { class: 'tile in k-' + q.i.kind, style: box(q) }, q.w > 62 && q.h > 22 && h('span', null, q.i.name))));
  }));
}

const inView = () => S.top.filter((f) => under(f.path, S.view.path));
function rows() {
  const l = inView();
  ui.rows.replaceChildren(...l.map((f) => h('label', { class: 'card' }, h('div', { class: 'th k-' + f.kind }, icon(f.kind)), h('b', { class: 'grow trunc', title: f.name }, f.name), pathEl(f.folder), h('span', { class: 'dim small', style: 'min-width:88px;text-align:right', title: 'Date de modification' }, date(f.mtime)), h('span', { class: 'amount' }, size(f.size)),
    h('button', { class: 'ico', title: 'Afficher dans ' + FILES, 'aria-label': 'Afficher dans ' + FILES, onclick: () => api.reveal(f.path) }, icon('folder')),
    h('input', { type: 'checkbox', 'aria-label': 'Choisir ' + f.name, checked: S.picked.has(f.path), onchange: (e) => { if (e.target.checked) S.picked.add(f.path); else S.picked.delete(f.path); foot(); } }))));
  if (!l.length) ui.rows.append(h('div', { class: 'empty' }, h('p', null, 'Aucun fichier de plus de 50 Mo dans ce dossier.')));
}
function foot() {
  const l = picked();
  const d = S.stats?.denied;
  fill(ui.foot, [h('span', { class: 'grow trunc' }, l.length ? 'Tu peux aussi les déplacer vers un autre disque.' : 'Clique sur un bloc pour l’ouvrir.', d ? ` ${count(d, 'élément illisible non compté', 'éléments illisibles non comptés')}.` : ''),
    l.length > 0 && h('button', { class: 'link', onclick: () => { S.picked.clear(); rows(); foot(); } }, 'Tout décocher'), l.length > 0 && h('button', { class: 'btn', onclick: () => { addSources(l.map((f) => f.path)); S.picked.clear(); ctx.go('transfer'); } }, icon('transfer'), 'Transférer…')]);
  ctx.plate();
}
async function remove(l) {
  if (!await ask({ title: `Mettre ${count(l.length, 'fichier')} à la corbeille ?`, text: 'Ces fichiers ne sont pas forcément en double : vérifie que tu n’en as plus besoin. Tu pourras les récupérer tant que la corbeille n’est pas vidée.', ok: 'Mettre à la corbeille', danger: true })) return;
  let r;
  try { r = await api.spaceTrash({ paths: l.map((f) => f.path), at: S.view.path }); } catch (e) { return toast(errorText(e)); }
  S.picked.clear();
  if (r.next) Object.assign(S, r.next);
  redraw();
  if (r.trashed.length) toast(`${count(r.trashed.length, 'fichier mis', 'fichiers mis')} à la corbeille`, { label: 'Ouvrir la corbeille', run: api.openTrash });
  if (r.failed.length) showFailures('Certains fichiers sont restés en place', r.failed);
}
