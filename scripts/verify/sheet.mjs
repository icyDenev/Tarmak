// All pictures on one sheet, before on the left.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function sheet(browser, out, names, before) {
  if (!names.length) return;
  const cell = (label, f) => `<figure>${existsSync(join(out, label, f)) ? `<img src="${label}/${f}">` : '<i>no picture</i>'}<figcaption>${label}: ${f.replace('.png', '')}</figcaption></figure>`;
  const file = join(out, 'sheet.html');
  writeFileSync(file, `<style>body{margin:0;background:#111;color:#eee;font:15px sans-serif;display:grid;grid-template-columns:repeat(${before ? 2 : 1},1fr);gap:8px;padding:8px}figure{margin:0}img{max-width:100%;max-height:560px;display:block}figcaption{padding:4px 0}</style>${names.map((f) => (before ? cell('before', f) : '') + cell('after', f)).join('')}`);
  const page = await browser.newPage({ viewport: { width: before ? 1360 : 680, height: 400 } });
  await page.goto(pathToFileURL(file).href);
  await page.screenshot({ path: join(out, 'before-after.jpg'), type: 'jpeg', quality: 80, fullPage: true, timeout: 120e3 });
  await page.close();
  rmSync(file);
}
