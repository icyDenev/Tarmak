// What runs inside the page. Each function is sent to the browser as text, so it can only use what it is given.

/** Before the game: counts what is drawn, makes chance repeatable and hands the clock to us. */
export function instrument(settings) {
  localStorage.setItem('tarmak-settings', JSON.stringify(settings));
  // The size of the window cannot be changed in full screen here.
  Element.prototype.requestFullscreen = async () => {};
  // Few pixels while loading and counting, since the shapes drawn are the same; full sharpness for the screenshot.
  window.__sharp = 0.15;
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
  window.__now = clock;
  window.__clock = null;
  // Our own clock moves a little with every look at it, so that work with a time limit gets the same amount done each time.
  performance.now = () => (window.__clock === null ? clock() : (window.__clock += 0.2));
  // Answers from background threads arrive in the order of the questions, however fast each thread is.
  const asked = [];
  window.__asked = asked;
  const Thread = window.Worker;
  window.Worker = class extends Thread {
    set onmessage(f) {
      super.onmessage = (e) => {
        const mine = e.data?.id === undefined ? null : asked.find((q) => q.w === this && q.id === e.data.id);
        if (!mine) return f?.call(this, e);
        mine.answer = () => f?.call(this, e);
        while (asked[0]?.answer) asked.shift().answer();
      };
    }
    postMessage(m, ...rest) {
      if (m?.id !== undefined && 'far' in m) asked.push({ w: this, id: m.id, answer: null });
      super.postMessage(m, ...rest);
    }
  };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (f) => (window.__hold ? 0 : raf(f));
  const n = (window.__drawn = { calls: 0, triangles: 0, visible: 0, inView: false, bytes: 0, links: 0, shares: {}, share: null });
  window.__programs = [];
  /** Set while frames are only counted: shapes are handed over as always, but not drawn, which is most of the work without a graphics chip. */
  window.__blind = false;
  const SKIP = Symbol('skip');
  const tally = (mode, count, times = 1) => {
    const t = (mode === 4 ? count / 3 : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0) * times;
    n.calls++;
    n.triangles += t;
    if (n.inView) n.visible += t;
    const s = (n.shares[n.share ?? 'effects'] ??= [0, 0]);
    s[0]++;
    if (n.inView) s[1] += t;
    return window.__blind ? SKIP : undefined;
  };
  const G = WebGL2RenderingContext.prototype;
  const wrap = (o, name, before) => {
    const real = o[name];
    o[name] = function (...a) {
      if (before.call(this, ...a) === SKIP) return;
      return real.apply(this, a);
    };
  };
  wrap(G, 'drawArrays', (m, _f, c) => tally(m, c));
  wrap(G, 'drawElements', (m, c) => tally(m, c));
  wrap(G, 'drawRangeElements', (m, _s, _e, c) => tally(m, c));
  wrap(G, 'drawArraysInstanced', (m, _f, c, i) => tally(m, c, i));
  wrap(G, 'drawElementsInstanced', (m, c, _t, _o, i) => tally(m, c, i));
  wrap(G, 'linkProgram', function (p) {
    n.links++;
    window.__programs.push([this, p]);
  });
  wrap(G, 'bufferData', (_t, data) => { if (typeof data !== 'number') n.bytes += data?.byteLength ?? 0; });
  wrap(G, 'bufferSubData', (_t, _o, data, _from, length) => { n.bytes += length ? length * data.BYTES_PER_ELEMENT : data.byteLength; });
  for (const name of ['texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D', 'compressedTexImage2D', 'compressedTexSubImage2D']) wrap(G, name, (...a) => {
    const data = a.find((x) => ArrayBuffer.isView(x)), image = a.find((x) => x && typeof x === 'object' && x.width && !ArrayBuffer.isView(x));
    n.bytes += data ? data.byteLength : image ? image.width * image.height * 4 : 0;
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
        return tally(4, sum * 3);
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

  /** Once the game runs: tell apart who draws, and offer frames one at a time. */
  window.__kit = (blind = false) => {
    if (window.__ready) return window.__ready;
    const t = window.tarmak, { pipeline } = t, r = pipeline.renderer;
    const gl = r.getContext();
    let pass = null;
    const during = (o, name, inView) => {
      if (!o) return;
      const render = o.render;
      o.render = function (...a) {
        const was = [pass, n.inView];
        pass = name;
        n.inView = inView;
        try { return render.apply(this, a); } finally { [pass, n.inView] = was; }
      };
    };
    // What the camera sees is what its own pass draws, without the shadow maps that three.js fills on the way.
    during(pipeline.renderPass, 'view', true);
    during(r.shadowMap, 'shadows', false);
    during(pipeline.reflection, 'mirror', false);
    const known = new Map();
    /** Whose budget an object is on. Anything can say so itself with userData.share. */
    const owner = (o) => {
      const { game } = t;
      if (!game) return 'player';
      const { city, fleet, playerCar } = game;
      for (let q = o; q; q = q.parent) {
        if (q.userData.share) return q.userData.share;
        if (q === city.ground) return 'ground';
        if (q === fleet?.group) return 'cars';
        if (q === playerCar?.root) return 'player';
        if (q === city.group) return o.material === city.wallMat ? 'buildings' : 'props';
      }
      return 'effects';
    };
    const draw = r.renderBufferDirect;
    r.renderBufferDirect = function (...a) {
      const o = a[4];
      if (pass === 'view') {
        if (!known.has(o)) known.set(o, owner(o));
        n.share = known.get(o);
      } else n.share = pass;
      try { return draw.apply(this, a); } finally { n.share = null; }
    };
    const glErrors = new Set();
    const steps = { most: 0, now: 0 };
    const { session } = t.game ?? {};
    if (typeof session?.step === 'function') {
      const step = session.step;
      session.step = function (...a) {
        steps.now++;
        return step.apply(this, a);
      };
    }
    window.__restart();
    window.__clock = 1e6;
    const log = [];
    return (window.__ready = {
      log, steps, glErrors,
      /** Draw one frame of `dt` seconds and write down what it took. */
      async frame(dt, phase = 'drive') {
        for (let i = 0; i < 4000 && window.__asked.length; i++) await new Promise((f) => setTimeout(f, 5));
        window.__clock += dt * 1000;
        n.calls = n.triangles = n.visible = n.bytes = n.links = 0;
        n.shares = {};
        steps.now = 0;
        // One in twelve is drawn after all, to catch errors that only drawing shows.
        window.__blind = blind && log.length % 12 !== 0;
        t.frame(dt);
        window.__blind = false;
        steps.most = Math.max(steps.most, steps.now);
        log.push({ phase, calls: n.calls, triangles: Math.round(n.triangles), visible: Math.round(n.visible), bytes: n.bytes, links: n.links, steps: steps.now, shares: n.shares });
        n.shares = {};
        for (let e = gl.getError(); e; e = gl.getError()) glErrors.add('0x' + e.toString(16));
        await new Promise((f) => setTimeout(f, 0));
      },
      /** Look closely at every shader: does it work, and how many textures does it read? */
      shaders() {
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
        return { samplers, broken, programs };
      },
      /** Full sharpness, for a picture that people look at. */
      sharpen(scale = 2) {
        window.__sharp = scale;
        pipeline.resize();
      },
      key(code, on) {
        window.dispatchEvent(new KeyboardEvent(on ? 'keydown' : 'keyup', { code, key: code, bubbles: true }));
      },
      result: () => ({ log, glErrors: [...glErrors], steps: session && typeof session.step === 'function' ? steps.most : null }),
    });
  };
}

/** A still scene: drives on by a fixed number of equal steps and reports the busiest picture. */
export async function still({ frames, at, garage }) {
  const kit = window.__kit(true), t = window.tarmak, { pipeline } = t, q = pipeline.q ?? {};
  if (at) {
    const [x, z, yaw = 0] = at.split('/').map(Number);
    const v = t.game.session.player;
    await t.game.city.load?.(x, z, () => {});
    v.place(x, z, yaw);
    t.game.rig.snap(v);
  }
  for (let i = 0; i < frames; i++) await kit.frame(1 / 20);
  const { log, glErrors } = kit.result();
  const most = (k) => Math.max(...log.map((f) => f[k]));
  const { samplers, broken, programs } = kit.shaders();
  kit.sharpen();
  t.frame(1 / 60);
  t.frame(1 / 60);
  pipeline.renderer.getContext().finish();
  const info = pipeline.renderer.info.memory;
  const post = [];
  if (q.bloomLevels) post.push('bloom');
  if (q.volumetric) post.push('volumetric light');
  if (q.occlusion) post.push('ambient occlusion');
  if (q.lens) post.push('depth of field and motion blur');
  if (q.aberration) post.push('colour fringes');
  return {
    calls: most('calls'), triangles: most('triangles'), visible: most('visible'), samplers, broken, programs, glErrors,
    geometries: info.geometries, textures: info.textures, dpr: pipeline.renderer.getPixelRatio(),
    // The garage has lights of its own; the shadow setting is about the sun.
    shadow: garage ? null : q.shadow ?? null, post,
  };
}

/** Along the streets at 40 m/s, always the same way. `skip` metres pass before counting starts. */
export async function route({ frames, skip }) {
  const kit = window.__kit(true), { game } = window.tarmak;
  const v = game.session.player, g = game.city.map.graph;
  // The car is moved by hand, so it must not run into anyone.
  game.session.collide = () => {};
  let e = g.edges[g.nearest(v.x, v.z, 60, (q) => q.drivable).edge], s = 0;
  const used = new Set([e]);
  const ahead = (metres) => {
    for (s += metres; s > e.len;) {
      s -= e.len;
      const end = g.at(e, e.len), far = (q) => { const c = g.at(q, 0); return Math.hypot(c.x - end.x, c.z - end.z); };
      e = g.edges.filter((q) => q.drivable && !used.has(q)).reduce((a, b) => (far(b) < far(a) ? b : a));
      used.add(e);
    }
    const c = g.at(e, s);
    v.place(c.x, c.z, Math.atan2(c.dx, c.dz));
  };
  if (skip) {
    ahead(skip);
    await game.city.load?.(v.x, v.z, () => {});
  }
  game.rig.snap(v);
  for (let i = 0; i < 6; i++) await kit.frame(1 / 20, 'settle');
  for (let i = 0; i < frames; i++) {
    ahead(2);
    await kit.frame(1 / 20);
  }
  kit.sharpen();
  for (let i = 0; i < 3; i++) window.tarmak.frame(1 / 60);
  return kit.result();
}

/** Flat out with more and more police behind. */
export async function chase({ frames }) {
  const kit = window.__kit(true), { heat } = window.tarmak.game.session;
  for (let i = 0; i < 6; i++) await kit.frame(1 / 20, 'settle');
  kit.key('KeyW', true);
  for (let i = 0; i < frames; i++) {
    heat.level = Math.min(5, 1 + Math.floor((i / frames) * 6));
    await kit.frame(1 / 20);
  }
  kit.key('KeyW', false);
  kit.sharpen();
  for (let i = 0; i < 3; i++) window.tarmak.frame(1 / 60);
  return kit.result();
}

/** Into a wall, a lamp and a bench, then a slide and every time of day. `picture` takes a screenshot. */
export async function crash() {
  const kit = window.__kit(true), t = window.tarmak, { game } = t, { session, city } = game, v = session.player;
  const out = { wall: null, lamp: null, bench: null };
  for (let i = 0; i < 4; i++) await kit.frame(1 / 30, 'settle');
  const hidden = document.getElementById('ui').style;
  /** Drive at 60 km/h from (x, z) towards (tx, tz) until `hit` says so. */
  const run = async (x, z, tx, tz, hit, phase) => {
    session.resetToRoad();
    v.place(x, z, Math.atan2(tx - x, tz - z));
    const l = Math.hypot(tx - x, tz - z);
    v.vx = ((tx - x) / l) * 17;
    v.vz = ((tz - z) / l) * 17;
    game.rig.snap(v);
    kit.key('KeyW', true);
    let done = false;
    for (let i = 0; i < 55 && !done; i++) {
      await kit.frame(1 / 30, phase);
      done = hit();
    }
    for (let i = 0; done && i < 24; i++) await kit.frame(1 / 30, phase);
    kit.key('KeyW', false);
    return done;
  };
  const photo = async (name) => {
    hidden.visibility = 'hidden';
    kit.sharpen();
    t.frame(1 / 60);
    t.frame(1 / 60);
    await window.__picture(name);
    hidden.visibility = '';
    kit.sharpen(0.15);
  };
  const near = (a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z);

  const walls = [];
  for (const [r] of city.outlines().buildings) for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length, dx = r[j] - r[i], dz = r[j + 1] - r[i + 1], l = Math.hypot(dx, dz);
    if (l > 9) for (const k of [1, -1]) walls.push({ x: (r[i] + r[j]) / 2, z: (r[i + 1] + r[j + 1]) / 2, nx: (dz / l) * k, nz: (-dx / l) * k });
  }
  const { crumple } = session.damage;
  for (const w of walls.sort(near).slice(0, 14)) {
    if (!(await run(w.x + w.nx * 10, w.z + w.nz * 10, w.x, w.z, () => session.soft.active || crumple.touched, 'crash'))) continue;
    out.wall = { damaged: !!crumple.touched, engine: session.damage.engine, radiator: session.damage.radiator };
    if (out.wall.damaged) break;
  }
  await photo('wall');

  for (const [name, kind] of [['lamp', 'lamp'], ['bench', 'extra']]) {
    const items = [...(city.fields.get(kind)?.items.values() ?? [])].filter((p) => p && p.post !== undefined && !p.down);
    for (const p of items.sort(near).slice(0, 8)) {
      const way = p.yaw + Math.PI / 2, before = p.lean ?? 0;
      if (!(await run(p.x - Math.sin(way) * 9, p.z - Math.cos(way) * 9, p.x, p.z, () => p.down || (p.lean ?? 0) > before, 'crash'))) continue;
      out[name] = p.down ? 'broken' : 'bent';
      break;
    }
    if (out[name]) await photo(name);
  }

  session.resetToRoad();
  game.rig.snap(v);
  v.vx = Math.sin(v.yaw) * 18;
  v.vz = Math.cos(v.yaw) * 18;
  kit.key('Space', true);
  for (let i = 0; i < 25; i++) await kit.frame(1 / 30, 'slide');
  kit.key('Space', false);
  for (const time of ['golden', 'night', 'day']) {
    game.setTime(time);
    for (let i = 0; i < 3; i++) await kit.frame(1 / 30, 'time of day');
  }
  return { ...kit.result(), ...out };
}

/** Against a wall on a slow phone: how long does one slow frame keep the game slow? */
export async function pacing() {
  const t = window.tarmak, { game } = t, { session, city } = game, v = session.player;
  window.__clock = null;
  const walls = [];
  for (const [r] of city.outlines().buildings) for (let i = 0; i < r.length; i += 2) {
    const j = (i + 2) % r.length, dx = r[j] - r[i], dz = r[j + 1] - r[i + 1], l = Math.hypot(dx, dz);
    if (l > 9) for (const k of [1, -1]) walls.push({ x: (r[i] + r[j]) / 2, z: (r[i + 1] + r[j + 1]) / 2, nx: (dz / l) * k, nz: (-dx / l) * k });
  }
  walls.sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));
  let steps = 0;
  const known = typeof session.step === 'function';
  if (known) {
    const step = session.step;
    session.step = function (...a) { steps++; return step.apply(this, a); };
  }
  const pedals = { steer: 0, throttle: 1, brake: 0, handbrake: false };
  for (const w of walls.slice(0, 14)) {
    session.resetToRoad();
    v.place(w.x + w.nx * 8, w.z + w.nz * 8, Math.atan2(-w.nx, -w.nz));
    v.vx = -w.nx * 18;
    v.vz = -w.nz * 18;
    for (let i = 0; i < 40 && !session.soft.active; i++) session.update(1 / 60, pedals);
    if (session.soft.active) break;
  }
  if (!session.soft.active) return null;
  steps = 0;
  // Drawing takes 8 ms on this phone; the rest is what the physics really took.
  let passed = 0.1, most = 0, slow = 0;
  for (let i = 0; i < 30; i++) {
    steps = 0;
    const a = window.__now();
    session.update(Math.min(0.1, passed), pedals);
    passed = Math.max(1 / 60, (window.__now() - a + 8) / 1000);
    most = Math.max(most, steps);
    if (passed > 1 / 30) slow++;
  }
  return { steps: known ? most : null, slow };
}

/** Places worth a close look near the road, for pictures from 3 to 8 m. */
export async function closeUps({ subjects }) {
  const kit = window.__kit(), t = window.tarmak, { game, pipeline } = t, { city, session } = game, v = session.player;
  const missing = [];
  const go = async (x, z) => {
    const p = city.map.graph.nearest(x, z, 300, (e) => e.drivable);
    await city.load?.(x, z, () => {});
    if (p) v.place(p.x, p.z, 0);
    v.vx = v.vz = 0;
    game.rig.snap(v);
  };
  for (const what of subjects) {
    let spot = null;
    if (what === 'car') {
      for (let i = 0; i < 3; i++) await kit.frame(1 / 30);
      const c = [...session.traffic.cars, ...city.parked.filter((p) => !p.gone)].sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z)).find((a) => Math.hypot(a.x - v.x, a.z - v.z) > 8);
      if (c) spot = { x: c.x, z: c.z, y: 0.7, dx: Math.sin(c.yaw + 0.7), dz: Math.cos(c.yaw + 0.7), d: 5.2, up: 1.5 };
    } else if (what === 'shop') {
      const found = [];
      for (const [r] of city.outlines().buildings) for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length, dx = r[j] - r[i], dz = r[j + 1] - r[i + 1], l = Math.hypot(dx, dz);
        if (l < 9) continue;
        const x = (r[i] + r[j]) / 2, z = (r[i + 1] + r[j + 1]) / 2;
        const p = city.map.graph.nearest(x, z, 14, (e) => e.drivable);
        if (p) found.push({ x, z, p });
      }
      found.sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z));
      const f = found[0];
      if (f) {
        const l = Math.hypot(f.p.x - f.x, f.p.z - f.z) || 1;
        spot = { x: f.x, z: f.z, y: 2.2, dx: (f.p.x - f.x) / l, dz: (f.p.z - f.z) / l, d: 8, up: 1.8 };
      }
    } else {
      const items = () => [...(city.fields.get(what)?.items.values() ?? [])].filter((p) => p && p.sx);
      let f = items().sort((a, b) => Math.hypot(a.x - v.x, a.z - v.z) - Math.hypot(b.x - v.x, b.z - v.z))[0];
      const list = city.map.details?.statues ?? [];
      if (!f && what === 'statue' && list.length) {
        await go(list[0], list[1]);
        f = items()[0];
      }
      if (f) {
        await go(f.x, f.z);
        spot = { x: f.x, z: f.z, y: f.y + 1.6 * f.sy, abs: true, dx: 0.6, dz: 0.8, d: 6.5, up: 2.4 };
      }
    }
    if (!spot) {
      missing.push(what);
      continue;
    }
    for (let i = 0; i < 4; i++) await kit.frame(1 / 30);
    document.getElementById('ui').style.visibility = 'hidden';
    const cam = pipeline.camera;
    const foot = spot.abs ? spot.y - 1.6 : (v.h > -1e3 ? v.h : 0);
    const shots = { x: spot.x + spot.dx * spot.d, z: spot.z + spot.dz * spot.d };
    for (const time of ['day', 'night']) {
      game.setTime(time);
      for (let i = 0; i < 5; i++) {
        // The last two are for the picture.
        if (i === 3) kit.sharpen(1.5);
        cam.position.set(shots.x, foot + spot.up, shots.z);
        cam.up.set(0, 1, 0);
        cam.lookAt(spot.x, spot.abs ? spot.y : foot + spot.y, spot.z);
        cam.updateMatrixWorld();
        window.__clock += 33;
        game.render(1 / 30);
      }
      await window.__picture(`${what}-${time}`);
      kit.sharpen(0.15);
    }
    game.setTime('day');
  }
  return { missing, ...kit.result(), ...kit.shaders() };
}

/** Time for the game and for handing the picture over, frame by frame. Only the processor's share. */
export async function speed({ frames }) {
  const t = window.tarmak, gl = t.pipeline.renderer.getContext(), took = [];
  window.__clock = null;
  window.__restart();
  for (let i = 0; i < frames + 15; i++) {
    const a = window.__now();
    t.frame(1 / 60);
    if (i >= 15) took.push(window.__now() - a);
    gl.finish();
    await new Promise((r) => setTimeout(r, 0));
  }
  return took;
}

/** Every text and control on the screen, with what covers what. */
export function layout({ driving }) {
  const W = innerWidth, H = innerHeight, ui = document.getElementById('ui');
  const shown = (e) => {
    for (let q = e; q && q !== document.body; q = q.parentElement) {
      const s = getComputedStyle(q);
      if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity < 0.05) return false;
    }
    return true;
  };
  const scrolls = (e) => {
    const s = getComputedStyle(e);
    return { x: /auto|scroll/.test(s.overflowX), y: /auto|scroll/.test(s.overflowY), clip: /auto|scroll|hidden/.test(s.overflow), s };
  };
  /** The part of a box that its scrolling parents let through. */
  const clipped = (e, r) => {
    let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom];
    for (let q = e.parentElement; q && q !== document.body; q = q.parentElement) if (scrolls(q).clip) {
      const c = q.getBoundingClientRect();
      [l, t, rr, b] = [Math.max(l, c.left), Math.max(t, c.top), Math.min(rr, c.right), Math.min(b, c.bottom)];
    }
    return { l, t, r: rr, b };
  };
  const boxes = [], name = (e) => (e.getAttribute('aria-label') || e.getAttribute('arialabel') || e.title || e.textContent || e.getAttribute('class') || e.tagName).trim().replace(/\s+/g, ' ').slice(0, 28);
  const CONTROL = 'button, input, select, a, [role=slider], canvas';
  for (const e of ui.querySelectorAll(CONTROL)) {
    if (!shown(e) || (e.tagName === 'CANVAS' && e.closest('button'))) continue;
    // A link that runs over two lines is two boxes.
    for (const full of e.tagName === 'A' ? e.getClientRects() : [e.getBoundingClientRect()])
      if (full.width >= 1 && full.height >= 1) boxes.push({ e, kind: 'control', name: name(e), full, ...clipped(e, full) });
  }
  const walk = document.createTreeWalker(ui, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const e = node.parentElement;
    if (!node.textContent.trim() || !shown(e) || e.closest('button, a')) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const full of range.getClientRects())
      if (full.width >= 1 && full.height >= 1) boxes.push({ e, kind: 'text', name: node.textContent.trim().slice(0, 28), full, ...clipped(e, full) });
  }
  const seen = boxes.filter((b) => b.r - b.l > 1 && b.b - b.t > 1);
  const overlap = [], outside = [], small = [], middle = [];
  const modal = ui.querySelector('.modal');
  const top = seen.filter((b) => !modal || modal.contains(b.e));
  top.forEach((a, i) => top.slice(i + 1).forEach((b) => {
    if (a.e.contains(b.e) || b.e.contains(a.e)) return;
    if (Math.min(a.r, b.r) - Math.max(a.l, b.l) > 2 && Math.min(a.b, b.b) - Math.max(a.t, b.t) > 3) overlap.push(`${a.name} / ${b.name}`);
  }));
  for (const b of top) if (b.l < -1 || b.t < -1 || b.r > W + 1 || b.b > H + 1) outside.push(b.name);
  // A row that goes on past the edge has to show that it does: a scroll bar, or an edge that fades out.
  for (const e of ui.querySelectorAll('*')) {
    const { x, y, s } = scrolls(e);
    if (!shown(e) || !((x && e.scrollWidth > e.clientWidth + 2) || (y && e.scrollHeight > e.clientHeight + 2))) continue;
    if (s.scrollbarWidth === 'none' && s.maskImage === 'none') outside.push(`${e.className || e.tagName} goes on without a sign`);
  }
  if (driving) for (const b of top) {
    if (b.kind === 'control' && b.e.matches('button, [role=slider]') && (b.full.width < 47.5 || b.full.height < 47.5)) small.push(`${b.name} ${Math.round(b.full.width)}\u00d7${Math.round(b.full.height)}`);
    const w = Math.min(b.r, W * 0.8) - Math.max(b.l, W * 0.2), h = Math.min(b.b, H * 0.8) - Math.max(b.t, H * 0.2);
    if (w > 0 && h > 0 && w * h > 0.25 * (b.r - b.l) * (b.b - b.t)) middle.push(b.name);
  }
  const keys = matchMedia('(pointer: coarse)').matches ? [...ui.querySelectorAll('kbd')].filter(shown).map((k) => k.textContent) : [];
  if (/\bW A S D\b/.test(top.filter((b) => b.kind === 'text' && b.e.tagName !== 'KBD').map((b) => b.name).join(' '))) keys.push('W A S D');
  const texts = [];
  const walk2 = [...seen.filter((b) => b.kind === 'text').map((b) => ({ e: b.e, b })), ...seen.filter((b) => b.e.matches('button, a') && b.e.textContent.trim()).map((b) => ({ e: b.e, b }))];
  for (const { e, b } of walk2) {
    if (modal && !modal.contains(e)) continue;
    const s = getComputedStyle(e), size = parseFloat(s.fontSize);
    texts.push({ name: b.name, color: s.color, large: size >= 24 || (size >= 18.5 && +s.fontWeight >= 700), box: [b.l, b.t, b.r, b.b].map(Math.round) });
  }
  const view = document.getElementById('view').getBoundingClientRect(), root = ui.firstElementChild?.getBoundingClientRect();
  const fits = (r) => !!r && Math.abs(r.width - W) < 2 && Math.abs(r.height - H) < 2;
  return { overlap, outside, small, middle, keys, texts, fills: fits(view) && fits(root), size: [W, H, Math.round(view.width), Math.round(view.height)] };
}

/** How well texts stand out from the pixels behind them. `image` is a screenshot without the texts. */
export async function contrast({ image, texts, scale }) {
  const bitmap = await createImageBitmap(await (await fetch(image)).blob());
  const c = new OffscreenCanvas(bitmap.width, bitmap.height), g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bitmap, 0, 0);
  const lum = (r, gg, b) => {
    const f = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b);
  };
  const bad = [];
  for (const t of texts) {
    const [l, top, r, b] = t.box.map((v) => Math.round(v * scale));
    const w = Math.min(r, bitmap.width) - Math.max(0, l), h = Math.min(b, bitmap.height) - Math.max(0, top);
    if (w < 2 || h < 2) continue;
    const [cr, cg, cb] = t.color.match(/[\d.]+/g).map(Number), ink = lum(cr, cg, cb);
    const { data } = g.getImageData(Math.max(0, l), Math.max(0, top), w, h), ratios = [];
    for (let i = 0; i < data.length; i += 4) {
      const p = lum(data[i], data[i + 1], data[i + 2]);
      ratios.push((Math.max(p, ink) + 0.05) / (Math.min(p, ink) + 0.05));
    }
    // The worst tenth decides: a few odd pixels do not make a word hard to read.
    const worst = ratios.sort((x, y) => x - y)[Math.floor(ratios.length / 10)];
    if (worst < (t.large ? 3 : 4.5)) bad.push(`${t.name} ${worst.toFixed(1)}`);
  }
  return bad;
}
