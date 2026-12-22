'use strict';
// node scripts/package.js [mac|windows]   (les deux par défaut)
// Mac : dist/LimeDisk_<version>_mac_<arm64|x64>.zip, et .dmg depuis un Mac. Windows : …_x64-setup.exe et …_windows_x64.zip.
const { packager } = require('@electron/packager');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const out = path.join(root, 'dist');
const { version } = require('../package.json');
const run = (c, a, o) => execFileSync(c, a, { stdio: ['ignore', 'ignore', 'inherit'], ...o });
const mac = process.platform === 'darwin';
const common = {
  dir: root, out, overwrite: true, quiet: true, asar: false, prune: true, appCopyright: 'sebus066',
  ignore: [/^\/(dist|test|scripts|build|docs|\.github|\.git)($|\/)/, /^\/(\.gitignore|README\.md|package-lock\.json)$/],
};

async function windows() {
  const [d] = await packager({ ...common, platform: 'win32', arch: 'x64', icon: path.join(root, 'build/icon.ico'), win32metadata: { CompanyName: 'sebus066', FileDescription: 'LimeDisk', ProductName: 'LimeDisk' } });
  const name = path.join(out, `LimeDisk_${version}`);
  run('makensis', ['-V2', `-DVERSION=${version}`, `-DSRC=${d}`, `-DICON=${path.join(root, 'build/icon.ico')}`, `-DOUT=${name}_x64-setup.exe`, path.join(root, 'build/installeur.nsi')]);
  fs.rmSync(name + '_windows_x64.zip', { force: true });
  run('zip', ['-qr', name + '_windows_x64.zip', path.basename(d)], { cwd: out });
  console.log(name + '_x64-setup.exe');
}

async function apple() {
  const dirs = await packager({
    ...common, platform: 'darwin', arch: ['arm64', 'x64'], icon: path.join(root, 'build/icon.icns'),
    appBundleId: 'fr.sebus066.limedisk', appCategoryType: 'public.app-category.utilities', darwinDarkModeSupport: true,
    extendInfo: {
      CFBundleDevelopmentRegion: 'fr', CFBundleLocalizations: ['fr'],
      NSDesktopFolderUsageDescription: 'LimeDisk analyse ce dossier pour y trouver les doublons et les gros fichiers.',
      NSDocumentsFolderUsageDescription: 'LimeDisk analyse ce dossier pour y trouver les doublons et les gros fichiers.',
      NSDownloadsFolderUsageDescription: 'LimeDisk analyse ce dossier pour y trouver les doublons et les fichiers à nettoyer.',
      NSRemovableVolumesUsageDescription: 'LimeDisk analyse ce disque et y transfère les fichiers que tu choisis.',
      NSNetworkVolumesUsageDescription: 'LimeDisk analyse ce disque réseau et y transfère les fichiers que tu choisis.',
      NSAppleEventsUsageDescription: 'LimeDisk demande au Finder de vider la corbeille quand tu le demandes.',
    },
  });
  for (const d of dirs) {
    const app = path.join(d, 'LimeDisk.app');
    // Signature locale (« ad hoc ») : indispensable pour s'exécuter sur Apple Silicon.
    if (mac) { run('codesign', ['--force', '--deep', '--sign', '-', app]); run('codesign', ['--verify', '--deep', '--strict', app]); } else run(process.env.RCODESIGN || 'rcodesign', ['sign', app], { stdio: 'ignore' });
    const name = path.join(out, `LimeDisk_${version}_mac_${d.endsWith('arm64') ? 'arm64' : 'x64'}`);
    for (const e of ['.zip', '.dmg']) fs.rmSync(name + e, { force: true });
    if (mac) {
      run('ditto', ['-c', '-k', '--keepParent', app, name + '.zip']);
      const stage = fs.mkdtempSync(path.join(out, 'dmg-'));
      run('ditto', [app, path.join(stage, 'LimeDisk.app')]);
      fs.symlinkSync('/Applications', path.join(stage, 'Applications'));
      // hdiutil répond parfois « Resource busy » sans raison durable, surtout sur les machines de GitHub.
      for (let i = 1; ; i++) {
        try { run('hdiutil', ['create', '-volname', 'LimeDisk', '-srcfolder', stage, '-ov', '-format', 'UDZO', name + '.dmg']); break; } catch (e) {
          if (i === 5) throw e;
          await new Promise((ok) => setTimeout(ok, i * 3000));
        }
      }
      fs.rmSync(stage, { recursive: true, force: true });
    } else run('zip', ['-qry', name + '.zip', 'LimeDisk.app'], { cwd: d });
    console.log(name + '.zip');
  }
}

const which = process.argv[2];
Promise.all([which !== 'windows' && apple(), which !== 'mac' && windows()]).catch((e) => { console.error(e); process.exit(1); });
