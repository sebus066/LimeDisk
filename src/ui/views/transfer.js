import { api, h, icon, size, num, count, steps, fill, under, duration, base, pathEl, toast, ask, showFailures, onDrop, seg, select, capacity, errorText } from '../util.js';

export const title = 'Transfert';
const S = { step: 'setup', items: [], dest: null, custom: [], move: false, verify: true, conflict: 'rename', prog: null, result: null };
let ctx;
let ui = {};
export function value() {
  if (S.step === 'run') return S.prog?.paused ? 'En pause' : (S.move ? 'Déplacement' : 'Copie') + ' en cours…';
  if (S.step === 'done') return S.result.cancelled ? 'Arrêté' : S.result.errors.length ? 'Terminé avec des erreurs' : 'Terminé';
  return S.items.length ? `${count(S.items.length, 'élément')} à transférer` : 'À choisir';
}
export function work() {
  if (S.step === 'run') return { fraction: S.prog?.work ? S.prog.doneWork / S.prog.work : null };
  return S.step === 'done' && good() ? { done: true } : null;
}
const good = () => !S.result.cancelled && !S.result.errors.length;
export function center() { const n = total(); return S.step === 'setup' && S.items.length && ready() ? [size(n), 'à transférer'] : null; }
export function action() {
  if (S.step === 'run') return null;
  if (S.step === 'done') return { label: good() ? 'Nouveau transfert' : 'Reprendre', run: () => { S.step = 'setup'; redraw(); } };
  return { label: S.move ? 'Déplacer' : 'Copier', disabled: !ready() || !S.dest || total() > (volumeOf(S.dest)?.free ?? Infinity), run: start };
}
const total = () => S.items.reduce((n, i) => n + (i.bytes || 0), 0);
const ready = () => S.items.length > 0 && S.items.every((i) => i.bytes != null);
const redraw = () => ctx?.update('transfer');
export function setDest(p, folder) { if (S.step !== 'run') { if (folder && !S.custom.includes(p)) S.custom.push(p); S.dest = p; S.step = 'setup'; } }

let seq = 0;
export async function addSources(paths) {
  if (S.step === 'run') return toast('Un transfert est déjà en cours');
  S.step = 'setup';
  for (const p of paths) if (!S.items.some((i) => i.path === p)) S.items.push({ path: p, name: base(p), bytes: null });
  redraw();
  const mine = ++seq;
  try {
    const r = await api.measure(S.items.map((i) => i.path));
    if (mine !== seq || r.cancelled) return;
    for (const m of r) Object.assign(S.items.find((i) => i.path === m.path) || {}, m);
  } catch (e) { toast(errorText(e)); }
  redraw();
}

export function render(c) {
  ctx = c; ui = {};
  const el = h('div', { class: 'view' });
  ({ setup, run: running, done })[S.step](el);
  return el;
}

function setup(el) {
  const sum = total();
  const pick = async () => addSources(await api.pick({ files: true, title: 'Éléments à transférer' }));
  const from = h('section', { class: 'zone' }, h('header', null, h('h3', null, 'À transférer'), h('span', { class: 'grow dim small num' }, S.items.length ? (ready() ? count(S.items.reduce((n, i) => n + i.files, 0), 'fichier') : 'Calcul de la taille…') : ''), S.items.length > 0 && h('button', { class: 'btn', onclick: pick }, icon('plus'), 'Ajouter')),
    S.items.length ? h('div', { class: 'scroll' }, S.items.map((i) => h('div', { class: 'card', style: 'padding-right:8px' }, h('div', { class: 'th' }, icon(i.dir ? 'folder' : 'document')), h('div', { class: 'grow' }, h('b', { class: 'trunc' }, i.name), pathEl(i.path)), h('span', { class: 'num' }, i.bytes == null ? '…' : size(i.bytes)), h('button', { class: 'ico', 'aria-label': 'Retirer ' + i.name, onclick: () => { S.items = S.items.filter((x) => x !== i); redraw(); } }, icon('close')))))
      : h('div', { class: 'drop' }, icon('folder'), 'Dépose ici des fichiers ou des dossiers', h('button', { class: 'btn', onclick: pick }, 'Choisir…')));
  onDrop(from, addSources);
  const dests = [...ctx.state.volumes.filter((v) => !v.boot).map((v) => ({ ...v, dest: v.path })), ...S.custom.map((p) => ({ ...volumeOf(p), dest: p, name: base(p), folder: true }))];
  if (S.dest && !dests.some((d) => d.dest === S.dest)) S.dest = null;
  const vol = S.dest && volumeOf(S.dest);
  const short = vol && sum > vol.free;
  const to = h('section', { class: 'zone' }, h('header', null, h('h3', { class: 'grow' }, 'Vers'), h('button', { class: 'btn', onclick: async () => addDest(await api.pick({ multi: false, title: 'Dossier de destination' })) }, 'Dossier…')),
    dests.length ? h('div', { class: 'scroll' }, dests.map((d) => h('button', { class: 'card', 'aria-pressed': String(S.dest === d.dest), disabled: d.readOnly, onclick: () => { S.dest = d.dest; redraw(); } }, h('div', { class: 'th' }, icon(d.folder ? 'folder' : d.network ? 'network' : 'disk')), h('div', { class: 'grow' }, h('div', { class: 'row', style: 'display:flex' }, h('b', { class: 'grow trunc' }, d.name), h('span', { class: 'dim num small' }, d.readOnly ? 'Lecture seule' : size(d.free) + ' libres')), capacity(d, S.dest === d.dest ? sum : 0)), h('span', { class: 'dot' + (S.dest === d.dest ? ' on' : '') }))))
      : h('div', { class: 'drop' }, icon('disk'), h('span', null, 'Aucun disque externe. Branche-en un, ou choisis un dossier.')));
  onDrop(to, addDest);
  el.append(h('header', { class: 'head' }, h('h1', null, 'Que veux-tu transférer ?')),
    seg([[false, 'Copier'], [true, 'Déplacer']], S.move, (v) => { S.move = v; redraw(); }, 'Opération'),
    h('p', { class: 'dim', style: 'margin-top:-4px' }, S.move ? 'Chaque copie est relue et comparée. Les originaux vérifiés iront à la corbeille.' : 'Les originaux restent en place.'),
    h('div', { class: 'xfer fill' }, from, to),
    h('div', { class: 'settings' }, h('label', { class: 'row' }, h('span', { class: 'dim' }, 'Si le nom existe déjà'), select([['rename', 'Garder les deux'], ['skip', 'Ignorer'], ['replace', 'Remplacer, l’ancien à la corbeille']], S.conflict, (v) => { S.conflict = v; }, 'Conflits')),
      !S.move && h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: S.verify, onchange: (e) => { S.verify = e.target.checked; } }), 'Relire et comparer chaque copie')),
    h('div', { class: 'status' + (short ? ' warn' : '') }, short ? `Il manque ${size(sum - vol.free)} sur la destination.` : !S.items.length ? 'Ajoute ce que tu veux transférer.' : !S.dest ? 'Choisis une destination.' : vol ? `Il restera ${size(vol.free - sum)} sur la destination.` : ''));
}
const volumeOf = (p) => ctx.state.volumes.filter((v) => p === v.path || under(p, v.path)).sort((a, b) => b.path.length - a.path.length)[0];
async function addDest([p]) {
  if (!p) return;
  if (!await api.isDir(p)) return toast('La destination doit être un dossier');
  if (!ctx.state.volumes.some((v) => !v.boot && v.path === p) && !S.custom.includes(p)) S.custom.push(p);
  S.dest = p; redraw();
}

async function start() {
  S.step = 'run'; S.prog = null; S.began = Date.now(); redraw();
  try {
    S.result = await api.xferStart({ sources: S.items.map((i) => i.path), dest: S.dest, move: S.move, verify: S.verify, conflict: S.conflict });
    S.took = (Date.now() - S.began) / 1000;
    S.step = 'done';
    ctx.changed();
    if (!S.result.cancelled && !S.result.errors.length) S.items = [];
  } catch (e) { S.step = 'setup'; toast('Le transfert a échoué : ' + errorText(e)); }
  await ctx.refresh(); redraw();
}
function running(el) {
  el.classList.add('working');
  Object.assign(ui, { sub: h('p', { class: 'dim num' }), steps: steps(['Préparation', S.verify || S.move ? 'Copie et vérification' : 'Copie']), cur: h('div', { style: 'height:19px;align-self:stretch' }), pause: h('button', { class: 'btn', onclick: () => api.xferControl(S.prog?.paused ? 'resume' : 'pause') }) });
  el.append(h('h1', null, S.move ? 'Déplacement' : 'Copie'), ui.sub, ui.steps.el, h('div', { class: 'fill' }), ui.cur,
    h('div', { class: 'row' }, ui.pause, h('button', { class: 'btn', onclick: async () => { if (await ask({ title: 'Arrêter le transfert ?', text: 'Les fichiers déjà copiés restent sur la destination. Aucun original non vérifié n’est supprimé.', ok: 'Arrêter', cancel: 'Continuer', danger: true })) api.xferControl('cancel'); } }, 'Annuler')));
  progress(S.prog || { phase: 'prepare', work: 0, doneWork: 0, files: 0, doneFiles: 0, bytes: 0, copied: 0, speed: 0, current: '' });
}
export function progress(p) {
  if (p.task === 'measure' || S.step !== 'run') return;
  const flip = S.prog?.paused !== p.paused;
  S.prog = p;
  if (flip) ctx.plate();
  if (!ui.sub) return;
  ui.sub.textContent = p.phase === 'prepare' ? 'Lecture de la liste des fichiers' : p.paused ? `En pause, ${size(p.copied)} sur ${size(p.bytes)}` : `${size(p.copied)} sur ${size(p.bytes)}` + (p.speed ? ` à ${size(p.speed)}/s` : '') + (p.eta != null ? `, reste ${duration(p.eta)}` : '');
  ui.steps.set(p.phase === 'prepare' ? 0 : p.phase === 'done' ? 2 : 1, ['', p.files && `${num(p.doneFiles)} sur ${count(p.files, 'fichier')}`]);
  fill(ui.pause, p.paused ? 'Reprendre' : 'Pause');
  ui.cur.replaceChildren(pathEl(p.current));
}
function done(el) {
  const r = S.result;
  const checked = (S.verify || S.move) && r.bytes > 0;
  el.classList.add('working');
  el.append(h('h1', null, r.cancelled ? 'Transfert arrêté' : r.errors.length ? 'Terminé, avec des erreurs' : (S.move ? 'Déplacé' : 'Copié') + (checked ? ' et vérifié' : '')),
    h('p', { style: 'font-size:17px' }, good() ? (checked ? 'Chaque copie est identique à l’original.' : 'Tout est arrivé à destination.') : 'Les originaux concernés sont restés en place. Tu peux reprendre : ce qui est déjà copié sera reconnu.'),
    h('p', { class: 'dim num' }, [count(r.copied, 'élément'), r.bytes && size(r.bytes), r.skipped && count(r.skipped, 'déjà présent ou ignoré', 'déjà présents ou ignorés'), r.errors.length && count(r.errors.length, 'erreur')].filter(Boolean).join(', ') + ` en ${duration(S.took)}`),
    h('div', { class: 'fill' }), h('div', { class: 'row' }, r.errors.length > 0 && h('button', { class: 'btn', onclick: () => showFailures('Détail des erreurs', r.errors) }, 'Voir les erreurs'), h('button', { class: 'btn', onclick: () => api.reveal(r.dest) }, 'Afficher la destination')));
}
