'use strict';
// build/icon.svg -> build/icon.icns et icon.ico (un .icns est une suite de PNG précédés d'un type et d'une longueur)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright-core');
const dir = path.join(__dirname, '../build');
(async () => {
  const b = await chromium.launch(fs.existsSync('/opt/pw-browsers/chromium') ? { executablePath: '/opt/pw-browsers/chromium' } : { channel: 'chrome' });
  const p = await b.newPage();
  const parts = [];
  for (const [type, px] of [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic08', 256], ['ic14', 512], ['ic09', 512], ['ic10', 1024]]) {
    await p.setViewportSize({ width: px, height: px });
    await p.setContent(`<style>*{margin:0}svg{display:block;width:${px}px}</style>${fs.readFileSync(dir + '/icon.svg', 'utf8')}`);
    const png = await p.screenshot({ omitBackground: true });
    if (px === 1024) fs.writeFileSync(dir + '/icon.png', png);
    const head = Buffer.alloc(8); head.write(type); head.writeUInt32BE(png.length + 8, 4);
    parts.push(head, png);
  }
  // .ico pour Windows : un sommaire, puis les PNG tels quels.
  const imgs = [];
  for (const px of [16, 24, 32, 48, 64, 128, 256]) {
    await p.setViewportSize({ width: px, height: px });
    await p.setContent(`<style>*{margin:0}svg{display:block;width:${px}px}</style>${fs.readFileSync(dir + '/icon.svg', 'utf8').replace('0 0 1024 1024', '84 84 856 856')}`);
    imgs.push([px, await p.screenshot({ omitBackground: true })]);
  }
  const dirHead = Buffer.alloc(6 + 16 * imgs.length); dirHead.writeUInt16LE(1, 2); dirHead.writeUInt16LE(imgs.length, 4);
  let at = dirHead.length;
  imgs.forEach(([px, png], i) => { const o = 6 + 16 * i; dirHead[o] = px & 255; dirHead[o + 1] = px & 255; dirHead.writeUInt16LE(1, o + 4); dirHead.writeUInt16LE(32, o + 6); dirHead.writeUInt32LE(png.length, o + 8); dirHead.writeUInt32LE(at, o + 12); at += png.length; });
  fs.writeFileSync(dir + '/icon.ico', Buffer.concat([dirHead, ...imgs.map((x) => x[1])]));
  const body = Buffer.concat(parts);
  const head = Buffer.alloc(8); head.write('icns'); head.writeUInt32BE(body.length + 8, 4);
  fs.writeFileSync(dir + '/icon.icns', Buffer.concat([head, body]));
  await b.close();
})();
