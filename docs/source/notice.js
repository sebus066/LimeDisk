'use strict';
// Fabrique docs/banniere.png et docs/Notice-LimeDisk.pdf : node docs/source/notice.js
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright-core');
const path = require('path');
const url = (f) => 'file://' + path.join(__dirname, f);
(async () => {
  const b = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
  const p = await b.newPage({ viewport: { width: 1280, height: 440 }, deviceScaleFactor: 2 });
  await p.goto(url('banniere.html')); await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: path.join(__dirname, '../banniere.png') });
  await p.setViewportSize({ width: 794, height: 1123 });
  await p.goto(url('notice.html')); await p.evaluate(() => document.fonts.ready); await p.reload(); await p.evaluate(() => document.fonts.ready);
  const libre = await p.evaluate(() => window.debordements);
  console.log('Place libre en bas de page (mm) :', libre.map(([n, m]) => `p${n} ${m}`).join(', '));
  await p.pdf({ path: path.join(__dirname, '../Notice-LimeDisk.pdf'), printBackground: true, preferCSSPageSize: true, tagged: true, outline: true });
  if (libre.some(([, m]) => m < 3)) { console.error('Une page déborde.'); process.exitCode = 1; }
  await b.close();
})();
