// The arithmetic of a crash, compiled to WebAssembly by build.mjs. src/vehicles/softbody.ts and softcrash.ts
// decide what the car can touch and what gives way; the bending in between happens here, 960 times a second.
//
// The frame is a grid of points, 7 across, 4 up and 12 along, stored 8 across so that a row fills two vectors.
// The eighth point of each row weighs nothing and is never moved. Positions are measured from a place near the
// car (`base` in softbody.ts), because single precision is too coarse a kilometre from the middle of the map.
//
// f4 and i4 are vectors of four. The same source gives a build for browsers with and without SIMD.

typedef float f4 __attribute__((vector_size(16)));
typedef float f4u __attribute__((vector_size(16), aligned(4)));
typedef int i4 __attribute__((vector_size(16)));

#define EXPORT(name) __attribute__((export_name(#name))) name
#define SQRT4(x) __builtin_elementwise_sqrt(x)
#define ABS4(x) __builtin_elementwise_abs(x)
#define PICK(c, a, b) ((f4)(((i4)(a) & (c)) | ((i4)(b) & ~(c))))
#define ALL(x) ((f4){x, x, x, x})
/** The built-in ones would need a maths library in the build without SIMD. */
#define MIN4(a, b) least4(a, b)
#define MAX4(a, b) most4(a, b)

enum { BX = 7, SX = 8, BY = 4, BZ = 12, N = SX * BY * BZ, GRID = 9 * 5 * 19 };
enum { MAX_STRUTS = 3072, MAX_FACES = 2048, MAX_POLES = 256, MAX_OTHERS = 64, RING = 2 * (BX + BZ) - 4 };

// ---- shared with TypeScript ------------------------------------------------------------------------

/** Position and speed of every point, one over its mass, its mass, and its place on the new car. The last row may be read past its end. */
static f4 px[N / 4 + 1], py[N / 4 + 1], pz[N / 4 + 1], vx[N / 4 + 1], vy[N / 4 + 1], vz[N / 4 + 1], ease[N / 4 + 1], mass[N / 4], rest_x[N / 4], rest_y[N / 4], rest_z[N / 4];
/** Struts in the order they are worked out: ends, length now and when new, strength, and 1 or 0 for a gap in the row. */
static int strut_a[MAX_STRUTS], strut_b[MAX_STRUTS];
static f4 len[MAX_STRUTS / 4], whole[MAX_STRUTS / 4], bend[MAX_STRUTS / 4], real[MAX_STRUTS / 4];
/** Each group of four: 0 when the ends are neighbours in memory, 1 when they have to be collected. */
static int spread_out[MAX_STRUTS / 4];
static int rings[BY][RING];
static int skin[N], cabin[N];
/** Height of the ground under every point of the skin. */
static float ground[N];
/** What holds a wheel: eight points and their shares; the same for every node of the dent grid. */
static int hub_n[4][8];
static float hub_w[4][8];
static short grid_n[GRID][8];
static float grid_w[GRID][8];
/** Dents, as crumple.ts wants them: shift of every node, and wear. */
static f4 dents[GRID];

typedef struct {
  float nx, ny, nz, off, drift, hold;
  int node, other, wall;
} Face;
typedef struct {
  float x, z, r, vx, vz, top, hold, deep;
  int post, wall, other;
} Pole;
typedef struct {
  float x, z, vx, vz, turn, mass, inertia, struck;
} Other;
typedef struct {
  float radius, floor, sin, cos, drive, lost, load, travel;
} Wheel;
static Face faces[MAX_FACES];
static Pole poles[MAX_POLES];
static Other others[MAX_OTHERS];
static Wheel wheels[4];

static struct {
  // In.
  float quarter, grip, brake, cap;
  // Out: the hardest touch of the step.
  float strength, x, z, nx, nz;
  /** 0 wall, 1 post, 2 car. */
  int kind, wall, post;
  float grind_x, grind_z, grind_speed;
  float folding;
  // The car as a whole, after `frame` and `motion`.
  float origin[3], left[3], up[3], ahead[3], speed[3], spin[3];
  // The cabin when new, for `frame`.
  float middle[3], spread[9];
  int struts, skins, cabins;
} s;

static inline float clamp(float x, float a, float b) { return x < a ? a : x > b ? b : x; }
static inline float least(float a, float b) { return a < b ? a : b; }
static inline float most(float a, float b) { return a > b ? a : b; }
static inline float root(float x) { return __builtin_sqrtf(x); }

#include "drive.h"

/** Where everything is, in the order above. */
static const void *const table[] = {
  px, py, pz, vx, vy, vz, ease, mass, rest_x, rest_y, rest_z, strut_a, strut_b, len, whole, bend, real, spread_out,
  rings, skin, cabin, ground, hub_n, hub_w, grid_n, grid_w, dents, faces, poles, others, wheels, &s, &setup, &now,
};
const void *const *EXPORT(layout)(void) { return table; }

// ---- struts ----------------------------------------------------------------------------------------

static const float STIFF = 5.2e5f, DAMP = 220, DENSE = 0.32f, TAUT = 1.22f, GIVEBACK = 0.4f, SPRUNG = 0.05f, SCRAPE = 0.45f;

#define F(a) ((float *)(a))
static inline f4 least4(f4 a, f4 b) { return PICK(a < b, a, b); }
static inline f4 most4(f4 a, f4 b) { return PICK(a > b, a, b); }
static inline f4 get(const f4 *a, int i) { return *(const f4u *)(F(a) + i); }
static inline void put(f4 *a, int i, f4 x) { *(f4u *)(F(a) + i) = x; }
static inline f4 pick(const f4 *a, const int *i) { return (f4){F(a)[i[0]], F(a)[i[1]], F(a)[i[2]], F(a)[i[3]]}; }
static inline void drop(f4 *a, const int *i, f4 x) { for (int k = 0; k < 4; k++) F(a)[i[k]] = x[k]; }

/** Let the struts push and pull for `h` seconds, and gravity pull. No point appears twice in a group of four. */
static void flex(float h) {
  f4 fastest = ALL(0);
  const f4 hh = ALL(h);
  for (int g = 0, count = s.struts / 4; g < count; g++) {
    const int *a = strut_a + g * 4, *b = strut_b + g * 4;
    const int far = spread_out[g];
    const int i = a[0], j = b[0];
#define END(v, k, idx) (far ? pick(v, idx) : get(v, k))
    f4 ax = END(vx, i, a), ay = END(vy, i, a), az = END(vz, i, a), bx = END(vx, j, b), by = END(vy, j, b), bz = END(vz, j, b);
    const f4 dx = END(px, j, b) - END(px, i, a), dy = END(py, j, b) - END(py, i, a), dz = END(pz, j, b) - END(pz, i, a);
    const f4 l = SQRT4(MAX4(dx * dx + dy * dy + dz * dz, ALL(1e-12f))), w = 1 / l;
    // Speed at which the strut gets longer.
    const f4 rate = ((bx - ax) * dx + (by - ay) * dy + (bz - az) * dz) * w;
    const f4 f0 = STIFF * (l - len[g]), force = ABS4(f0), base = bend[g];
    // Folded metal gets harder, and solid in the end; stretched metal soon goes taut.
    const f4 ratio = len[g] / whole[g];
    const f4 shorter = 1 + (1 - ratio) * 1.4f + MAX4(DENSE + 0.12f - ratio, ALL(0)) * 160;
    const f4 longer = 1 + (ratio - 1) * 3 + MAX4(ratio - TAUT, ALL(0)) * 160;
    const f4 limit = base * PICK(ratio < 1, shorter, longer);
    const i4 folds = (force > base) & (force > limit);
    const f4 bent = PICK(f0 < 0, -limit, limit);
    // Crumpled sheet gives back only a share of the push that bent it.
    const i4 returns = (force > base * SPRUNG) & (f0 * rate < 0) & ~folds;
    f4 f = PICK(folds, bent, PICK(returns, f0 * GIVEBACK, f0));
    len[g] = PICK(folds, l - bent / STIFF, len[g]);
    fastest = MAX4(fastest, (f4)((i4)ABS4(rate) & folds & (real[g] > 0)));
    f = (f + DAMP * rate) * w * real[g] * hh;
    const f4 fa = f * END(ease, i, a), fb = f * END(ease, j, b);
    ax += dx * fa; ay += dy * fa; az += dz * fa;
    bx -= dx * fb; by -= dy * fb; bz -= dz * fb;
    if (far) {
      drop(vx, a, ax); drop(vy, a, ay); drop(vz, a, az);
      drop(vx, b, bx); drop(vy, b, by); drop(vz, b, bz);
    } else {
      put(vx, i, ax); put(vy, i, ay); put(vz, i, az);
      put(vx, j, bx); put(vy, j, by); put(vz, j, bz);
    }
  }
  for (int k = 0; k < 4; k++) s.folding = most(s.folding, fastest[k]);
  const f4 g = ALL(9.81f * h);
  for (int n = 0; n < N / 4; n++) vy[n] -= (f4)((i4)g & (ease[n] > 0));
}

static void travel(float h) {
  for (int n = 0; n < N / 4; n++) {
    px[n] += vx[n] * h;
    py[n] += vy[n] * h;
    pz[n] += vz[n] * h;
  }
}

// ---- what pushes on the car ------------------------------------------------------------------------

/** Remember the hardest touch of the step. */
static void note(float vn, float x, float z, float nx, float nz, int kind, int wall, int post) {
  vn = least(vn, s.cap);
  if (vn <= s.strength) return;
  s.strength = vn;
  s.x = x; s.z = z; s.nx = nx; s.nz = nz;
  s.kind = kind; s.wall = kind == 0 ? wall : -1; s.post = post;
}

static void shove(Other *o, float x, float z, float jx, float jz) {
  o->vx += jx / o->mass;
  o->vz += jz / o->mass;
  o->turn = clamp(o->turn + (jx * (z - o->z) - jz * (x - o->x)) / o->inertia, -6, 6);
}

#define P(a, n) F(a)[n]
/** One point of the frame against a flat face. */
static void press(Face *f, float h) {
  const int n = f->node;
  const float nx = f->nx, ny = f->ny, nz = f->nz;
  const float gap = P(px, n) * nx + P(py, n) * ny + P(pz, n) * nz - f->off;
  if (gap >= 0) return;
  const float vn = P(vx, n) * nx + P(vy, n) * ny + P(vz, n) * nz - f->drift;
  const float m = P(mass, n), want = m * (least(1, -gap * 6) - vn);
  if (want <= 0) return;
  const float j = least(want, f->hold * h), k = j / m;
  Other *o = f->other < 0 ? 0 : others + f->other;
  if (-vn > 0.3f) {
    note(-vn, P(px, n), P(pz, n), nx, nz, o ? 2 : 0, f->wall, -1);
    if (o) o->struck = most(o->struck, -vn);
  }
  P(vx, n) += nx * k;
  P(vy, n) += ny * k;
  P(vz, n) += nz * k;
  // Metal drags along whatever it presses on.
  float tx = P(vx, n) - (o ? o->vx : 0), ty = P(vy, n), tz = P(vz, n) - (o ? o->vz : 0);
  const float along = tx * nx + ty * ny + tz * nz;
  tx -= along * nx;
  ty -= along * ny;
  tz -= along * nz;
  const float slide = root(tx * tx + ty * ty + tz * tz);
  const float rub = slide > 1e-4f ? least(SCRAPE * k, slide) / slide : 0;
  P(vx, n) -= tx * rub;
  P(vy, n) -= ty * rub;
  P(vz, n) -= tz * rub;
  if (o) shove(o, P(px, n), P(pz, n), -nx * j + tx * rub * m, -nz * j + tz * rub * m);
}

/** A pole against the outline of the car at each level. It dents the car between two points. */
static void wrap(Pole *f, float h) {
  float budget = f->hold * h;
  f->deep = 0;
  for (int y = 0; y < BY; y++) {
    const int *ring = rings[y];
    float best = 1e30f, et = 0;
    int ea = 0, eb = 0, inside = 0;
    for (int k = 0; k < RING; k++) {
      const int a = ring[k], b = ring[k + 1 == RING ? 0 : k + 1];
      const float ax = P(px, a) - f->x, az = P(pz, a) - f->z, bx = P(px, b) - f->x, bz = P(pz, b) - f->z;
      if ((az > 0) != (bz > 0) && 0 < ax + ((bx - ax) * -az) / (bz - az)) inside = !inside;
      const float ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez;
      const float t = clamp(-(ax * ex + az * ez) / (l2 > 0 ? l2 : 1), 0, 1);
      const float qx = ax + ex * t, qz = az + ez * t, d = qx * qx + qz * qz;
      if (d < best) {
        best = d;
        ea = a; eb = b; et = t;
      }
    }
    const float d = root(best), depth = inside ? f->r + d : f->r - d;
    if (depth <= 0) continue;
    const float sh = 1 - et, t = et;
    if (P(py, ea) * sh + P(py, eb) * t > f->top) continue;
    float nx = P(px, ea) * sh + P(px, eb) * t - f->x, nz = P(pz, ea) * sh + P(pz, eb) * t - f->z;
    const float l = root(nx * nx + nz * nz);
    if (l < 0.01f) {
      // Right on the outline the direction is lost: push against the motion.
      nx = f->vx - s.speed[0];
      nz = f->vz - s.speed[2];
      const float w = root(nx * nx + nz * nz);
      nx /= w > 0 ? w : 1;
      nz /= w > 0 ? w : 1;
    } else {
      nx /= inside ? -l : l;
      nz /= inside ? -l : l;
    }
    f->deep = most(f->deep, depth);
    const float vn = (P(vx, ea) * sh + P(vx, eb) * t - f->vx) * nx + (P(vz, ea) * sh + P(vz, eb) * t - f->vz) * nz;
    const float ia = sh * P(ease, ea), ib = t * P(ease, eb), give = sh * ia + t * ib;
    const float want = (least(1.5f, depth * 8) - vn) / give;
    if (want <= 0) continue;
    const float j = least(want, budget);
    budget -= j;
    Other *o = f->other < 0 ? 0 : others + f->other;
    if (-vn > 0.3f) {
      note(-vn, f->x, f->z, nx, nz, o ? 2 : f->post >= 0 ? 1 : 0, f->wall, f->post);
      if (o) o->struck = most(o->struck, -vn);
    }
    // Along the pole and around it.
    const float tx = -nz, tz = nx;
    const float slip = (P(vx, ea) * sh + P(vx, eb) * t - f->vx) * tx + (P(vz, ea) * sh + P(vz, eb) * t - f->vz) * tz;
    const float g = clamp(-slip / give, -j * SCRAPE, j * SCRAPE);
    const float jx = nx * j + tx * g, jz = nz * j + tz * g;
    P(vx, ea) += jx * ia;
    P(vz, ea) += jz * ia;
    P(vx, eb) += jx * ib;
    P(vz, eb) += jz * ib;
    if (o) shove(o, f->x, f->z, -jx, -jz);
  }
}

/** Bodywork on the road. */
static void land(void) {
  for (int i = 0; i < s.skins; i++) {
    const int n = skin[i];
    const float gap = P(py, n) - ground[n] - 0.02f;
    if (gap >= 0) continue;
    const float rise = least(1, -gap * 10) - P(vy, n);
    if (rise <= 0) continue;
    if (rise > 2.2f) note(rise, P(px, n), P(pz, n), 0, 0, 0, -1, -1);
    P(vy, n) += rise;
    const float slide = root(P(vx, n) * P(vx, n) + P(vz, n) * P(vz, n));
    if (slide > 1e-4f) {
      const float k = least(SCRAPE * rise, slide) / slide;
      P(vx, n) -= P(vx, n) * k;
      P(vz, n) -= P(vz, n) * k;
    }
    if (slide > s.grind_speed) {
      s.grind_x = P(px, n);
      s.grind_z = P(pz, n);
      s.grind_speed = slide;
    }
  }
}

/** Springs, dampers and tyres. */
static void roll(float h) {
  const float quarter = s.quarter, rate = quarter * 9.81f / 0.07f;
  for (int i = 0; i < 4; i++) {
    Wheel *w = wheels + i;
    w->load = 0;
    w->travel = -0.07f;
    if (w->lost > 0) continue;
    float y = 0, ux = 0, uy = 0, uz = 0;
    for (int c = 0; c < 8; c++) {
      const int n = hub_n[i][c];
      const float k = hub_w[i][c];
      y += P(py, n) * k;
      ux += P(vx, n) * k;
      uy += P(vy, n) * k;
      uz += P(vz, n) * k;
    }
    const float in = w->radius + 0.07f - (y - w->floor);
    if (in <= 0) continue;
    w->travel = clamp(in - 0.07f, -0.07f, 0.09f);
    // The bump stop comes in hard at the end of the travel.
    const float load = most(0, least(rate * in + most(0, in - 0.15f) * rate * 6 - 3400 * uy, 9e4f));
    w->load = load;
    // On its side the car rests on the wall of the tyre, which only rubs.
    const float upright = clamp(s.up[1] * 1.5f, 0, 1);
    float dx = s.ahead[0] * w->cos + s.left[0] * w->sin, dz = s.ahead[2] * w->cos + s.left[2] * w->sin;
    const float l = root(dx * dx + dz * dz);
    dx /= l > 0 ? l : 1;
    dz /= l > 0 ? l : 1;
    const float vf = ux * dx + uz * dz, vs = ux * dz - uz * dx;
    float fs = -vs * quarter * 28, ff = w->drive;
    const float hold = s.brake + 60 + (1 - upright) * load * 0.6f;
    ff -= clamp(vf * quarter * 28, -hold, hold);
    const float f = root(fs * fs + ff * ff), limit = s.grip * (0.6f + 0.4f * upright) * load;
    if (f > limit) {
      fs *= limit / f;
      ff *= limit / f;
    }
    const float jx = (dx * ff + dz * fs) * h, jz = (dz * ff - dx * fs) * h;
    for (int c = 0; c < 8; c++) {
      const int n = hub_n[i][c];
      const float k = hub_w[i][c] * P(ease, n);
      P(vx, n) += jx * k;
      P(vy, n) += load * h * k;
      P(vz, n) += jz * k;
    }
  }
}

/** Advance by `dt` in `fine` parts, with everything in reach laid out in `faces` and `poles`. */
void EXPORT(step)(float dt, int fine, int face_count, int pole_count) {
  s.folding = s.grind_speed = s.strength = 0;
  s.wall = s.post = -1;
  const float h = dt / fine;
  for (int i = 0; i < fine; i++) {
    flex(h);
    roll(h);
    for (int k = 0; k < face_count; k++) press(faces + k, h);
    if (pole_count) {
      // Most poles are only near the car.
      f4 x0 = ALL(1e9f), x1 = ALL(-1e9f), z0 = x0, z1 = x1;
      for (int n = 0; n < N / 4; n++) {
        const i4 on = ease[n] > 0;
        x0 = MIN4(x0, PICK(on, px[n], x0));
        x1 = MAX4(x1, PICK(on, px[n], x1));
        z0 = MIN4(z0, PICK(on, pz[n], z0));
        z1 = MAX4(z1, PICK(on, pz[n], z1));
      }
      for (int k = 1; k < 4; k++) {
        x0[0] = least(x0[0], x0[k]);
        x1[0] = most(x1[0], x1[k]);
        z0[0] = least(z0[0], z0[k]);
        z1[0] = most(z1[0], z1[k]);
      }
      for (int k = 0; k < pole_count; k++) {
        Pole *q = poles + k;
        if (q->x + q->r < x0[0] || q->x - q->r > x1[0] || q->z + q->r < z0[0] || q->z - q->r > z1[0]) q->deep = 0;
        else wrap(q, h);
      }
    }
    land();
    travel(h);
    for (int k = 0; k < face_count; k++) faces[k].off += faces[k].drift * h;
    for (int k = 0; k < pole_count; k++) {
      poles[k].x += poles[k].vx * h;
      poles[k].z += poles[k].vz * h;
    }
  }
}

// ---- the car as a whole ----------------------------------------------------------------------------

/** Something else has moved the car, or pushed it. */
void EXPORT(nudge)(float dx, float dz, float ux, float uz, float turn) {
  for (int n = 0; n < N / 4; n++) {
    const i4 on = ease[n] > 0;
    vx[n] += (f4)((i4)(ux + turn * (pz[n] - s.origin[2])) & on);
    vz[n] += (f4)((i4)(uz - turn * (px[n] - s.origin[0])) & on);
    px[n] += dx;
    pz[n] += dz;
  }
}

/** Measure from another place. */
void EXPORT(shift)(float dx, float dy, float dz) {
  for (int n = 0; n < N / 4; n++) {
    px[n] -= dx;
    py[n] -= dy;
    pz[n] -= dz;
  }
  s.origin[0] -= dx;
  s.origin[1] -= dy;
  s.origin[2] -= dz;
}

/** Take a share of the speed against the push `nx`, `nz` out of the whole car. */
void EXPORT(arrest)(float nx, float nz, float share) {
  for (int n = 0; n < N / 4; n++) {
    const f4 into = MIN4(vx[n] * nx + vz[n] * nz, ALL(0)) * share;
    vx[n] -= nx * into;
    vz[n] -= nz * into;
  }
}

static void unit(float *a) {
  const float l = root(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
  for (int i = 0; i < 3; i++) a[i] /= l > 0 ? l : 1;
}

/** Work out where the car is and which way it faces from its cabin, which bends least. */
void EXPORT(frame)(void) {
  double cx = 0, cy = 0, cz = 0;
  for (int i = 0; i < s.cabins; i++) {
    const int n = cabin[i];
    cx += P(px, n);
    cy += P(py, n);
    cz += P(pz, n);
  }
  cx /= s.cabins;
  cy /= s.cabins;
  cz /= s.cabins;
  float *left = s.left, *up = s.up, *ahead = s.ahead;
  const float *e = s.spread;
  for (int i = 0; i < 3; i++) left[i] = ahead[i] = 0;
  for (int i = 0; i < s.cabins; i++) {
    const int n = cabin[i];
    const float x = P(px, n) - (float)cx, y = P(py, n) - (float)cy, z = P(pz, n) - (float)cz;
    const float rx = P(rest_x, n) - s.middle[0], ry = P(rest_y, n) - s.middle[1], rz = P(rest_z, n) - s.middle[2];
    const float u = rx * e[0] + ry * e[1] + rz * e[2], w = rx * e[6] + ry * e[7] + rz * e[8];
    left[0] += x * u; left[1] += y * u; left[2] += z * u;
    ahead[0] += x * w; ahead[1] += y * w; ahead[2] += z * w;
  }
  unit(ahead);
  const float d = left[0] * ahead[0] + left[1] * ahead[1] + left[2] * ahead[2];
  for (int i = 0; i < 3; i++) left[i] -= ahead[i] * d;
  unit(left);
  up[0] = ahead[1] * left[2] - ahead[2] * left[1];
  up[1] = ahead[2] * left[0] - ahead[0] * left[2];
  up[2] = ahead[0] * left[1] - ahead[1] * left[0];
  const double c[3] = {cx, cy, cz};
  for (int i = 0; i < 3; i++) s.origin[i] = (float)(c[i] - left[i] * s.middle[0] - up[i] * s.middle[1] - ahead[i] * s.middle[2]);
}

static float sum(f4 a) { return a[0] + a[1] + a[2] + a[3]; }

/** Speed and turning speed of the car as a whole. */
void EXPORT(motion)(void) {
  f4 m = ALL(0), x = m, y = m, z = m, ux = m, uy = m, uz = m;
  for (int n = 0; n < N / 4; n++) {
    const f4 w = mass[n];
    m += w;
    x += px[n] * w; y += py[n] * w; z += pz[n] * w;
    ux += vx[n] * w; uy += vy[n] * w; uz += vz[n] * w;
  }
  const float all = sum(m), cx = sum(x) / all, cy = sum(y) / all, cz = sum(z) / all;
  const float sx = s.speed[0] = sum(ux) / all, sy = s.speed[1] = sum(uy) / all, sz = s.speed[2] = sum(uz) / all;
  // Turning about each axis of the car on its own is close enough for something so nearly a box.
  const float *const axes[3] = {s.left, s.up, s.ahead};
  f4 l[3] = {ALL(0), ALL(0), ALL(0)}, i2[3] = {ALL(0), ALL(0), ALL(0)};
  for (int n = 0; n < N / 4; n++) {
    const f4 w = mass[n];
    const f4 rx = px[n] - cx, ry = py[n] - cy, rz = pz[n] - cz, qx = vx[n] - sx, qy = vy[n] - sy, qz = vz[n] - sz;
    const f4 hx = ry * qz - rz * qy, hy = rz * qx - rx * qz, hz = rx * qy - ry * qx;
    const f4 far = rx * rx + ry * ry + rz * rz;
    for (int k = 0; k < 3; k++) {
      const float *a = axes[k];
      const f4 on = rx * a[0] + ry * a[1] + rz * a[2];
      l[k] += w * (hx * a[0] + hy * a[1] + hz * a[2]);
      i2[k] += w * (far - on * on);
    }
  }
  for (int i = 0; i < 3; i++) s.spin[i] = 0;
  for (int k = 0; k < 3; k++) {
    const float w = sum(l[k]) / sum(i2[k]);
    for (int i = 0; i < 3; i++) s.spin[i] += axes[k][i] * w;
  }
}

/** Shift of every point on the car itself: now, and what the dent grid has been told of. */
static f4 shown[N], fresh[N];

static void settle(f4 *out) {
  const float *o = s.origin, *l = s.left, *u = s.up, *a = s.ahead;
  for (int n = 0; n < N; n++) {
    if (P(ease, n) <= 0) continue;
    const float x = P(px, n) - o[0], y = P(py, n) - o[1], z = P(pz, n) - o[2];
    out[n] = (f4){x * l[0] + y * l[1] + z * l[2] - P(rest_x, n), x * u[0] + y * u[1] + z * u[2] - P(rest_y, n), x * a[0] + y * a[1] + z * a[2] - P(rest_z, n), 0};
  }
}

/** The dents are right as they are: a crash starts from here. */
void EXPORT(begin)(void) { settle(shown); }

/** Hand the shape of the frame on to the dent grid that the bodywork follows. Returns 1 when it has changed. */
int EXPORT(follow)(void) {
  settle(fresh);
  f4 moved = ALL(0);
  for (int n = 0; n < N; n++) moved = MAX4(moved, ABS4(fresh[n] - shown[n]));
  // Trembling of a few tenths of a millimetre is not worth a new shape.
  if (moved[0] < 4e-4f && moved[1] < 4e-4f && moved[2] < 4e-4f) return 0;
  static float wear[N];
  for (int n = 0; n < N; n++) wear[n] = 0;
  for (int g = 0; g < s.struts / 4; g++) {
    const f4 bent = ABS4(len[g] / whole[g] - 1);
    for (int k = 0; k < 4; k++) {
      if (bent[k] < 0.02f || real[g][k] <= 0) continue;
      const int a = strut_a[g * 4 + k], b = strut_b[g * 4 + k];
      wear[a] = most(wear[a], bent[k]);
      wear[b] = most(wear[b], bent[k]);
    }
  }
  for (int n = 0; n < N; n++) {
    const f4 now = fresh[n];
    fresh[n] = now - shown[n];
    fresh[n][3] = wear[n];
    shown[n] = now;
  }
  for (int q = 0; q < GRID; q++) {
    f4 d = ALL(0);
    for (int c = 0; c < 8; c++) d += fresh[grid_n[q][c]] * grid_w[q][c];
    const float worn = most(dents[q][3], least(1, (d[3] - 0.03f) * 1.25f));
    d[3] = 0;
    dents[q] += d;
    dents[q][3] = worn;
  }
  return 1;
}
