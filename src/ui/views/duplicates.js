import { api, h, icon, size, num, date, count, base, parent, pathEl, thumb, toast, ask, showFailures, popMenu, onDrop, select, seg, steps, fill, under, depth, FILES, KIND, errorText } from '../util.js';

export const title = 'Doublons';
const LABEL = { desktop: 'Bureau', documents: 'Documents', downloads: 'Téléchargements', pictures: 'Images', videos: 'Vidéos', music: 'Musique', home: 'Dossier personnel' };
const S = { step: 'setup', roots: null, min: 100e3, hidden: false, result: null, picked: new Set(), kind: 'all', sort: 'gain', q: '', current: null, prog: null };
let ctx;
let ui = {};

export const summary = () => (S.result ? S.result.groups.reduce((n, g) => n + g.size * (g.files.length - 1), 0) : null);
export function value() {
  if (S.step === 'scan') return 'Analyse en cours…';
  if (!S.result) return 'À analyser';
  return S.result.groups.length ? `${count(S.result.groups.length, 'groupe')}, ${size(summary())}` : 'Aucun doublon';
}
/** Avancement global : le parcours n'a pas de durée connue, la lecture du contenu fait l'essentiel. */
export function work() {
  if (S.step !== 'scan') return null;
  const p = S.prog;
  if (!p || p.phase === 'walk') return { fraction: null };
  return { fraction: p.phase === 'compare' ? 0.1 * (p.candidates ? Math.min(1, p.checked / p.candidates) : 1) : 0.1 + 0.9 * (p.toRead ? p.readBytes / p.toRead : 1) };
}
export function center() {
  if (S.step !== 'results' || !S.result.groups.length) return null;
  const p = picks();
  return p.length ? [size(p.reduce((a, x) => a + x.l.length * x.g.size, 0)), count(p.reduce((a, x) => a + x.l.length, 0), 'copie choisie', 'copies choisies')] : [size(summary()), 'à récupérer'];
}
export function action() {
  if (S.step === 'scan') return null;
  if (S.step === 'setup') return { label: 'Chercher les doublons', disabled: !S.roots?.length, run: () => start(ctx) };
  if (!S.result.groups.length) return { label: 'Nouvelle recherche', run: anew };
  const p = picks();
  return { label: 'Mettre à la corbeille', disabled: !p.length, run: () => remove(p, p.reduce((a, x) => a + x.l.length, 0), p.reduce((a, x) => a + x.l.length * x.g.size, 0)) };
}
export function setRoot(v) { if (S.step === 'scan') return; S.roots = [v.path]; S.step = 'setup'; }

export function render(c) {
  ctx = c; ui = {};
  S.roots ??= [];
  const el = h('div', { class: 'view' });
  ({ setup, scan, results })[S.step](el);
  return el;
}
const redraw = () => ctx.update('duplicates');
const anew = () => { S.step = 'setup'; redraw(); };

function setup(el) {
  const toggle = (p) => { S.roots = S.roots.includes(p) ? S.roots.filter((x) => x !== p) : [...S.roots, p]; redraw(); };
  const IC = { pictures: 'image', videos: 'video', music: 'audio', home: 'home', downloads: 'archive', documents: 'document' };
  const known = [...ctx.state.places.map((p) => ({ path: p.path, label: LABEL[p.key], ic: IC[p.key] || 'folder' })), ...ctx.state.volumes.map((v) => ({ path: v.path, label: v.name, ic: 'disk', note: v.boot ? 'Tout le disque' : size(v.used) + ' utilisés' }))];
  const extra = S.roots.filter((r) => !known.some((k) => k.path === r)).map((p) => ({ path: p, label: base(p), ic: 'folder' }));
  const add = async (paths) => { for (const p of paths) if (!S.roots.includes(p) && await api.isDir(p)) S.roots.push(p); redraw(); };
  const drop = h('div', { class: 'drop' }, icon('folder'), 'Dépose un dossier ici, ou', h('button', { class: 'link', onclick: async () => add(await api.pick({ title: 'Dossiers à analyser' })) }, 'choisis-le'));
  onDrop(drop, add);
  el.append(h('header', { class: 'head' }, h('h1', null, 'Où chercher les doublons ?'), S.result ? h('button', { class: 'btn', onclick: () => { S.step = 'results'; redraw(); } }, 'Derniers résultats') : ''),
    h('p', { class: 'sub' }, 'Les fichiers sont comparés sur leur contenu entier, jamais sur leur nom.'),
    h('div', { class: 'scroll fill' }, h('div', { class: 'grid' }, [...known, ...extra].map((k) => { const on = S.roots.includes(k.path); return h('button', { class: 'card', 'aria-pressed': String(on), onclick: () => toggle(k.path) }, h('div', { class: 'th' }, icon(k.ic)), h('div', { class: 'grow' }, h('b', { class: 'trunc' }, k.label), k.note ? h('span', { class: 'dim small trunc' }, k.note) : pathEl(k.path)), h('span', { class: 'dot' + (on ? ' on' : '') })); })), drop),
    h('div', { class: 'filters' }, select([[1, 'Comparer tous les fichiers'], [100e3, 'Ignorer les moins de 100 Ko'], [1e6, 'Ignorer les moins de 1 Mo'], [10e6, 'Ignorer les moins de 10 Mo'], [100e6, 'Ignorer les moins de 100 Mo']], S.min, (v) => { S.min = +v; }, 'Taille minimale'),
      h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: S.hidden, onchange: (e) => { S.hidden = e.target.checked; } }), 'Fichiers cachés aussi')),
    h('div', { class: 'status' }, h('span', { class: 'trunc', title: api.win ? 'Windows, Program Files, AppData, jeux installés et fichiers OneDrive non téléchargés' : 'Dossiers système, Bibliothèque, applications, photothèques et fichiers iCloud non téléchargés' }, api.win ? 'Windows, les programmes, les jeux et les fichiers OneDrive non téléchargés sont toujours laissés de côté.' : 'Le système, les apps, les photothèques et les fichiers iCloud non téléchargés sont toujours laissés de côté.')));
}

export async function start(c) {
  ctx = c; S.roots ??= [];
  S.step = 'scan'; S.prog = null; redraw();
  try {
    const r = await api.dupStart({ roots: S.roots, minSize: S.min, hidden: S.hidden });
    if (r.cancelled) { S.step = 'setup'; return redraw(); }
    Object.assign(S, { result: r, step: 'results', picked: new Set(), kind: 'all', q: '', current: r.groups[0]?.id });
  } catch (e) { S.step = 'setup'; toast('L’analyse a échoué : ' + errorText(e)); }
  redraw();
}

function scan(el) {
  ui.steps = steps(['Parcours des dossiers', 'Comparaison des candidats', 'Lecture du contenu entier']);
  ui.sub = h('p', { class: 'dim num' }); ui.cur = h('div', { style: 'height:19px;align-self:stretch' });
  el.classList.add('working');
  el.append(h('h1', null, 'Recherche des doublons'), ui.sub, ui.steps.el, h('div', { class: 'fill' }), ui.cur, h('button', { class: 'btn', onclick: () => api.cancel('duplicates') }, 'Annuler'));
  progress(S.prog || { phase: 'walk', files: 0, bytes: 0, candidates: 0, checked: 0, readBytes: 0, toRead: 0, groups: 0, reclaimable: 0, current: '' });
}
export function progress(p) {
  S.prog = p;
  if (!ui.steps || S.step !== 'scan') return;
  const at = { walk: 0, compare: 1, verify: 2, done: 3 }[p.phase];
  ui.sub.textContent = p.groups ? `Déjà ${count(p.groups, 'groupe')}, ${size(p.reclaimable)} à récupérer` : `${count(p.files, 'fichier parcouru', 'fichiers parcourus')}, ${size(p.bytes)}`;
  ui.steps.set(at, [count(p.files, 'fichier'), at > 0 && count(p.candidates, 'candidat'), at > 1 && `${size(p.readBytes)} sur ${size(p.toRead)}`]);
  ui.cur.replaceChildren(pathEl(p.current || ''));
}

const gain = (g) => g.size * (g.files.length - 1);
function visible() {
  const q = S.q.trim().toLowerCase();
  const l = S.result.groups.filter((g) => (S.kind === 'all' || g.kind === S.kind) && (!q || g.files.some((f) => f.path.toLowerCase().includes(q))));
  if (S.sort === 'copies') l.sort((a, b) => b.files.length - a.files.length || gain(b) - gain(a));
  else if (S.sort === 'name') l.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  else l.sort((a, b) => gain(b) - gain(a));
  return l;
}

const ROW = 72;
function results(el) {
  const { groups, scanned, skipped } = S.result;
  if (!groups.length) {
    el.append(h('div', { class: 'empty fill' }, icon('check'), h('h1', null, 'Aucun doublon'), h('p', null, `${count(scanned.files, 'fichier parcouru', 'fichiers parcourus')}, plus aucune copie en trop.`), notes(skipped) || ''));
    return;
  }
  const kinds = ['all', ...Object.keys(KIND).filter((k) => groups.some((g) => g.kind === k))];
  if (!kinds.includes(S.kind)) S.kind = 'all';
  ui.list = h('div', { class: 'vlist', tabindex: 0, 'aria-label': 'Groupes de doublons', onscroll: paint, onkeydown: keys });
  ui.insp = h('div', { class: 'insp' }); ui.foot = h('div', { class: 'status' });
  el.append(h('header', { class: 'head' }, h('h1', null, `${count(groups.length, 'fichier')} en plusieurs exemplaires`), h('button', { class: 'btn', onclick: anew }, 'Nouvelle recherche')),
    seg(kinds.map((k) => [k, k === 'all' ? 'Tous' : KIND[k]]), S.kind, (v) => { S.kind = v; relist(); }, 'Type'),
    h('div', { class: 'filters' }, h('label', { class: 'field' }, icon('search'), h('input', { type: 'search', placeholder: 'Chercher un nom ou un dossier', 'aria-label': 'Filtrer', value: S.q, oninput: (e) => { S.q = e.target.value; relist(); } })),
      select([['gain', 'Par gain'], ['copies', 'Par nombre de copies'], ['name', 'Par nom']], S.sort, (v) => { S.sort = v; relist(); }, 'Trier'), h('button', { class: 'btn', style: 'height:36px;border-radius:10px', onclick: (e) => auto(e.currentTarget) }, icon('wand'), 'Choisir pour moi')),
    h('div', { class: 'duo fill' }, ui.list, ui.insp), ui.foot);
  ui.shown = visible();
  new ResizeObserver(paint).observe(ui.list);
  inspect(); foot();
}
const noteText = (s) => [s.cloud && count(s.cloud, 'fichier en ligne non téléchargé ignoré', 'fichiers en ligne non téléchargés ignorés'), s.denied && count(s.denied, 'élément illisible', 'éléments illisibles'), s.changed && count(s.changed, 'fichier modifié pendant l’analyse', 'fichiers modifiés pendant l’analyse')].filter(Boolean).join(', ');
const notes = (s) => noteText(s) && h('p', { class: 'small' }, noteText(s) + '.');
function relist() { ui.shown = visible(); ui.list.scrollTop = 0; if (!ui.shown.some((g) => g.id === S.current)) S.current = ui.shown[0]?.id; paint(); inspect(); }

function paint() {
  const l = ui.shown;
  if (!l || !ui.list) return;
  const from = Math.max(0, Math.floor(ui.list.scrollTop / ROW) - 4);
  const to = Math.min(l.length, from + Math.ceil(ui.list.clientHeight / ROW) + 9);
  ui.list.replaceChildren(h('div', { style: `height:${l.length * ROW - 4}px` }), ...l.slice(from, to).map((g, i) => {
    const n = g.files.filter((f) => S.picked.has(f.path)).length;
    return h('div', { class: 'card' + (g.id === S.current ? ' sel' : ''), style: `top:${(from + i) * ROW + 2}px`, onclick: () => { S.current = g.id; paint(); inspect(); } }, thumb({ path: g.files[0].path, kind: g.kind }, 88),
      h('div', { class: 'grow' }, h('b', { class: 'trunc' }, g.name), h('span', { class: 'dim num trunc' }, `${g.files.length} × ${size(g.size)}`)), h('span', { class: 'right' }, size(gain(g))),
      h('input', { type: 'checkbox', tabindex: -1, 'aria-label': 'Choisir les copies de ' + g.name, checked: n === g.files.length - 1, indeterminate: n > 0 && n < g.files.length - 1, onclick: (e) => e.stopPropagation(), onchange: (e) => { choose(g, e.target.checked ? 'new' : null); update(); } }));
  }), l.length ? '' : h('div', { class: 'empty' }, h('p', null, 'Aucun groupe ne correspond à ce filtre.')));
}
function keys(e) {
  const i = ui.shown.findIndex((g) => g.id === S.current);
  if (e.key === ' ' && i >= 0) { e.preventDefault(); return api.preview(ui.shown[i].files[0].path); }
  const j = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : -1;
  if (!ui.shown[j]) return;
  e.preventDefault(); S.current = ui.shown[j].id;
  if (j * ROW < ui.list.scrollTop) ui.list.scrollTop = j * ROW; else if ((j + 1) * ROW > ui.list.scrollTop + ui.list.clientHeight) ui.list.scrollTop = (j + 1) * ROW - ui.list.clientHeight;
  paint(); inspect();
}

function inspect() {
  const g = ui.shown.find((x) => x.id === S.current);
  if (!g) return ui.insp.replaceChildren();
  ui.insp.replaceChildren(thumb({ path: g.files[0].path, kind: g.kind }, 640, 'hero'),
    h('div', { class: 'about' }, h('div', { class: 'grow' }, h('h2', { class: 'trunc', title: g.name }, g.name), h('div', { class: 'dim num' }, `${g.files.length} copies identiques de ${size(g.size)}`)), h('button', { class: 'btn', onclick: () => api.preview(g.files[0].path) }, 'Aperçu')),
    ...g.files.map((f) => {
      const out = S.picked.has(f.path);
      const last = !out && g.files.filter((x) => !S.picked.has(x.path)).length === 1;
      return h('div', { class: 'copy' + (out ? ' out' : '') }, h('input', { type: 'checkbox', checked: out, disabled: last, title: last ? 'Il faut garder au moins une copie' : null, 'aria-label': `Supprimer ${f.path}`, onchange: (e) => { if (e.target.checked) S.picked.add(f.path); else S.picked.delete(f.path); update(); } }),
        h('div', { class: 'grow' }, h('div', { class: 't trunc' }, f.name), pathEl(parent(f.path)), h('div', { class: 'small dim' }, date(f.mtime))),
        h('span', { class: 'tag' + (out ? '' : ' keep') }, out ? 'À la corbeille' : 'Gardé'), h('button', { class: 'ico', title: 'Afficher dans ' + FILES, 'aria-label': 'Afficher dans ' + FILES, onclick: () => api.reveal(f.path) }, icon('folder')));
    }));
}
const picks = () => S.result.groups.map((g) => ({ g, l: g.files.filter((f) => S.picked.has(f.path)) })).filter((x) => x.l.length);
function foot() {
  const any = S.picked.size > 0;
  fill(ui.foot, [h('span', { class: 'grow trunc' }, any ? 'Chaque fichier garde au moins un exemplaire.' : 'Coche les copies en trop, ou laisse LimeDisk choisir.', noteText(S.result.skipped) && ` ${noteText(S.result.skipped)}.`), any && h('button', { class: 'link', onclick: () => { S.picked.clear(); update(); } }, 'Tout décocher')]);
  ctx.plate();
}
function update() { paint(); inspect(); foot(); }

/** Coche tout sauf un exemplaire : le groupe garde toujours au moins une copie. */
function choose(g, rule, dir) {
  g.files.forEach((f) => S.picked.delete(f.path));
  if (!rule) return;
  let keep;
  if (rule === 'dir') { const l = g.files.filter((f) => under(f.path, dir)); if (!l.length) return; keep = l[0]; } else {
    const by = { new: (a, b) => b.mtime - a.mtime || a.path.length - b.path.length, old: (a, b) => a.mtime - b.mtime || a.path.length - b.path.length, short: (a, b) => depth(a.path) - depth(b.path) || a.path.length - b.path.length }[rule];
    keep = [...g.files].sort(by)[0];
  }
  g.files.forEach((f) => { if (f !== keep) S.picked.add(f.path); });
}
function auto(anchor) {
  const all = (rule, dir) => { const l = visible(); l.forEach((g) => choose(g, rule, dir)); update(); toast(`Sélection appliquée à ${count(l.length, 'groupe')}. Rien n’est encore supprimé.`); };
  popMenu(anchor, [{ label: 'Garder le plus récent', run: () => all('new') }, { label: 'Garder le plus ancien', run: () => all('old') }, { label: 'Garder le moins enfoui dans les dossiers', run: () => all('short') },
    { label: 'Garder ce qui est dans un dossier précis…', run: async () => { const [d] = await api.pick({ multi: false, title: 'Dossier dont les copies sont conservées' }); if (d) all('dir', d); } }]);
}
async function remove(p, n, b) {
  if (!await ask({ title: `Mettre ${count(n, 'copie')} à la corbeille ?`, text: `Chaque groupe garde au moins un exemplaire, revérifié juste avant. L’espace (${size(b)}) sera libéré quand tu videras la corbeille.`, ok: 'Mettre à la corbeille', danger: true })) return;
  let r;
  try { r = await api.dupTrash(p.map((x) => ({ id: x.g.id, paths: x.l.map((f) => f.path) }))); } catch (e) { return toast(errorText(e)); }
  const gone = new Set(r.trashed);
  if (gone.size) ctx.changed();
  S.result.groups = S.result.groups.map((g) => ({ ...g, files: g.files.filter((f) => !gone.has(f.path)) })).filter((g) => g.files.length > 1);
  S.picked.clear();
  if (!S.result.groups.some((g) => g.id === S.current)) S.current = S.result.groups[0]?.id;
  redraw();
  if (gone.size) toast(`${count(gone.size, 'copie mise', 'copies mises')} à la corbeille (${size(r.bytes)})`, { label: 'Ouvrir la corbeille', run: api.openTrash });
  if (r.failed.length) showFailures('Certaines copies ont été conservées', r.failed);
}
