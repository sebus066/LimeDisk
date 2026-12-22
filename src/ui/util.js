export const api = window.limedisk;
export const SEP = api.win ? '\\' : '/';
/** Mots propres au système. */
export const FILES = api.win ? 'l’Explorateur' : 'le Finder';
export const COMPUTER = api.win ? 'PC' : 'Mac';
if (api.win) document.documentElement.classList.add('win');

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (['checked', 'indeterminate', 'value', 'disabled', 'open'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return el;
}

const P = {
  home: 'M4 11 12 4l8 7M6 9.5V20h12V9.5', duplicates: 'M8 8h12v12H8zM16 8V4H4v12h4',
  cleanup: 'M13 3l-2 9M7 12h9l2 9H5zM9.5 21v-4M13.5 21v-4', space: 'M4 4h16v16H4zM12 4v16M12 11h8M4 14h8', transfer: 'M4 8h14M14 4l4 4-4 4M20 16H6M10 12l-4 4 4 4',
  network: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  disk: 'M4 14 7 5h10l3 9v5H4zM4 14h16M16.5 16.5h.01', folder: 'M3 6.5h6l2 2.5h10v10H3z', image: 'M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9h.01', video: 'M3 6h12v12H3zM15 11l6-3.5v9L15 13',
  audio: 'M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z', document: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  archive: 'M4 8h16v12H4zM3 4h18v4H3zM10 12h4', app: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9', other: 'M6 3h8l4 4v14H6zM14 3v4h4',
  phone: 'M7 3h10v18H7zM11 18h2', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5', chev: 'M9 6l6 6-6 6', search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l4 4', check: 'M5 12.5l4.5 4.5L19 7.5', plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18', eye: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z', lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3', arrow: 'M4 12h16M14 6l6 6-6 6', pause: 'M8 5v14M16 5v14', play: 'M7 5l12 7-12 7z', wand: 'M5 19L15 9M17 3v4M15 5h4M20 11v3M18.5 12.5h3',
};
export function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'icon'); s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', P[name] || P.other); s.append(p);
  return s;
}
export const fill = (el, kids) => el.replaceChildren(...[kids].flat(Infinity).filter((x) => x != null && x !== false));
export const KIND = { image: 'Images', video: 'Vidéos', audio: 'Audio', document: 'Documents', archive: 'Archives', app: 'Apps et code', other: 'Autres' };

const n0 = new Intl.NumberFormat('fr-FR');
export const num = (n) => n0.format(Math.round(n));
export function size(b) {
  if (b < 1000) return `${Math.max(0, Math.round(b))} o`;
  const u = ['Ko', 'Mo', 'Go', 'To'];
  let i = -1;
  do { b /= 1000; i++; } while (b >= 999.5 && i < 3);
  return new Intl.NumberFormat('fr-FR', { maximumFractionDigits: i === 0 || b >= 100 ? 0 : i === 1 ? 1 : 2 }).format(b) + ' ' + u[i];
}
const dt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
export const date = (ms) => dt.format(ms);
export const count = (n, one, many = one + 's') => `${num(n)} ${n < 2 ? one : many}`;
export function duration(s) {
  if (s < 60) return `${Math.max(1, Math.round(s))} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`;
}
let homeDir = '';
export const setHome = (p) => { homeDir = p; };
export const tilde = (p) => (homeDir && (p === homeDir || under(p, homeDir)) ? '~' + p.slice(homeDir.length) : p);
export const base = (p) => p.split(SEP).filter(Boolean).pop() || '/';
export const parent = (p) => { const d = p.slice(0, p.lastIndexOf(SEP)); return !d ? '/' : /^[A-Z]:$/i.test(d) ? d + SEP : d; };
export const under = (p, dir) => p.startsWith(dir.endsWith(SEP) ? dir : dir + SEP);
export const depth = (p) => p.split(SEP).length;
// La fin du chemin reste visible ; la marque LRM évite que le « / » initial change de côté.
export const pathEl = (p) => h('div', { class: 'path', title: p }, '\u200e' + tilde(p));

const thumbs = new Map();
export function thumb(file, px, cls = 'th') {
  const el = h('div', { class: `${cls} k-${file.kind || 'other'}` }, icon(file.kind || 'other'));
  const key = px + file.path;
  if (!thumbs.has(key)) {
    if (thumbs.size > 600) thumbs.delete(thumbs.keys().next().value);
    thumbs.set(key, api.thumb({ path: file.path, size: px }));
  }
  thumbs.get(key).then((src) => { if (src) { el.replaceChildren(h('img', { src, alt: '' })); el.classList.add('pic'); } });
  return el;
}

export function toast(text, action) {
  const t = h('div', { class: 'toast' }, h('span', { class: 'grow' }, text), action && h('button', { class: 'link', onclick: () => { action.run(); t.remove(); } }, action.label));
  document.getElementById('toasts').replaceChildren(t);
  setTimeout(() => t.remove(), action ? 9000 : 5000);
}
export const errorText = (e) => String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

export function ask({ title, text, body, ok = 'Continuer', cancel = 'Annuler', danger }) {
  const d = document.getElementById('dlg');
  if (d.open) d.close();
  return new Promise((res) => {
    d.replaceChildren(h('form', { method: 'dialog' }, h('h1', null, title), text && h('p', { class: 'dim' }, text), body,
      h('div', { class: 'acts' }, cancel && h('button', { class: 'btn', value: 'no' }, cancel), h('button', { class: 'btn ' + (danger ? 'danger' : 'main'), value: 'ok', autofocus: true }, ok))));
    d.returnValue = '';
    d.addEventListener('close', () => res(d.returnValue === 'ok'), { once: true });
    d.showModal();
  });
}
/** Bilan honnête d'une opération : ce qui n'a pas marché reste affiché, avec la raison. */
export function showFailures(title, failed) {
  return ask({ title, text: count(failed.length, 'élément n’a pas été traité', 'éléments n’ont pas été traités') + '. Ils sont restés à leur place.', cancel: null, ok: 'Fermer',
    body: h('div', { class: 'fails scroll' }, failed.slice(0, 200).map((f) => h('div', { class: 'card' }, h('div', { class: 'grow' }, h('div', { class: 'trunc' }, base(f.path)), h('div', { class: 'small dim' }, f.reason))))) });
}

export function popMenu(anchor, items) {
  const m = h('div', { class: 'menu', popover: 'auto' }, items.map((i) => h('button', { onclick: () => { m.hidePopover(); i.run(); } }, i.label)));
  document.body.append(m);
  m.addEventListener('toggle', (e) => { if (e.newState === 'closed') m.remove(); });
  m.showPopover();
  const r = anchor.getBoundingClientRect();
  m.style.left = Math.min(r.left, innerWidth - m.offsetWidth - 10) + 'px';
  m.style.top = (r.bottom + 6 + m.offsetHeight > innerHeight ? r.top - m.offsetHeight - 6 : r.bottom + 6) + 'px';
  m.querySelector('button').focus();
}

export function onDrop(el, fn) {
  let depth = 0;
  el.addEventListener('dragenter', (e) => { e.preventDefault(); depth++; el.classList.add('over'); });
  el.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; el.classList.remove('over'); } });
  el.addEventListener('dragover', (e) => e.preventDefault());
  el.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; el.classList.remove('over'); fn([...e.dataTransfer.files].map((f) => api.pathOf(f)).filter(Boolean)); });
}
export function seg(options, value, onchange, label) {
  const el = h('div', { class: 'tabs', role: 'group', 'aria-label': label }, options.map(([v, t]) => h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: (e) => {
    for (const b of el.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
    onchange(v);
  } }, t)));
  return el;
}
export const select = (options, value, onchange, label) => h('select', { 'aria-label': label, onchange: (e) => onchange(e.target.value) }, options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t)));
export const capacity = (v, add = 0) => {
  const full = (v.used + add) / v.total;
  return h('div', { class: 'cap', role: 'img', 'aria-label': `${Math.round((v.used / v.total) * 100)} % utilisé` },
    h('i', { class: full > 0.92 ? 'low' : '', style: `width:${(v.used / v.total) * 100}%` }), add > 0 && h('i', { class: 'add', style: `width:${Math.min(add / v.total, 1 - v.used / v.total) * 100}%` }));
};

/** Les étapes d'un travail : faites, en cours, à venir. Renvoie la liste et sa mise à jour. */
export function steps(names) {
  const li = names.map((n) => { const dot = h('span', { class: 'dot' }); const v = h('span'); return { el: h('li', null, dot, h('span', null, n), v), dot, v }; });
  const set = (at, values = []) => li.forEach((x, i) => { x.el.className = i < at ? 'was' : i === at ? 'now-step' : ''; x.dot.className = 'dot' + (i < at ? ' on' : i === at ? ' now' : ''); x.v.textContent = values[i] || ''; });
  return { el: h('ul', { class: 'steps' }, li.map((x) => x.el)), set };
}
