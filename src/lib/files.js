'use strict';
// Règles communes aux moteurs : ce qu'on parcourt, ce qu'on ne touche jamais.
const fs = require('fs');
const path = require('path');

const PACKAGE_EXT = new Set(['.app', '.photoslibrary', '.photolibrary', '.musiclibrary', '.tvlibrary', '.imovielibrary',
  '.fcpbundle', '.logicx', '.band', '.bundle', '.framework', '.plugin', '.kext', '.xcodeproj', '.xcworkspace',
  '.xcarchive', '.sparsebundle', '.pkg', '.rtfd', '.lrdata', '.lrlibrary', '.aplibrary', '.backupbundle',
  '.migratedphotolibrary', '.theater', '.lrcat-data', '.cocatalog', '.scriv', '.pages', '.numbers', '.key', '.textbundle', '.graffle', '.oo3', '.mindnode',
  '.dtbase2', '.dtsparse', '.playground', '.dsym', '.component', '.vst', '.vst3', '.saver', '.prefpane', '.vmwarevm', '.pvm', '.utm']);

const SYSTEM_DIRS = ['/System', '/Volumes', '/Library', '/private', '/usr', '/bin', '/sbin', '/dev', '/cores', '/opt',
  '/etc', '/var', '/tmp', '/Network', '/net', '/home', '/proc', '/sys', '/run', '/boot', '/lib', '/lib64'];

const WIN = process.platform === 'win32';
/** Dossiers jamais proposés à la suppression. Windows ne distingue pas les majuscules. */
function protectedDirs(home, env = process.env) {
  if (!WIN) return [...SYSTEM_DIRS, path.join(home, 'Library'), path.join(home, '.Trash')];
  const drive = (env.SystemDrive || 'C:') + '\\';
  return [env.SystemRoot || drive + 'Windows', env.ProgramFiles, env['ProgramFiles(x86)'], env.ProgramW6432, env.ProgramData, path.join(home, 'AppData'), drive + 'Recovery', drive + 'PerfLogs'].filter(Boolean);
}
const norm = (p) => (WIN ? p.toLowerCase() : p);
// Présents sur chaque lecteur Windows, ou remplis de fichiers identiques dont les programmes ont besoin.
const SKIP_NAMES = new Set(['node_modules', '.git', '.trashes', ...(WIN ? ['$recycle.bin', 'system volume information', 'windowsapps', 'steamapps', 'epic games', 'xboxgames'] : [])]);
const SKIP_EXT = new Set(WIN ? ['.dll', '.sys', '.ocx', '.drv', '.mui', '.pyd'] : []);

const KINDS = {
  image: 'jpg jpeg png gif heic heif webp tif tiff bmp raw cr2 cr3 nef arw dng raf orf rw2 psd svg ai avif photoslibrary lrdata',
  video: 'mp4 mov m4v mkv avi wmv webm mpg mpeg mts m2ts 3gp prores imovielibrary fcpbundle tvlibrary',
  audio: 'mp3 m4a aac wav aif aiff flac ogg opus wma caf logicx band musiclibrary',
  document: 'pdf doc docx xls xlsx ppt pptx pages numbers key txt rtf rtfd md csv epub odt ods odp indd',
  archive: 'zip rar 7z tar gz tgz bz2 xz zst dmg iso pkg xip sparseimage sparsebundle msi cab',
  app: 'app framework bundle dylib so a o exe dll kext plugin ipa jar js ts py swift c h cpp java go rs json html css wasm',
};
const KIND_OF = new Map();
for (const [k, list] of Object.entries(KINDS)) for (const e of list.split(' ')) KIND_OF.set('.' + e, k);

const extOf = (name) => path.extname(name).toLowerCase();
const kindOf = (name) => KIND_OF.get(extOf(name)) || 'other';
const isPackage = (name) => PACKAGE_EXT.has(extOf(name));

// Fichier iCloud non téléchargé : une taille, mais aucun bloc sur le disque.
// Le lire déclencherait un téléchargement, donc on ne le lit pas.
// Même principe pour OneDrive ; NTFS range les très petits fichiers sans bloc, d'où le seuil.
const isDataless = (st, platform = process.platform) => st.blocks === 0 && ((platform === 'darwin' && st.size > 0) || (platform === 'win32' && st.size > 4096));

/** Place occupée. NTFS annonce zéro bloc pour les très petits fichiers, qui existent pourtant. */
const diskSize = (st, platform = process.platform) => st.blocks * 512 || (platform === 'win32' && st.size <= 4096 ? st.size : 0);

// Sous Windows, l'identifiant d'un fichier dépasse la précision d'un nombre : il faut un BigInt.
const fileId = (p, st) => { const s = WIN ? fs.lstatSync(p, { bigint: true }) : st; return s.dev + ':' + s.ino; };

const isInside = (child, parent) => {
  const r = path.relative(parent, child);
  return r === '' || (!r.startsWith('..' + path.sep) && r !== '..' && !path.isAbsolute(r));
};

function throttle(fn, ms = 90) {
  let last = 0;
  return (...a) => { const n = Date.now(); if (n - last >= ms) { last = n; fn(...a); } };
}

function readDir(dir, onError) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { onError?.(dir, e); return []; }
}

const REASONS = {
  EACCES: 'Accès refusé', EPERM: 'Accès refusé par le système', ENOENT: 'Fichier introuvable', ENOSPC: 'Espace disque insuffisant',
  EROFS: 'Disque en lecture seule', EFBIG: 'Fichier trop gros pour le format de ce disque', EIO: 'Erreur de lecture ou d’écriture du disque',
  ENXIO: 'Disque déconnecté', EEXIST: 'Un élément porte déjà ce nom', ENAMETOOLONG: 'Nom trop long pour ce disque', EBUSY: 'Fichier en cours d’utilisation',
};
const reason = (e) => REASONS[e?.code] || (/trash|recycle|abort/i.test(e?.message || '') && 'Ce disque n’a pas de corbeille, ou l’accès est refusé') || e?.message || String(e);

module.exports = { diskSize, WIN, protectedDirs, norm, SKIP_NAMES, SKIP_EXT, fileId, extOf, kindOf, isPackage, isDataless, isInside, throttle, readDir, reason };
