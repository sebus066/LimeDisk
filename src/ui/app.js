import { api, h, icon, size, capacity, setHome, fill, count, COMPUTER } from './util.js';
import * as duplicates from './views/duplicates.js';
import * as cleanup from './views/cleanup.js';
import * as space from './views/space.js';
import * as transfer from './views/transfer.js';

const home = { title: 'Disques', render: renderHome, value: () => count(state.volumes.length, 'disque connecté', 'disques connectés'), action: homeAction };
const VIEWS = { home, duplicates, cleanup, space, transfer };
const $ = (id) => document.getElementById(id);
export const state = { volumes: [], places: [], view: 'home', access: true };

export const ctx = {
  state, go, plate,
  async refresh() { state.volumes = await api.volumes(); ctx.update('home'); },
  /** À appeler quand l'état d'une vue change : redessine la vue si elle est à l'écran, et la plaque. */
  update(view) { if (view === state.view || state.view === 'home') go(state.view); else plate(); },
  changed: () => space.markStale(),
};

export function go(view) {
  if (view !== state.view) $('toasts').replaceChildren();
  state.view = view;
  $('tip').hidden = true;
  $('main').replaceChildren(VIEWS[view].render(ctx));
  plate();
}

/* ---- La plaque : rosace, sections, action ---- */
{
  let d = '';
  for (let i = 0; i <= 4600; i++) {
    const t = (i / 4600) * 23 * 2 * Math.PI;
    const r = 118 * (0.81 + 0.19 * Math.cos((t * 60) / 23));
    d += `${i ? 'L' : 'M'}${(r * Math.sin(t)).toFixed(2)} ${(-r * Math.cos(t)).toFixed(2)}`;
  }
  for (const p of document.querySelectorAll('#rosette path')) p.setAttribute('d', d + 'Z');
}
const cut = document.querySelector('#rosette .cut');
/** Le travail de la vue affichée passe d'abord, sinon celui qui tourne ailleurs. */
const work = () => VIEWS[state.view].work?.() || Object.values(VIEWS).map((v) => v.work?.()).find((w) => w && !w.done);
function rosette() {
  const w = work();
  const f = w ? (w.done ? 1 : w.fraction ?? 0) : 0;
  cut.style.visibility = f > 0 ? 'visible' : 'hidden';
  cut.style.strokeDashoffset = 1 - f;
  const c = VIEWS[state.view].center?.();
  const el = !w ? (c ? [h('span', { class: 'sum' }, c[0]), h('small', null, c[1])] : ['LimeDisk']) : w.done ? [icon('check')] : w.fraction == null ? [h('div', { class: 'spin' })] : [h('span', { class: 'pct' }, Math.floor(w.fraction * 100) + ' %')];
  const key = !w ? (c || ['']).join() : w.done ? 'ok' : w.fraction == null ? '…' : String(Math.floor(w.fraction * 100));
  if ($('center').dataset.key !== key) { $('center').dataset.key = key; $('center').replaceChildren(...el); }
}
function plate() {
  rosette();
  const nav = $('nav');
  const had = nav.contains(document.activeElement);
  fill(nav, Object.entries(VIEWS).map(([k, v]) => h('button', { class: 'line', 'aria-current': k === state.view ? 'page' : null, onclick: () => go(k) }, h('span', null, v.title), h('b', null, v.value()))));
  if (had) nav.querySelector('[aria-current]').focus();
  const a = VIEWS[state.view].action?.();
  const b = $('act');
  b.hidden = !a;
  if (a) { b.textContent = a.label; b.disabled = !!a.disabled; b.onclick = a.run; }
}

/* ---- Accueil ---- */
function homeAction() {
  const busy = duplicates.work() || cleanup.work();
  if (busy) return null;
  return { label: 'Tout analyser', disabled: !state.places.length, run: () => { duplicates.setRoot({ path: state.places.find((p) => p.key === 'home').path }); duplicates.start(ctx); cleanup.start(ctx); } };
}
function renderHome() {
  const gains = [['duplicates', 'Doublons', duplicates.summary(), 'Fichiers au contenu strictement identique'], ['cleanup', 'Nettoyage', cleanup.summary(), 'Caches, journaux, installeurs, anciens téléchargements']];
  return h('div', { class: 'view' }, h('header', { class: 'head' }, h('h1', null, 'Que veux-tu alléger ?')),
    !state.access && h('div', { class: 'notice' }, icon('lock'), h('div', { class: 'grow' }, 'Sans l’accès complet au disque, macOS masque certains dossiers. Active LimeDisk dans la liste, puis relance l’app.'), h('button', { class: 'btn', onclick: () => api.openAccess() }, 'Ouvrir les réglages')),
    h('div', { class: 'scroll fill' },
      state.volumes.map((v) => h('article', { class: 'card', style: 'padding-top:13px;padding-bottom:13px' }, h('div', { class: 'th' }, icon(v.network ? 'network' : 'disk')),
        h('div', { class: 'grow' }, h('div', { class: 'row', style: 'display:flex' }, h('b', { class: 'trunc' }, v.name), h('span', { class: 'dim small grow trunc' }, [v.format, v.network && 'réseau', v.readOnly && 'lecture seule'].filter(Boolean).join(', ')), h('span', { class: 'num' }, size(v.free) + ' libres'), h('span', { class: 'dim num small' }, 'sur ' + size(v.total))), capacity(v)),
        h('div', { class: 'row', style: 'gap:6px' }, h('button', { class: 'btn', onclick: () => { go('space'); space.start(ctx, v.path); } }, 'Analyser'),
          h('button', { class: 'btn', disabled: v.readOnly, onclick: () => { transfer.setDest(v.boot ? state.places.find((p) => p.key === 'home').path : v.path, v.boot); go('transfer'); } }, 'Y transférer')))),
      h('h3', null, 'À récupérer'),
      gains.map(([k, t, s, d]) => h('button', { class: 'card', onclick: () => go(k) }, h('div', { class: 'th' }, icon(k)), h('div', { class: 'grow' }, h('b', null, t), h('span', { class: 'dim trunc' }, d)),
        h('div', { class: 'right' }, VIEWS[k].work() ? h('span', { class: 'link' }, 'Analyse en cours…') : s == null ? h('span', { class: 'dim' }, 'Pas encore analysé') : h('b', null, s ? size(s) : 'Rien')), icon('chev')))),
    h('div', { class: 'status' }, `Tout reste sur ton ${COMPUTER}. Rien n’est supprimé sans ton accord.`));
}

api.onProgress((p) => { VIEWS[p.task === 'measure' ? 'transfer' : p.task]?.progress?.(p); rosette(); });
api.onGo((v) => go(v));
// Un fichier lâché hors d'une zone de dépôt ne doit pas remplacer la page.
for (const t of ['dragover', 'drop']) document.addEventListener(t, (e) => e.preventDefault());
let last = 0;
window.addEventListener('focus', async () => { if (Date.now() - last < 4000) return; last = Date.now(); state.access = await api.fullAccess(); state.volumes = await api.volumes(); plate(); });

[state.places, state.access] = await Promise.all([api.places(), api.fullAccess()]);
setHome(state.places.find((p) => p.key === 'home').path);
state.volumes = await api.volumes();
go('home');
