'use strict';
// Essai de l'application empaquetée, avec la vraie corbeille et les vrais disques : node scripts/smoke.js <exécutable> <captures>
const { _electron } = require('playwright-core');
const assert = require('assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const [, , exe, shots] = process.argv;
const box = fs.realpathSync.native(fs.mkdtempSync(path.join(os.homedir(), 'limedisk-essai-')));
const at = (...p) => path.join(box, ...p);
const linux = process.platform === 'linux';
(async () => {
  fs.mkdirSync(shots, { recursive: true });
  for (const d of ['A', 'B', 'Vers']) fs.mkdirSync(at(d));
  const data = require('crypto').randomBytes(24e6);
  fs.writeFileSync(at('A', 'été.mov'), data); fs.writeFileSync(at('B', 'été copie.mov'), data); fs.writeFileSync(at('A', 'seul.txt'), 'seul');
  fs.utimesSync(at('A', 'été.mov'), 1.7e9, 1.7e9);
  const app = await _electron.launch({ executablePath: path.resolve(exe), args: linux ? ['--no-sandbox', path.join(__dirname, '..')] : [], timeout: 60000 });
  await app.evaluate(({ dialog, shell }, a) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: globalThis.pick }); if (a.linux) shell.trashItem = async (p) => process.mainModule.require('fs').rmSync(p, { recursive: true }); }, { linux });
  const pick = (...p) => app.evaluate((_e, v) => { globalThis.pick = v; }, p);
  const w = await app.firstWindow();
  const errors = [];
  w.on('pageerror', (e) => errors.push(e.message));
  await w.waitForSelector('article.card', { timeout: 60000 });
  const n = { i: 0 };
  const shot = async (name) => { await w.waitForTimeout(400); await w.screenshot({ path: path.join(shots, `${process.platform}-${++n.i}-${name}.png`) }); };
  const nav = (t) => w.locator('#nav button', { hasText: t }).click();
  const act = w.locator('#act');
  console.log('Disques :', (await w.locator('article.card').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ')).join(' | '));
  await shot('disques');

  await nav('Doublons'); await pick(box); await w.getByText('choisis-le').click(); await w.locator('.card[aria-pressed=true]').waitFor();
  await act.click(); await w.waitForSelector('.vlist .card'); assert.equal(await w.locator('.vlist .card').count(), 1);
  await w.getByRole('button', { name: 'Choisir pour moi' }).click(); await w.getByText('Garder le plus récent').click(); await shot('doublons');
  await act.click(); await w.locator('#dlg').getByText('Mettre à la corbeille', { exact: true }).click(); await w.waitForSelector('h1:text("Aucun doublon")', { timeout: 60000 });
  assert.ok(!fs.existsSync(at('A', 'été.mov')) && fs.existsSync(at('B', 'été copie.mov')));

  await nav('Nettoyage'); await act.click(); await w.waitForSelector('.sub', { timeout: 120000 }); await w.waitForFunction(() => /nettoyer/.test(document.querySelector('h1').textContent), null, { timeout: 120000 }); await shot('nettoyage');

  await nav('Espace disque'); await w.getByText('Un autre dossier…').click(); await w.waitForSelector('.tile'); await shot('espace');

  await nav('Transfert'); await pick(at('B')); await w.getByRole('button', { name: 'Choisir…' }).click(); await w.waitForSelector('.zone .card .num');
  await pick(at('Vers')); await w.getByRole('button', { name: 'Dossier…' }).click(); await w.waitForFunction(() => !document.querySelector('#act').disabled); await shot('transfert');
  await act.click(); await w.waitForSelector('h1:text("Copié et vérifié")', { timeout: 60000 }); await shot('fini');
  assert.ok(fs.readFileSync(at('Vers', 'B', 'été copie.mov')).equals(data));
  assert.deepEqual(errors, []);
  await app.close();
  console.log('Essai réussi sur', process.platform, os.release());
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => { fs.rmSync(box, { recursive: true, force: true }); setTimeout(() => process.exit(), 500); });
