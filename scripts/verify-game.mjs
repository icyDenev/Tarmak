// Plays the game on this branch and on the commit it started from, takes pictures and compares the numbers with the
// budgets in DESIGN_PRINCIPLES.md (as scripts/verify/budget.mjs has them). Everything lands in .verify/.
//
//   npm run verify:game
//   npm run verify:game -- --only drive-varna        parts whose name contains this; several with commas
//   npm run verify:game -- --list                    the names of all parts
//   npm run verify:game -- --scene varna,night,rain,high[,x/z/yaw]    this still view instead (repeatable)
//   npm run verify:game -- --base origin/main        compare with another commit
//   npm run verify:game -- --no-before               this branch only
//   npm run verify:game -- --strict                  fail on every number that is over its budget
//
// Fails on WebGL, shader and page errors, on a failed mechanics test, and where a number that is over its budget got worse.
// Results for the commit before are kept in node_modules/.cache, so that only the first run has to play it.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { build, preview } from 'vite';
import { BUDGET, CHURN, row, SAMPLERS, SHARE_NAMES, SHARES, STEPS, TRAFFIC_NOISE } from './verify/budget.mjs';
import * as inPage from './verify/page.mjs';
import { sheet } from './verify/sheet.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT = join(ROOT, '.verify');
const WIDE = { width: 844, height: 390 }, TALL = { width: 390, height: 844 };
/** Parts that play at the same time. Those that measure time run alone. */
const AT_ONCE = 3;

const { values: opt } = parseArgs({
  options: {
    only: { type: 'string' }, scene: { type: 'string', multiple: true }, base: { type: 'string' }, 'no-before': { type: 'boolean' }, strict: { type: 'boolean' }, list: { type: 'boolean' },
  },
});

// ---- the parts ----------------------------------------------------------------------------------

const STILLS = [
  'garage,day,clear,high',
  'varna,day,clear,low', 'varna,day,clear,medium', 'varna,night,rain,high',
  'sofia,golden,clear,medium', 'nyc,night,rain,medium', 'miami,day,clear,low', 'miami-beach,golden,clear,high',
];
const settingsFor = (o) => ({ city: 'varna', time: 'day', weather: 'clear', mode: 'drive', quality: 'medium', steering: 'buttons', car: 'norda', volume: 0, ...o });
const share = (list, k) => [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * k))];
const list = (names) => [...new Set(names)];

function still(s) {
  const [city, time, weather, quality, at] = s.split(',');
  const lim = BUDGET[quality];
  if (!lim) throw new Error(`Scene "${s}" needs city,time,weather,quality, with low, medium or high for the quality.`);
  const garage = city === 'garage';
  return {
    name: s.replace(/[^\w.-]+/g, '-'), title: `${garage ? 'Garage' : [city, time, weather, at].filter(Boolean).join(', ')} (${quality})`,
    async run({ open, shot, cascades }) {
      const page = await open(settingsFor({ city: garage ? 'sofia' : city, time, weather, quality }), { drive: !garage });
      if (!garage) await page.keyboard.down('w');
      const b = await page.evaluate(inPage.still, { frames: 16, at, garage });
      await shot(page, 'view');
      const extra = b.post.filter((p) => lim.post === 'none' || (lim.post === 'bloom' && p !== 'bloom'));
      return {
        errors: problems(b),
        rows: [
          row('Draw calls, whole frame', b.calls, lim.worst), row('Triangles in view', b.visible, lim.triangles), row('Triangles, all passes', b.triangles, lim.all),
          row('Resolution scale (DPR)', b.dpr, lim.dpr), row('Textures in the busiest shader', b.samplers, SAMPLERS, 0),
          ...(b.shadow == null ? [] : [{ ...row('Sun shadows', b.shadow ** 2 * (b.shadow ? cascades(quality) : 0), lim.shadow[0] ** 2 * lim.shadow[1], 0), text: b.shadow ? `${cascades(quality)} \u00d7 ${b.shadow}px` : 'none', maxText: lim.shadow[0] ? `${lim.shadow[1]} \u00d7 ${lim.shadow[0]}px` : 'none' }]),
          { ...row('Post-processing', extra.length, 0, 0), text: b.post.join(', ') || 'none', maxText: { none: 'tone map only', bloom: 'light bloom', all: 'full effects' }[lim.post], ...(lim.post === 'all' ? { max: Infinity } : {}) },
          row('Shader programs', b.programs), row('Geometries', b.geometries), row('Textures', b.textures),
        ],
      };
    },
  };
}
const problems = (r) => [...(r.glErrors.length ? [`WebGL errors ${r.glErrors.join(', ')}`] : []), ...(r.broken ? [`${r.broken} shader programs did not link`] : [])];

/** What a drive came to, over all its frames. */
function driven(result, quality) {
  const lim = BUDGET[quality], log = result.log.filter((f) => f.phase !== 'settle');
  const all = (k) => log.map((f) => f[k]), most = (k) => Math.max(...all(k));
  const rows = [
    row('Draw calls, P95', share(all('calls'), 0.95), lim.calls), row('Draw calls, worst frame', most('calls'), lim.worst),
    row('Triangles in view, worst frame', most('visible'), lim.triangles), row('Triangles, all passes, worst frame', most('triangles'), lim.all),
    row('Shaders built while driving', all('links').reduce((a, b) => a + b, 0), lim.programs, 0),
    row('Upload, worst frame', Math.round(most('bytes') / 1024), lim.upload, 0.15, 'KB'),
  ];
  for (const [k, name] of Object.entries(SHARE_NAMES)) {
    const [calls, thousands] = SHARES[k][quality], at = (i) => log.map((f) => f.shares[k]?.[i] ?? 0);
    rows.push({ ...row(`${name}: calls, P95`, share(at(0), 0.95), calls), slack: 3 });
    if (thousands) rows.push(row(`${name}: triangles in view`, Math.round(Math.max(...at(1))), thousands * 1000, k === 'cars' ? TRAFFIC_NOISE : undefined));
  }
  return { rows, errors: problems(result) };
}
const drive = (quality) => ({
  name: `drive-varna-${quality}`, title: `Drive through Varna past the water (${quality})`,
  async run({ open, shot }) {
    const page = await open(settingsFor({ quality }), { drive: true, blind: true });
    const r = await page.evaluate(inPage.route, { frames: 150, skip: 240 });
    await shot(page, 'end');
    return driven(r, quality);
  },
});
const chase = {
  name: 'drive-nyc-chase', title: 'Police chase in New York, night, rain (medium)',
  async run({ open, shot }) {
    const page = await open(settingsFor({ city: 'nyc', time: 'night', weather: 'rain', mode: 'wanted' }), { drive: true, blind: true });
    const r = await page.evaluate(inPage.chase, { frames: 150 });
    await shot(page, 'end');
    return driven(r, 'medium');
  },
};
const crash = {
  name: 'crash', title: 'Crash into a wall, a lamp and a bench, a slide, and every time of day (medium)',
  async run({ open }) {
    const page = await open(settingsFor({}), { drive: true, blind: true, picture: true });
    const r = await page.evaluate(inPage.crash);
    const built = (phase) => r.log.filter((f) => f.phase === phase).reduce((a, f) => a + f.links, 0);
    const errors = problems(r);
    if (!r.wall?.damaged) errors.push('Driving into a wall did no damage to the car.');
    if (!r.lamp) errors.push('No street lamp bent or fell when it was hit.');
    if (!r.bench) errors.push('No bench broke when it was hit.');
    return {
      errors, notes: [`Street lamp: ${r.lamp ?? 'untouched'}. Bench: ${r.bench ?? 'untouched'}.`],
      rows: [
        row('Draw calls, worst frame', Math.max(...r.log.filter((f) => f.phase !== 'settle').map((f) => f.calls)), BUDGET.medium.worst),
        row('Shaders built in a crash', built('crash'), 0, 0), row('Shaders built in a slide', built('slide'), 0, 0), row('Shaders built when the time of day changes', built('time of day'), 0, 0),
      ],
    };
  },
};
const closeUps = {
  name: 'close-ups', title: 'From 3 to 8 m, by day and night: a wall by the road, a fountain, a statue, another car (high)',
  async run({ open }) {
    const page = await open(settingsFor({ quality: 'high' }), { drive: true, blind: true, picture: true });
    const r = await page.evaluate(inPage.closeUps, { subjects: ['shop', 'fountain', 'statue', 'car'] });
    return { rows: [], errors: problems(r), notes: r.missing.map((m) => `No ${m} was found near the road.`) };
  },
};

/** Everything on one screen: rules counted, offenders named. */
async function inspect(page, tally, label, driving, { contrast = true } = {}) {
  const r = await page.evaluate(inPage.layout, { driving });
  const add = (rule, names) => (tally[rule] ??= []).push(...names.map((n) => `${label}: ${n}`));
  add('overlap', r.overlap);
  add('outside', r.outside);
  add('small', r.small);
  add('middle', r.middle);
  add('keys', r.keys);
  if (!contrast) return;
  // The same picture without the words, so that only what is behind them is left.
  const style = await page.addStyleTag({ content: '#ui, #ui * { color: transparent !important; fill: transparent !important; transition: none !important; }' });
  const image = `data:image/jpeg;base64,${(await page.screenshot({ type: 'jpeg', quality: 95, timeout: 120e3 })).toString('base64')}`;
  await style.evaluate((e) => e.remove());
  add('contrast', await page.evaluate(inPage.contrast, { image, texts: r.texts, scale: 2 }));
}
const RULES = {
  overlap: 'Controls or texts that overlap', outside: 'Cut off, or going on without a sign', small: 'Driving controls under 48 px', middle: 'In the middle 60% of the view while driving',
  contrast: 'Texts that are hard to read', keys: 'Keyboard hints on a touch screen', turn: 'Turns of the phone that leave the picture the wrong size',
};
const ruled = (tally, rules) => ({ errors: [], rows: rules.map((k) => row(RULES[k], list(tally[k] ?? []).length, 0, 0)), notes: rules.flatMap((k) => (tally[k]?.length ? [`${RULES[k]}: ${list(tally[k]).join('; ')}`] : [])) });
/** Turn the phone and see whether the picture follows within half a second. */
async function turn(page, size, tally, label, late = false) {
  // Some phones say that the window changed before they know its new size, here 0.7 s before.
  if (late) await page.evaluate(() => {
    const old = [innerWidth, innerHeight], until = Date.now() + 700;
    for (const [i, k] of ['innerWidth', 'innerHeight'].entries()) {
      const real = Object.getOwnPropertyDescriptor(window, k);
      Object.defineProperty(window, k, { configurable: true, get: () => (Date.now() < until ? old[i] : real.get.call(window)) });
    }
  });
  await page.setViewportSize(size);
  await page.waitForTimeout(late ? 1300 : 500);
  const r = await page.evaluate(inPage.layout, { driving: false });
  if (!r.fills) (tally.turn ??= []).push(`${label}: window ${r.size[0]}\u00d7${r.size[1]}, picture ${r.size[2]}\u00d7${r.size[3]}`);
}
const menu = {
  name: 'screen-menu', title: 'Menu on a phone, upright and sideways',
  async run({ open, shot }) {
    const tally = {};
    const page = await open(settingsFor({ quality: 'low' }), { view: TALL, live: true, sharp: 0.5 });
    for (const [size, label] of [[TALL, 'upright'], [WIDE, 'sideways']]) {
      if (label === 'sideways') await turn(page, size, tally, 'menu to sideways');
      // The start screen, with no page open.
      await page.evaluate(() => document.querySelector('.tabs button[aria-selected="true"]')?.click());
      await page.waitForTimeout(300);
      await inspect(page, tally, `${label}, start screen`, false);
      await shot(page, `${label}-start`);
      await page.locator('.tabs button').first().evaluate((e) => e.click());
      // Over the lightest and the darkest paint.
      const paints = await page.locator('.paints button').evaluateAll((all) => {
        const light = all.map((e) => getComputedStyle(e).backgroundColor.match(/[\d.]+/g).slice(0, 3).reduce((a, b) => a + +b, 0));
        return [light.indexOf(Math.max(...light)), light.indexOf(Math.min(...light))];
      });
      for (const [i, p] of paints.entries()) {
        await page.locator('.paints button').nth(p).evaluate((e) => e.click());
        await page.waitForTimeout(700);
        await inspect(page, tally, `${label}, ${i ? 'dark' : 'light'} car`, false);
        if (!i) await shot(page, label);
      }
      const tabs = await page.locator('.tabs button').count();
      for (let i = 1; i < tabs; i++) {
        await page.locator('.tabs button').nth(i).evaluate((e) => e.click());
        await page.waitForTimeout(150);
        await inspect(page, tally, label, false, { contrast: false });
        if (i === tabs - 1) await shot(page, `${label}-settings`);
      }
    }
    await turn(page, TALL, tally, 'menu to upright, size known late', true);
    return ruled(tally, ['overlap', 'outside', 'contrast', 'keys', 'turn']);
  },
};
const hud = {
  name: 'screen-drive', title: 'Driving on a phone, upright and sideways',
  async run({ open, shot }) {
    const tally = {};
    const page = await open(settingsFor({ quality: 'low' }), { view: TALL, drive: true, live: true, sharp: 0.5 });
    await inspect(page, tally, 'upright, at the start', true);
    await shot(page, 'start');
    for (const [size, label] of [[TALL, 'upright'], [WIDE, 'sideways']]) {
      if (label === 'sideways') await turn(page, size, tally, 'drive to sideways');
      await page.waitForFunction(() => !document.querySelector('.note.on, .rotate'), null, { timeout: 60e3, polling: 250 });
      await page.waitForTimeout(400);
      await inspect(page, tally, label, true);
      await shot(page, label);
    }
    // Something fails, and the game says so.
    await page.evaluate(() => window.tarmak.game.session.events.push({ type: 'fault', what: 'suspension' }));
    await page.waitForTimeout(700);
    await inspect(page, tally, 'sideways, with a warning', true, { contrast: false });
    await shot(page, 'warning');
    await turn(page, TALL, tally, 'drive to upright, size known late', true);
    return ruled(tally, ['overlap', 'outside', 'small', 'middle', 'contrast', 'keys', 'turn']);
  },
};
const speed = (quality) => ({
  name: `speed-${quality}`, title: `Processor time with a processor slowed four times, Varna (${quality})`, alone: true,
  async run({ open }) {
    const page = await open(settingsFor({ quality }), { drive: true, blind: true, sharp: 0.1 });
    await page.keyboard.down('w');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('HeapProfiler.enable');
    await page.evaluate(inPage.speed, { frames: 10 });
    await cdp.send('HeapProfiler.startSampling', { samplingInterval: 4096, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    await page.evaluate(inPage.speed, { frames: 45 });
    const { profile } = await cdp.send('HeapProfiler.stopSampling');
    const sum = (n) => n.selfSize + n.children.reduce((a, c) => a + sum(c), 0);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const took = await page.evaluate(inPage.speed, { frames: 150 });
    const ms = (k) => Math.round(share(took, k) * 10) / 10;
    // Time is never quite the same twice, so it takes a clear step to count as worse.
    return { errors: [], rows: [row('Game and drawing, P50', ms(0.5), null, 0.2, 'ms'), row('Game and drawing, P95', ms(0.95), BUDGET[quality].frame, 0.25, 'ms'), row('Memory taken per frame', Math.round(sum(profile.head) / 60 / 1024), CHURN, 0.25, 'KB')] };
  },
});
const pacing = {
  name: 'pacing', title: 'Against a wall with a processor slowed four times, after one frame of 100 ms (medium)', alone: true,
  async run({ open }) {
    const page = await open(settingsFor({}), { drive: true, blind: true, sharp: 0.1 });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const r = await page.evaluate(inPage.pacing);
    if (!r) return { rows: [], errors: ['The car never touched a wall.'] };
    return { errors: [], rows: [row('Physics steps in one frame', r.steps, STEPS, 0), row('Slow frames among the 30 that follow', r.slow, 1, 0.5)] };
  },
};
/** Tests of what the crash code, the damage and the drivetrain work out. Only for this branch: they belong to it. */
const mechanics = {
  name: 'mechanics', title: 'Mechanics tests', here: true,
  async run() {
    const files = readdirSync(join(ROOT, 'tests')).filter((f) => /^(crashCode|damage|condition|wheelwork|bruises|breakables|mech.*|parts.*|budget)\.test\.ts$/.test(f)).map((f) => `tests/${f}`);
    const file = join(OUT, 'tests.json');
    const r = spawnSync(process.execPath, [join(ROOT, 'node_modules/vitest/vitest.mjs'), 'run', '--reporter=json', `--outputFile=${file}`, ...files], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64e6 });
    const j = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    if (!j) return { rows: [], errors: [`The tests did not run: ${r.stderr.slice(0, 300)}`] };
    const failed = j.testResults.flatMap((f) => (f.assertionResults.length ? f.assertionResults.filter((t) => t.status === 'failed').map((t) => t.fullName) : f.status === 'failed' ? [`${f.name}: ${f.message}`] : []));
    return { errors: failed.map((f) => `Failed: ${f}`), rows: [row('Tests passed', j.numPassedTests)] };
  },
};

const PARTS = opt.scene ? opt.scene.map(still) : [
  mechanics, ...STILLS.map(still), drive('low'), drive('medium'), drive('high'), chase, crash, menu, hud,
  closeUps,
  pacing, speed('low'), speed('medium'), speed('high'),
];
const parts = PARTS.filter((p) => !opt.only || opt.only.split(',').some((o) => p.name.includes(o)));
if (opt.list) {
  console.log(PARTS.map((p) => `${p.name.padEnd(34)} ${p.title}`).join('\n'));
  process.exit(0);
}
if (!parts.length) throw new Error(`No part contains "${opt.only}". --list shows them all.`);

// ---- playing them -------------------------------------------------------------------------------

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function playwright() {
  try {
    return createRequire(import.meta.url)('playwright');
  } catch {
    throw new Error('This needs Playwright and its browser. Run: npm install --no-save playwright && npx playwright install chromium');
  }
}

async function play(browser, url, part, dir, cascades) {
  const log = [], pictures = [];
  const context = await browser.newContext({ viewport: WIDE, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  const shot = async (page, name) => {
    const file = `${part.name}-${name}.png`;
    await page.screenshot({ path: join(dir, file), timeout: 120e3 });
    pictures.push(file);
  };
  /** A page with the game. `drive`: on the road. `live`: it runs by itself, instead of frame by frame. */
  const open = async (settings, { view = WIDE, drive: go = false, live = false, picture = false, blind = false, sharp = 0.15 } = {}) => {
    const page = await context.newPage();
    await page.setViewportSize(view);
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type()) && !/GPU stall|AudioContext|Automatic fallback|service.?worker/i.test(m.text())) log.push(m.text().slice(0, 500));
    });
    page.on('pageerror', (e) => log.push(e.message.slice(0, 500)));
    if (picture) await page.exposeFunction('__picture', (name) => shot(page, name));
    await page.addInitScript(inPage.instrument, settings);
    await page.goto(`${url}?fixed`);
    await page.waitForFunction(() => window.tarmak, null, { timeout: 120e3 });
    await page.evaluate((s) => { window.__sharp = s; }, sharp);
    if (go) {
      await page.evaluate((hold) => { window.__hold = hold; window.__restart(); void window.tarmak.drive(); }, !live);
      await page.evaluate((b) => { window.__blind = b; }, blind);
      await page.waitForFunction(() => window.tarmak.state === 'driving', null, { timeout: 300e3, polling: 250 });
      await page.evaluate(() => { window.__blind = false; });
    } else {
      await page.waitForFunction(() => window.tarmak.studio.car, null, { timeout: 120e3 });
      await page.waitForLoadState('networkidle', { timeout: 120e3 });
      if (!live) await page.evaluate(() => { window.__hold = true; });
    }
    return page;
  };
  let result = { rows: [], errors: [] };
  try {
    result = await part.run({ open, shot, cascades });
  } catch (e) {
    log.push(`It did not finish: ${e.message.slice(0, 400)}`);
  }
  await context.close();
  return { rows: result.rows, notes: result.notes ?? [], errors: [...new Set([...log, ...result.errors])], pictures };
}

/** The game as players get it, with one difference: the script can reach into it. */
async function playAll(browser, root, label, todo, done = () => {}) {
  const dist = mkdtempSync(join(tmpdir(), `tarmak-${label}-`)), dir = join(OUT, label), results = {};
  mkdirSync(dir, { recursive: true });
  const shared = { root, configFile: join(root, 'vite.config.ts'), logLevel: 'error' };
  await build({ ...shared, define: { 'import.meta.env.DEV': 'true' }, build: { outDir: dist, emptyOutDir: true, reportCompressedSize: false } });
  const server = await preview({ ...shared, build: { outDir: dist }, preview: { host: '127.0.0.1', port: 0, open: false } });
  try {
    const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
    const sun = join(root, 'src/engine/sunShadow.ts');
    const fixed = existsSync(sun) ? Number(/CASCADES = (\d+)/.exec(readFileSync(sun, 'utf8'))?.[1] ?? 1) : 1;
    const config = readFileSync(join(root, 'src/config.ts'), 'utf8');
    const cascades = (quality) => Number(new RegExp(`^\\s*${quality}: \\{.*?\\bcascades: (\\d+)`, 'm').exec(config)?.[1] ?? fixed);
    const one = async (p) => {
      const t = Date.now();
      results[p.name] = await play(browser, url, p, dir, cascades);
      done(p.name, results[p.name]);
      console.log(`${label.padEnd(6)} ${p.name}  ${((Date.now() - t) / 1000).toFixed(0)} s${results[p.name].errors.length ? '  ERRORS' : ''}`);
    };
    const queue = todo.filter((p) => !p.alone);
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let p = queue.shift(); p; p = queue.shift()) await one(p);
    }));
    for (const p of todo.filter((q) => q.alone)) await one(p);
  } finally {
    await new Promise((r) => server.httpServer.close(r));
    rmSync(dist, { recursive: true, force: true });
  }
  return results;
}

/** The commit this branch started from. What an earlier run found out about it, with these same scripts, is used again. */
async function playBefore(browser, commit) {
  const hash = createHash('sha1');
  for (const f of ['verify-game.mjs', 'verify/page.mjs', 'verify/budget.mjs']) hash.update(readFileSync(join(HERE, f)));
  const kept = join(ROOT, 'node_modules/.cache/tarmak-verify', `${commit.slice(0, 12)}-${hash.digest('hex').slice(0, 10)}`), file = join(kept, 'results.json');
  const known = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const todo = parts.filter((p) => !p.here && !known[p.name]);
  const dir = join(OUT, 'before');
  mkdirSync(dir, { recursive: true });
  mkdirSync(kept, { recursive: true });
  if (todo.length) {
    checkout(commit);
    // Each part is kept as soon as it is done, so that a run that was stopped is not lost.
    await playAll(browser, copy, 'before', todo, (name, r) => {
      known[name] = r;
      if (r.errors.some((e) => e.startsWith('It did not finish'))) return;
      for (const f of r.pictures) cpSync(join(dir, f), join(kept, f));
      writeFileSync(file, JSON.stringify(Object.fromEntries(Object.entries(known).filter(([, k]) => !k.errors.some((e) => e.startsWith('It did not finish'))))));
    });
  }
  const again = parts.filter((p) => known[p.name] && !todo.includes(p));
  if (again.length) console.log(`before ${again.length} parts from an earlier run`);
  for (const p of again) for (const f of known[p.name].pictures) if (existsSync(join(kept, f))) cpSync(join(kept, f), join(dir, f));
  return known;
}

let copy = null;
/** The commit, checked out next to the repository. */
function checkout(commit) {
  copy = mkdtempSync(join(tmpdir(), 'tarmak-before-'));
  git('worktree', 'add', '--detach', '--force', copy, commit);
  const same = readFileSync(join(copy, 'package-lock.json'), 'utf8') === readFileSync(join(ROOT, 'package-lock.json'), 'utf8');
  if (same) symlinkSync(join(ROOT, 'node_modules'), join(copy, 'node_modules'), 'junction');
  else execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: copy, stdio: 'ignore', shell: process.platform === 'win32' });
}
/** Take the other checkout away again, also when the run is stopped halfway. */
function tidy() {
  if (!copy) return;
  rmSync(join(copy, 'node_modules'), { recursive: true, force: true });
  git('worktree', 'remove', '--force', copy);
  copy = null;
}

// ---- the report ---------------------------------------------------------------------------------

const num = (v, unit) => (v == null ? 'n/a' : `${v.toLocaleString('en-US')}${unit ? ` ${unit}` : ''}`);

function report(before, after, from) {
  const out = ['## verify:game', '', from, ''], overs = [];
  let failed = 0;
  for (const p of parts) {
    const a = before?.[p.name], b = after[p.name];
    out.push(`### ${p.title}`, '');
    if (b.rows.length) out.push('| | Before | After | Budget | |', '| :-- | --: | --: | --: | :-- |');
    for (const r of b.rows) {
      const old = a?.rows.find((x) => x.name === r.name);
      const over = r.max != null && r.value != null && r.value > r.max;
      const worse = over && (opt.strict || (old?.value != null && r.value > old.value * (1 + r.noise) + (r.slack ?? 1e-9)));
      if (over) overs.push(`${p.title}: ${r.name}`);
      if (worse) failed++;
      const text = (x) => (x ? x.text ?? num(x.value, x.unit) : 'n/a');
      out.push(`| ${r.name} | ${text(old)} | ${text(r)} | ${r.maxText ?? (r.max == null ? '' : `\u2264 ${num(r.max, r.unit)}`)} | ${worse ? '**over and worse**' : over ? 'over' : r.max == null ? '' : 'ok'} |`);
    }
    if (b.rows.length) out.push('');
    for (const n of b.notes) out.push(`- ${n}`);
    for (const e of b.errors) out.push(`- ERROR: ${e.replace(/\s+/g, ' ')}`);
    failed += b.errors.length;
    if (a?.errors.length) out.push(`- The commit before had errors here too: ${a.errors[0].replace(/\s+/g, ' ')}`);
    if (b.notes.length || b.errors.length || a?.errors.length) out.push('');
  }
  out.push(failed ? `**Failed:** ${failed} new problems (errors, or numbers over budget that got worse).` : '**Passed:** no errors, and nothing over budget got worse.');
  out.push(`${overs.length} numbers are over the budgets in DESIGN_PRINCIPLES.md. The cloud has no graphics chip: times are the processor's share of a frame, and a real phone has the last word (Settings, Graphics, Speed readout).`, '');
  return { text: out.join('\n'), failed };
}

const { chromium } = playwright();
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
  const before = base ? await playBefore(browser, base) : null;
  const after = await playAll(browser, ROOT, 'after', parts);
  const dirty = git('status', '--porcelain') ? ' with uncommitted changes' : '';
  const now = `${git('rev-parse', '--short', 'HEAD')}${dirty}`;
  const r = report(before, after, base ? `Before: ${base.slice(0, 7)}. After: ${now}.` : `Only ${now}, nothing to compare with.`);
  failed = r.failed;
  writeFileSync(join(OUT, 'report.md'), r.text);
  writeFileSync(join(OUT, 'metrics.json'), JSON.stringify({ base, now, before, after }, null, 1));
  console.log(`\n${r.text}`);
  await sheet(browser, OUT, parts.flatMap((p) => after[p.name].pictures), !!before);
  console.log('Written to .verify/: report.md, before-after.jpg, metrics.json');
} finally {
  await browser.close();
  tidy();
}
process.exit(failed ? 1 : 0);
