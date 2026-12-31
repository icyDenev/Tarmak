// Plays the same scenes on this branch and on the commit it started from, takes a screenshot of each
// and compares the WebGL numbers with the budgets in DESIGN_PRINCIPLES.md. Everything lands in .verify/.
//
//   npm run verify:game
//   npm run verify:game -- --only varna              scenes whose name contains this
//   npm run verify:game -- --scene varna,night,rain,high[,x/z/yaw]    this view instead (repeatable)
//   npm run verify:game -- --base origin/main        compare with another commit
//   npm run verify:game -- --no-before               this branch only
//
// Fails on WebGL, shader and page errors, and where a number that is over its budget got worse.
// A number that was over before and grew by less than 5 % is reported, but does not fail.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, '.verify');
const VIEW = { width: 844, height: 390 };
const FRAMES = 16;
/** Scenes that play at the same time. */
const AT_ONCE = 3;
/** Growth below this share can be chance: the same code differs by up to 3 %, mostly because traffic is somewhere else. */
const NOISE = 0.05;

/** The table in DESIGN_PRINCIPLES.md. Frame time is missing here: without a graphics chip it says nothing about a phone. */
const BUDGET = {
  low: { calls: 90, triangles: 120e3, dpr: 1, shadow: [0, 0], post: 'none' },
  medium: { calls: 180, triangles: 300e3, dpr: 1.5, shadow: [1024, 1], post: 'bloom' },
  high: { calls: 320, triangles: 650e3, dpr: 2, shadow: [2048, 2], post: 'all' },
};
/** Phones promise no more textures than this to one shader. */
const SAMPLERS = 16;

const SCENES = [
  'garage,day,clear,high',
  'varna,day,clear,low',
  'varna,day,clear,medium',
  'varna,night,rain,high',
  'sofia,golden,clear,medium',
  'nyc,night,rain,medium',
  'miami,day,clear,low',
  'miami-beach,golden,clear,high',
];

const { values: opt } = parseArgs({
  options: { only: { type: 'string' }, scene: { type: 'string', multiple: true }, base: { type: 'string' }, 'no-before': { type: 'boolean' } },
});
const scenes = (opt.scene ?? SCENES).filter((s) => !opt.only || s.includes(opt.only)).map((s) => {
  const [city, time, weather, quality, at] = s.split(',');
  if (!BUDGET[quality]) throw new Error(`Scene "${s}" needs city,time,weather,quality, with low, medium or high for the quality.`);
  return { name: s.replace(/[^\w.-]+/g, '-'), garage: city === 'garage', city, time, weather, quality, at };
});
if (!scenes.length) throw new Error(`No scene contains "${opt.only}".`);

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function playwright() {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch {
    throw new Error('This needs Playwright and its browser. Run: npm install --no-save playwright && npx playwright install chromium');
  }
}

/** Runs in the page before the game: counts what is drawn, makes chance repeatable and hands the clock to us. */
function instrument(settings) {
  localStorage.setItem('tarmak-settings', JSON.stringify(settings));
  // Few pixels while loading and counting, since the shapes drawn are the same; full sharpness for the screenshot.
  window.__sharp = 0.5;
  Object.defineProperty(window, 'devicePixelRatio', { get: () => window.__sharp });
  let seed = 1;
  Math.random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // Loading takes a different number of pictures each time, so chance and the clock start afresh at fixed points.
  window.__restart = () => { seed = 1; };
  const clock = performance.now.bind(performance);
  window.__clock = null;
  performance.now = () => window.__clock ?? clock();
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (f) => (window.__hold ? 0 : raf(f));
  const n = (window.__drawn = { calls: 0, triangles: 0, visible: 0, inView: false });
  window.__programs = [];
  const tally = (mode, count, times = 1) => {
    n.calls++;
    const t = (mode === 4 ? count / 3 : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0) * times;
    n.triangles += t;
    if (n.inView) n.visible += t;
  };
  const G = WebGL2RenderingContext.prototype;
  const wrap = (o, name, before) => {
    const real = o[name];
    o[name] = function (...a) {
      before.call(this, ...a);
      return real.apply(this, a);
    };
  };
  wrap(G, 'drawArrays', (m, _f, c) => tally(m, c));
  wrap(G, 'drawElements', (m, c) => tally(m, c));
  wrap(G, 'drawRangeElements', (m, _s, _e, c) => tally(m, c));
  wrap(G, 'drawArraysInstanced', (m, _f, c, i) => tally(m, c, i));
  wrap(G, 'drawElementsInstanced', (m, c, _t, _o, i) => tally(m, c, i));
  wrap(G, 'linkProgram', function (p) {
    window.__programs.push([this, p]);
  });
  // BatchedMesh draws through this extension: one call, many ranges.
  const get = G.getExtension;
  const seen = new WeakSet();
  G.getExtension = function (name) {
    const e = get.call(this, name);
    if (e && name === 'WEBGL_multi_draw' && !seen.has(e)) {
      seen.add(e);
      const many = (m, counts, at, times, tAt, draws) => {
        let sum = 0;
        for (let i = 0; i < draws; i++) sum += (m === 4 ? counts[at + i] / 3 : Math.max(0, counts[at + i] - 2)) * (times ? times[tAt + i] : 1);
        tally(4, sum * 3);
      };
      wrap(e, 'multiDrawArraysWEBGL', (m, _f, _fo, c, co, d) => many(m, c, co, null, 0, d));
      wrap(e, 'multiDrawElementsWEBGL', (m, c, co, _t, _o, _oo, d) => many(m, c, co, null, 0, d));
      wrap(e, 'multiDrawArraysInstancedWEBGL', (m, _f, _fo, c, co, i, io, d) => many(m, c, co, i, io, d));
      wrap(e, 'multiDrawElementsInstancedWEBGL', (m, c, co, _t, _o, _oo, i, io, d) => many(m, c, co, i, io, d));
    }
    return e;
  };
  const param = G.getParameter;
  G.getParameter = function (k) {
    const v = param.call(this, k);
    return k === this.MAX_TEXTURE_IMAGE_UNITS ? Math.min(16, v) : v;
  };
}

/** Runs in the page: drives on by a fixed number of equal steps and reports the busiest picture. */
async function measure({ frames, at, garage }) {
  const t = window.tarmak;
  const { pipeline } = t;
  const n = window.__drawn;
  const gl = pipeline.renderer.getContext();
  const q = pipeline.q ?? {};
  // What the camera sees is what its own pass draws, without the shadow maps that three.js fills on the way.
  const view = pipeline.renderPass;
  if (view) {
    const render = view.render;
    view.render = function (...a) {
      n.inView = true;
      try { return render.apply(this, a); } finally { n.inView = false; }
    };
    const shadows = pipeline.renderer.shadowMap;
    const fill = shadows.render;
    shadows.render = function (...a) {
      const was = n.inView;
      n.inView = false;
      try { return fill.apply(this, a); } finally { n.inView = was; }
    };
  }
  if (at) {
    const [x, z, yaw = 0] = at.split('/').map(Number);
    const v = t.game.session.player;
    await t.game.city.load?.(x, z, () => {});
    v.place(x, z, yaw);
    t.game.rig.snap(v);
  }
  const most = { calls: 0, triangles: 0, visible: 0 };
  const glErrors = new Set();
  window.__restart();
  window.__clock = 1e6;
  for (let i = 0; i < frames; i++) {
    window.__clock += 50;
    n.calls = n.triangles = n.visible = 0;
    t.frame(1 / 20);
    for (const k of Object.keys(most)) most[k] = Math.max(most[k], Math.round(n[k]));
    for (let e = gl.getError(); e; e = gl.getError()) glErrors.add('0x' + e.toString(16));
    if (i % 4 === 3) await new Promise((r) => setTimeout(r, 0));
  }
  const kinds = Object.getOwnPropertyNames(WebGL2RenderingContext).filter((k) => /SAMPLER_(2D|3D|CUBE)/.test(k)).map((k) => gl[k]);
  let samplers = 0, broken = 0, programs = 0;
  for (const [ctx, p] of window.__programs) {
    if (ctx !== gl || !gl.isProgram(p)) continue;
    programs++;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { broken++; continue; }
    let c = 0;
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const u = gl.getActiveUniform(p, i);
      if (kinds.includes(u.type)) c += u.size;
    }
    samplers = Math.max(samplers, c);
  }
  window.__sharp = 2;
  pipeline.resize();
  t.frame(1 / 60);
  t.frame(1 / 60);
  gl.finish();
  const info = pipeline.renderer.info.memory;
  const post = [];
  if (q.bloomLevels) post.push('bloom');
  if (q.volumetric) post.push('volumetric light');
  if (q.occlusion) post.push('ambient occlusion');
  if (q.lens) post.push('depth of field and motion blur');
  if (q.aberration) post.push('colour fringes');
  return {
    ...most, visible: view ? most.visible : null, samplers, programs, broken, glErrors: [...glErrors],
    geometries: info.geometries, textures: info.textures, dpr: pipeline.renderer.getPixelRatio(),
    // The garage has lights of its own; the shadow setting is about the sun.
    shadow: garage ? null : q.shadow ?? null, post,
  };
}

async function play(browser, url, scene, file, cascades) {
  const log = [];
  const page = await browser.newPage({ viewport: VIEW, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type()) && !/GPU stall|AudioContext|Automatic fallback|service.?worker/i.test(m.text())) log.push(m.text().slice(0, 500));
  });
  page.on('pageerror', (e) => log.push(e.message.slice(0, 500)));
  let numbers = null;
  try {
    await page.addInitScript(instrument, {
      city: scene.garage ? 'sofia' : scene.city, time: scene.time, weather: scene.weather, mode: 'drive', quality: scene.quality, steering: 'buttons', car: 'norda', volume: 0,
    });
    await page.goto(`${url}?fixed`);
    await page.waitForFunction(() => window.tarmak, null, { timeout: 120e3 });
    if (scene.garage) {
      await page.waitForFunction(() => window.tarmak.studio.car, null, { timeout: 120e3 });
      await page.waitForLoadState('networkidle', { timeout: 120e3 });
      await page.evaluate(() => { window.__hold = true; });
    } else {
      await page.evaluate(() => { window.__hold = true; window.__restart(); void window.tarmak.drive(); });
      await page.waitForFunction(() => window.tarmak.state === 'driving', null, { timeout: 300e3, polling: 250 });
      await page.keyboard.down('w');
    }
    numbers = await page.evaluate(measure, { frames: FRAMES, at: scene.at, garage: scene.garage });
    numbers.cascades = numbers.shadow ? cascades : 0;
    await page.screenshot({ path: file, timeout: 120e3 });
  } catch (e) {
    log.push(`The scene did not finish: ${e.message.slice(0, 400)}`);
  }
  await page.close();
  return { numbers, log: [...new Set(log)] };
}

async function playAll(browser, root, label) {
  const server = await createServer({
    root, configFile: join(root, 'vite.config.ts'), cacheDir: join(tmpdir(), `tarmak-verify-vite-${label}`), logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, hmr: false, watch: null, fs: { strict: false } },
  });
  const results = {};
  try {
    await server.listen();
    const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
    // The first visit makes Vite bundle the dependencies and reload, which must not happen in the middle of a scene.
    const warm = await browser.newPage();
    await warm.goto(url);
    await warm.waitForFunction(() => window.tarmak, null, { timeout: 180e3 });
    await warm.waitForLoadState('networkidle', { timeout: 120e3 });
    await warm.close();
    const sun = join(root, 'src/engine/sunShadow.ts');
    const cascades = existsSync(sun) ? Number(/CASCADES = (\d+)/.exec(readFileSync(sun, 'utf8'))?.[1] ?? 1) : 1;
    mkdirSync(join(OUT, label), { recursive: true });
    const queue = [...scenes];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        const t = Date.now();
        results[s.name] = await play(browser, url, s, join(OUT, label, `${s.name}.png`), cascades);
        console.log(`${label.padEnd(6)} ${s.name}  ${((Date.now() - t) / 1000).toFixed(0)} s${results[s.name].log.length ? '  ERRORS' : ''}`);
      }
    }));
  } finally {
    await server.close();
  }
  return results;
}

/** The commit this branch started from, checked out next to the repository. */
function checkout(commit) {
  dir = mkdtempSync(join(tmpdir(), 'tarmak-before-'));
  git('worktree', 'add', '--detach', '--force', dir, commit);
  const same = readFileSync(join(dir, 'package-lock.json'), 'utf8') === readFileSync(join(ROOT, 'package-lock.json'), 'utf8');
  if (same) symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
  else execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir, stdio: 'ignore', shell: process.platform === 'win32' });
}

const num = (v) => (v == null ? 'n/a' : v.toLocaleString('en-US'));
const shadowText = (r) => (r.shadow == null ? 'n/a' : r.shadow ? `${r.cascades} × ${r.shadow}px` : 'none');

/** One line per number that has a budget: [name, text before, text after, budget, over, worse]. */
function judge(quality, a, b) {
  const lim = BUDGET[quality];
  const count = (name, key, max) => {
    const over = b[key] != null && b[key] > max;
    return [name, a && num(a[key]), num(b[key]), `≤ ${num(max)}`, over, over && !!a && a[key] != null && b[key] > a[key] * (1 + NOISE)];
  };
  const extra = (r) => r.post.filter((p) => lim.post === 'none' || (lim.post === 'bloom' && p !== 'bloom'));
  const shadowOver = (r) => (r.shadow ?? 0) > lim.shadow[0] || r.cascades > lim.shadow[1];
  const texels = (r) => (r.shadow ?? 0) ** 2 * r.cascades;
  const list = (r) => r.post.join(', ') || 'none';
  return [
    count('Draw calls, whole frame', 'calls', lim.calls),
    count('Visible triangles (camera view)', 'visible', lim.triangles),
    count('Resolution scale (DPR)', 'dpr', lim.dpr),
    count('Textures in the busiest shader', 'samplers', SAMPLERS),
    ...(b.shadow == null ? [] : [['Sun shadows', a && shadowText(a), shadowText(b), lim.shadow[0] ? `${lim.shadow[1]} × ${lim.shadow[0]}px` : 'none', shadowOver(b), shadowOver(b) && !!a && texels(b) > texels(a)]]),
    ['Post-processing', a && list(a), list(b), { none: 'tone map only', bloom: 'light bloom', all: 'full effects' }[lim.post], extra(b).length > 0, extra(b).length > 0 && !!a && extra(b).length > extra(a).length],
  ];
}

function report(before, after, from) {
  const out = ['## verify:game', '', from, ''];
  let failed = 0, over = 0;
  for (const s of scenes) {
    const a = before?.[s.name]?.numbers;
    const { numbers: b, log } = after[s.name];
    out.push(`### ${s.garage ? 'Garage' : [s.city, s.time, s.weather, s.at].filter(Boolean).join(', ')} (${s.quality})`, '');
    const errors = [...log];
    if (b?.glErrors.length) errors.push(`WebGL errors ${b.glErrors.join(', ')}`);
    if (b?.broken) errors.push(`${b.broken} shader programs did not link`);
    failed += errors.length;
    if (b) {
      out.push('| | Before | After | Budget | |', '| :-- | --: | --: | --: | :-- |');
      for (const [name, x, y, max, isOver, worse] of judge(s.quality, a, b)) {
        out.push(`| ${name} | ${x ?? 'n/a'} | ${y} | ${max} | ${worse ? '**over and worse**' : isOver ? 'over' : 'ok'} |`);
        if (isOver) over++;
        if (worse) failed++;
      }
      const plain = (name, key) => out.push(`| ${name} | ${num(a?.[key])} | ${num(b[key])} | | |`);
      plain('Triangles, whole frame with shadows and mirror', 'triangles');
      plain('Shader programs', 'programs');
      plain('Geometries', 'geometries');
      plain('Textures', 'textures');
      out.push('');
    }
    if (errors.length) out.push(...errors.map((e) => `- ERROR: ${e.replace(/\s+/g, ' ')}`), '');
    const old = before?.[s.name];
    if (old?.log.length) out.push(`- The commit before had errors here too: ${old.log[0].replace(/\s+/g, ' ')}`, '');
  }
  out.push(failed ? `**Failed:** ${failed} new problems (errors, or numbers over budget that got worse).` : '**Passed:** no errors, and nothing over budget got worse.');
  out.push(`${over} numbers are over the budgets in DESIGN_PRINCIPLES.md. Frame time was not checked: that takes a real phone (Settings, Graphics, speed readout).`, '');
  return { text: out.join('\n'), failed };
}

/** All scenes in one picture, before on the left. */
async function sheet(browser, hasBefore) {
  const src = (label, s) => {
    const f = join(OUT, label, `${s.name}.png`);
    return existsSync(f) ? `<img src="data:image/png;base64,${readFileSync(f).toString('base64')}">` : '<i>no picture</i>';
  };
  const cell = (label, s) => `<figure>${src(label, s)}<figcaption>${label}: ${s.name}</figcaption></figure>`;
  const page = await browser.newPage({ viewport: { width: hasBefore ? 1720 : 860, height: 400 } });
  await page.setContent(`<style>body{margin:0;background:#111;color:#eee;font:15px sans-serif;display:grid;grid-template-columns:repeat(${hasBefore ? 2 : 1},1fr);gap:8px;padding:8px}figure{margin:0}img{width:100%;display:block}figcaption{padding:4px 0}</style>${scenes.map((s) => (hasBefore ? cell('before', s) : '') + cell('after', s)).join('')}`);
  await page.screenshot({ path: join(OUT, 'before-after.jpg'), type: 'jpeg', quality: 85, fullPage: true });
  await page.close();
}

const { chromium } = playwright();
let dir = null;
/** Take the other checkout away again, also when the run is stopped halfway. */
function tidy() {
  if (!dir) return;
  rmSync(join(dir, 'node_modules'), { recursive: true, force: true });
  git('worktree', 'remove', '--force', dir);
  dir = null;
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  tidy();
  process.exit(1);
});
let base = null;
if (!opt['no-before']) {
  try {
    base = opt.base ? git('rev-parse', '--verify', `${opt.base}^{commit}`) : git('merge-base', 'HEAD', 'origin/main');
  } catch {
    throw new Error(`Cannot find ${opt.base ?? 'where this branch left origin/main'}. Fetch it, or name a commit with --base, or use --no-before.`);
  }
}
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
// Always the software renderer, so that the numbers are the same on every computer.
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
let failed = 1;
try {
  let before = null;
  if (base) {
    checkout(base);
    before = await playAll(browser, dir, 'before');
  }
  const after = await playAll(browser, ROOT, 'after');
  const dirty = git('status', '--porcelain') ? ' with uncommitted changes' : '';
  const now = `${git('rev-parse', '--short', 'HEAD')}${dirty}`;
  const r = report(before, after, base ? `Before: ${base.slice(0, 7)}. After: ${now}.` : `Only ${now}, nothing to compare with.`);
  failed = r.failed;
  writeFileSync(join(OUT, 'report.md'), r.text);
  writeFileSync(join(OUT, 'metrics.json'), JSON.stringify({ base, now, before, after }, null, 1));
  await sheet(browser, !!before);
  console.log(`\n${r.text}\nWritten to .verify/: report.md, before-after.jpg, metrics.json`);
} finally {
  await browser.close();
  tidy();
}
process.exit(failed ? 1 : 0);
