import { api, h, icon, size, count, date, toast, ask, showFailures, steps, fill, FILES, errorText } from '../util.js';

export const title = 'Nettoyage';
const S = { step: 'setup', cats: [], trash: null, prog: null, picked: new Set(), open: new Set() };
let ctx;
let ui = {};
export const summary = () => (S.step === 'results' ? S.cats.reduce((n, c) => n + c.size, 0) + (S.trash || 0) : null);
export const value = () => (S.step === 'scan' ? 'Analyse en cours…' : S.step === 'setup' ? 'À analyser' : summary() ? size(summary()) + ' trouvés' : 'Rien à nettoyer');
export const work = () => (S.step === 'scan' ? { fraction: S.prog ? S.prog.index / S.prog.total : null } : null);
export function center() {
  if (S.step !== 'results') return null;
  const l = chosen();
  return l.length ? [size(l.reduce((n, i) => n + i.size, 0)), count(l.length, 'élément choisi', 'éléments choisis')] : null;
}
export function action() {
  if (S.step === 'scan') return null;
  if (S.step === 'setup') return { label: 'Lancer l’analyse', run: () => start(ctx) };
  const l = chosen();
  return { label: 'Mettre à la corbeille', disabled: !l.length, run: () => clean(l, l.reduce((n, i) => n + i.size, 0)) };
}
const redraw = () => ctx.update('cleanup');
const NAMES = ['Caches des applications', api.win ? 'Fichiers temporaires et rapports' : 'Journaux', 'Caches de développement', 'Installeurs téléchargés', 'Anciens téléchargements', ...(api.win ? [] : ['Symboles d’appareils iOS']), 'Sauvegardes d’iPhone et d’iPad'];
const ICONS = { caches: 'app', logs: 'document', dev: 'cleanup', installers: 'archive', downloads: 'folder', devices: 'phone', backups: 'phone' };

export function render(c) {
  ctx = c; ui = {};
  const el = h('div', { class: 'view' });
  if (S.step === 'setup') {
    el.append(h('header', { class: 'head' }, h('h1', null, 'Que peut-on nettoyer ?')), h('p', { class: 'sub' }, 'LimeDisk regarde seulement ces emplacements. Tu vois tout avant de décider.'),
      h('div', { class: 'scroll fill' }, [['caches', NAMES[0], 'Recréés automatiquement par tes apps'], ['logs', NAMES[1], api.win ? 'Restes des programmes et rapports de plantage' : 'Historiques techniques et rapports de plantage'], ['dev', NAMES[2], api.win ? 'npm, pip, NuGet, Yarn' : 'Xcode, npm, Homebrew, pip'], ['installers', NAMES[3], 'Programmes d’installation et images disque'], ['downloads', NAMES[4], 'Rien de neuf depuis plus de six mois'], ['backups', NAMES.at(-1), api.win ? 'Faites par iTunes ou Appareils Apple' : 'Et les symboles d’appareils de Xcode']].map(([k, t, d]) => h('div', { class: 'card' }, h('div', { class: 'th' }, icon(ICONS[k])), h('div', { class: 'grow' }, h('b', null, t), h('span', { class: 'dim trunc' }, d))))));
  } else if (S.step === 'scan') {
    ui.steps = steps(NAMES); el.classList.add('working');
    el.append(h('h1', null, 'Analyse de ta session'), h('p', { class: 'dim' }, 'Mesure de la place occupée'), ui.steps.el, h('div', { class: 'fill' }), h('button', { class: 'btn', onclick: () => api.cancel('cleanup') }, 'Annuler'));
    ui.steps.set(S.prog?.index ?? 0);
  } else results(el);
  return el;
}
export function progress(p) { S.prog = p; ui.steps?.set(p.index); }

export async function start(c) {
  ctx = c; S.step = 'scan'; S.prog = null; redraw();
  try {
    const r = await api.cleanScan();
    if (r.cancelled) S.step = 'setup';
    else { S.cats = r.cats; S.trash = r.trash; S.step = 'results'; S.picked = new Set(r.cats.filter((c) => c.safe).flatMap((c) => c.items.map((i) => i.path))); }
  } catch (e) { S.step = 'setup'; toast('L’analyse a échoué : ' + errorText(e)); }
  redraw();
}

function results(el) {
  const part = (safe) => S.cats.filter((c) => c.safe === safe && c.items.length);
  const found = S.cats.reduce((n, c) => n + c.size, 0);
  ui.foot = h('div', { class: 'status' });
  el.append(h('header', { class: 'head' }, h('h1', null, found ? `${size(found)} à nettoyer` : 'Rien à nettoyer'), h('button', { class: 'btn', onclick: () => start(ctx) }, 'Analyser à nouveau')),
    h('p', { class: 'sub' }, found ? 'Seul ce qui est sans risque est coché. Ouvre une ligne pour choisir dans le détail.' : 'Ta session est déjà propre.'),
    h('div', { class: 'scroll fill' }, part(true).length ? h('h3', null, 'Sans risque') : '', part(true).map(category), part(false).length ? h('h3', null, 'À vérifier, tes fichiers peuvent s’y trouver') : '', part(false).map(category),
      api.mac || api.win ? [h('h3', null, 'Corbeille'), h('div', { class: 'card' }, h('div', { class: 'th' }, icon('trash')), h('div', { class: 'grow' }, h('b', null, S.trash == null ? 'Corbeille' : size(S.trash)), h('span', { class: 'dim trunc' }, 'La place n’est libérée qu’une fois la corbeille vidée')), h('button', { class: 'btn', onclick: () => api.openTrash() }, 'Ouvrir'), h('button', { class: 'btn', disabled: S.trash === 0, onclick: empty }, 'Vider…'))] : ''), ui.foot);
  foot();
}
function category(c) {
  const box = h('input', { type: 'checkbox', 'aria-label': 'Tout sélectionner : ' + c.title, onclick: (e) => e.stopPropagation(), onchange: (e) => { c.items.forEach((i) => (e.target.checked ? S.picked.add(i.path) : S.picked.delete(i.path))); subs.forEach((s, k) => { s.checked = S.picked.has(c.items[k].path); }); sync(); } });
  const subs = c.items.map((i) => h('input', { type: 'checkbox', 'aria-label': i.name, checked: S.picked.has(i.path), onchange: (e) => { if (e.target.checked) S.picked.add(i.path); else S.picked.delete(i.path); sync(); } }));
  const sync = () => { const n = c.items.filter((i) => S.picked.has(i.path)).length; box.checked = n === c.items.length; box.indeterminate = n > 0 && n < c.items.length; if (ui.foot) foot(); };
  const el = h('details', { class: 'card', open: S.open.has(c.id), ontoggle: (e) => { if (e.target.open) S.open.add(c.id); else S.open.delete(c.id); } },
    h('summary', null, h('div', { class: 'th' }, icon(ICONS[c.id])), h('div', { class: 'grow' }, h('b', { class: 'row', style: 'display:flex;gap:4px' }, c.title, icon('chev')), h('span', { class: 'dim trunc', title: c.note }, c.note)), h('span', { class: 'dim num small' }, count(c.items.length, 'élément')), h('span', { class: 'amount' }, size(c.size)), box),
    h('div', { class: 'subs' }, c.items.map((i, k) => h('div', null, h('span', { class: 'grow trunc', title: i.path }, i.name), i.mtime > 0 && h('span', { class: 'dim small' }, date(i.mtime)), h('span', { class: 'num', style: 'min-width:70px;text-align:right' }, size(i.size)), h('button', { class: 'ico', title: 'Afficher dans ' + FILES, 'aria-label': 'Afficher dans ' + FILES, onclick: () => api.reveal(i.path) }, icon('folder')), h('span', { style: 'padding-right:5px' }, subs[k])))));
  el.querySelector('summary b .icon').classList.add('chev');
  sync();
  return el;
}
const chosen = () => S.cats.flatMap((c) => c.items).filter((i) => S.picked.has(i.path));
function foot() {
  const l = chosen();
  fill(ui.foot, [h('span', { class: 'grow' }, l.length ? 'Tu pourras tout récupérer tant que la corbeille n’est pas vidée.' : 'Coche ce que tu veux nettoyer.'), l.length > 0 && h('button', { class: 'link', onclick: () => { S.picked.clear(); redraw(); } }, 'Tout décocher')]);
  ctx.plate();
}
async function clean(l, b) {
  if (!await ask({ title: `Mettre ${count(l.length, 'élément')} à la corbeille ?`, text: `${size(b)} seront libérés quand tu videras la corbeille. D’ici là, tu peux tout récupérer.`, ok: 'Mettre à la corbeille', danger: true })) return;
  let r;
  try { r = await api.cleanTrash(l.map((i) => i.path)); } catch (e) { return toast(errorText(e)); }
  const gone = new Set(r.trashed);
  if (gone.size) ctx.changed();
  let freed = 0;
  for (const c of S.cats) { c.items = c.items.filter((i) => { if (gone.has(i.path)) { freed += i.size; S.picked.delete(i.path); return false; } return true; }); c.size = c.items.reduce((n, i) => n + i.size, 0); }
  if (S.trash != null) S.trash += freed;
  redraw();
  if (gone.size) toast(`${count(gone.size, 'élément mis', 'éléments mis')} à la corbeille (${size(freed)})`, api.mac || api.win ? { label: 'Vider la corbeille…', run: empty } : null);
  if (r.failed.length) showFailures('Certains éléments n’ont pas pu être déplacés', r.failed);
}
async function empty() {
  if (!await ask({ title: 'Vider la corbeille définitivement ?', text: 'Tout son contenu sera effacé, y compris ce que tu y avais mis toi-même, sur tous les disques connectés. Cette action est irréversible.', ok: 'Vider la corbeille', danger: true })) return;
  const r = await api.emptyTrash();
  if (r.error) return ask({ title: 'La corbeille n’a pas été vidée', text: r.error, cancel: null, ok: 'Fermer' });
  if (S.trash != null) S.trash = 0;
  await ctx.refresh();
  redraw();
  toast('Corbeille vidée');
}
