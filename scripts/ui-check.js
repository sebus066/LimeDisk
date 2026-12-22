'use strict';
// Parcours complet de l'interface dans Electron : node scripts/ui-check.js <dossier-démo> <captures>
const { _electron } = require('playwright-core');
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const [, , home, shots, exe] = process.argv.map((a, i) => (i > 1 ? path.resolve(a) : a));
const dest = fs.mkdtempSync('/dev/shm/limedisk-dest-');
const bin = fs.mkdtempSync(path.join(home, '..', 'bin-'));
(async () => {
  fs.mkdirSync(shots, { recursive: true });
  fs.mkdirSync(home + '/.config', { recursive: true });
  fs.writeFileSync(home + '/.config/user-dirs.dirs', 'XDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_DOCUMENTS_DIR="$HOME/Documents"\nXDG_DOWNLOAD_DIR="$HOME/Downloads"\nXDG_PICTURES_DIR="$HOME/Pictures"\nXDG_VIDEOS_DIR="$HOME/Videos"\nXDG_MUSIC_DIR="$HOME/Music"\n');
  const app = await _electron.launch({ ...(exe ? { executablePath: exe } : {}), args: ['--no-sandbox', '--force-device-scale-factor=2', ...(exe ? [] : [path.join(__dirname, '..')])], env: { ...process.env, HOME: home, XDG_CONFIG_HOME: home + '/.config' } });
  // Seuls les disques, la corbeille et le sélecteur de fichiers sont simulés ; les moteurs sont les vrais.
  await app.evaluate(({ ipcMain, shell, dialog }, { dest, bin }) => {
    const fs = process.mainModule.require('fs');
    ipcMain.removeHandler('volumes');
    ipcMain.handle('volumes', () => [
      { path: '/', name: 'Macintosh HD', total: 994e9, free: 118e9, used: 876e9, boot: true, format: 'APFS' },
      { path: dest, name: 'Archives', total: 2e12, free: 1.32e12, used: 0.68e12, format: 'APFS' },
      { path: '/Volumes/Studio', name: 'Studio', total: 4e12, free: 0.21e12, used: 3.79e12, format: 'ExFAT' }]);
    let n = 0;
    shell.trashItem = async (p) => { fs.cpSync(p, `${bin}/${n++}`, { recursive: true }); fs.rmSync(p, { recursive: true }); };
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: globalThis.pick });
  }, { dest, bin });
  const w = await app.firstWindow();
  const errors = [];
  w.on('pageerror', (e) => errors.push(e.message)); w.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await w.reload(); await w.waitForSelector('article.card');
  const theme = (t) => w.emulateMedia({ colorScheme: t });
  const shot = async (n) => { await w.waitForTimeout(350); await w.screenshot({ path: `${shots}/${n}.png` }); };
  const nav = (t) => w.locator('#nav button', { hasText: t }).click();
  const btn = (t) => w.locator('#main').getByRole('button', { name: t, exact: true });
  const act = w.locator('#act');
  const yes = (t) => w.locator('#dlg').getByText(t, { exact: true }).click();
  await theme('light'); await shot('01-disques');

  await nav('Doublons');
  await w.locator('.card', { hasText: 'Dossier personnel' }).click(); await shot('02-doublons-choix');
  await act.click(); await w.waitForSelector('.steps'); await w.waitForTimeout(120); await w.screenshot({ path: `${shots}/03-doublons-analyse.png` });
  await w.waitForSelector('.vlist .card', { timeout: 60000 });
  assert.equal(await w.locator('.vlist .card').count(), 10);
  await btn('Choisir pour moi').click(); await w.getByText('Garder le plus récent').click();
  await w.locator('.vlist .card', { hasText: 'Lac' }).click();
  await w.evaluate(() => document.getElementById('toasts').replaceChildren()); await shot('04-doublons');
  assert.equal(await w.locator('.copy input:disabled').count(), 1);
  await act.click(); await shot('05-confirmation'); await yes('Mettre à la corbeille'); await w.waitForSelector('h1:text("Aucun doublon")');
  assert.equal(fs.readdirSync(bin).length, 14);

  await nav('Nettoyage'); await shot('06-nettoyage-avant'); await act.click(); await w.waitForSelector('details'); await w.locator('summary').first().click(); await shot('07-nettoyage');
  await act.click(); await yes('Mettre à la corbeille'); await w.waitForSelector('text=mis à la corbeille');
  assert.ok(fs.existsSync(home + '/Library/Caches/com.apple.Safari')); assert.ok(!fs.existsSync(home + '/Library/Caches/pip'));
  assert.ok(fs.existsSync(home + '/Downloads/Vieux projet.zip'));

  await nav('Espace disque'); await w.locator('.card', { hasText: 'Dossier personnel' }).click(); await w.waitForSelector('.tile'); await w.mouse.move(5, 5); await shot('08-espace');
  await w.locator('.map > .tile').first().click(); await w.waitForFunction(() => document.querySelectorAll('.crumbs button').length === 2);
  await w.locator('.files input').first().check(); await btn('Transférer…').click(); await w.waitForSelector('.zone .card');

  await app.evaluate((_e, p) => { globalThis.pick = [p + '/Pictures', p + '/Documents']; }, home);
  await btn('Ajouter').click(); await w.waitForFunction(() => /fichiers/.test(document.querySelector('.zone header').textContent));
  await w.locator('.zone .card', { hasText: 'Archives' }).click(); await btn('Déplacer').click(); await shot('09-transfert');
  await act.click(); await w.waitForSelector('.pct'); await w.waitForTimeout(250);
  await btn('Pause').click(); await w.waitForSelector('text=Reprendre'); await shot('10-transfert-pause');
  await btn('Reprendre').click(); await w.waitForSelector('h1:text("Déplacé et vérifié")', { timeout: 60000 }); await shot('11-transfert-fini');
  assert.ok(fs.existsSync(dest + '/Documents/Notes/note 3.pdf')); assert.ok(!fs.existsSync(home + '/Documents'));

  await theme('dark'); await nav('Disques'); await shot('12-sombre-disques'); await nav('Espace disque'); await shot('13-sombre-espace');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 660)); await nav('Transfert'); await act.click(); await shot('14-petite-fenetre');
  await nav('Disques'); await act.click(); await w.waitForFunction(() => !/en cours|À analyser/.test(document.querySelector('#nav').children[1].textContent + document.querySelector('#nav').children[2].textContent), null, { timeout: 60000 }); await shot('15-tout-analyser');
  assert.deepEqual(errors, []);
  await app.close();
  console.log('Interface : tout est passé');
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(dest, { recursive: true, force: true }); setTimeout(() => process.exit(), 500); });
