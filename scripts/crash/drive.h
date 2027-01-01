// What turns the wheels of the player's car and what it stands on: engine, clutch, gearbox, differentials, brakes,
// cooling and springs. Part of crash.c, so that it shares its memory; src/mechanics/drivetrain.ts fills in `setup`
// and the first half of `now` before each step and reads the second half after it.
//
// It works out how hard each wheel pushes. How the car turns is left to the forgiving tyre model in physics.ts,
// which is told how evenly the springs share the weight (`hold`) and how the wheels twist the car (`turn`).
//
// Wheels: front left, front right, rear left, rear right. x points to the car's left, z ahead, turning left is positive.

enum { GEARS = 11, CURVE = 9, PARTS_OF_STEP = 4 };

static struct {
  // The car: kilograms, metres, share of the weight on the front wheels, turning inertia, inertia of one wheel.
  float mass, base, track, tall, front, inertia, radius, rim;
  // The engine: newton-metres at full throttle at equal steps up to the limit, radians per second, kg m2.
  float torque[CURVE], idle, limit, flywheel, drag;
  // Share that a compressor adds, and how fast it gets going.
  float boost, spool;
  // Turns of the engine per turn of the wheel, reverse first, then from the lowest gear up.
  float ratio[GEARS], gears, change, carry, efficient, clutch;
  // Share of the push at the front wheels; how hard a differential holds its two wheels together under power and off it, and what it holds anyway; what it can move to the outer wheel.
  float ahead, lock_on, lock_off, lock_always, steer;
  // Watts per degree, joules per degree.
  float radiator, block;
  // Newton-metres per wheel, front and rear: full pedal. Joules and watts per degree for the two discs of an axle. Degrees at which the pads fade.
  float stop[2], disc[2], air[2], fade;
  // Per wheel, front and rear: N/m, Ns/m, N/m against leaning, metres up to the bump stop.
  float spring[2], damper[2], bar[2], travel[2];
  // Share of the leaning that the front took when the car was new, its height then, grip along the car, and how much more of it there is for pulling than for braking.
  float even, was_tall, mu, bite;
  // Slip at which the engine is held back.
  float assist;
} setup;

static struct {
  // In: pedals, 1 for the handbrake, -1 to go backwards, steering, motion of the car, grip, and what damage has left.
  float throttle, brake, hand, way, steer, speed, turning, across, along, grip, power, dead, cooling, coolant;
  float keep[4], bump[4];
  // Out: m/s2 from the engine and from the brakes, rad/s2, share of the grip left front and rear.
  float push, slow, turn, hold[2];
  float force[4], load[4], travel[4], spin[4];
  float engine, gear, shift, pressure, heat, disc[2], slip, pitch, roll, heave;
  float pitching, rolling, heaving;
} now;

/** As when it was parked with a warm engine. */
void EXPORT(ready)(void) {
  float *out = &now.push;
  for (float *p = out; p < (float *)(&now + 1); p++) *p = 0;
  now.hold[0] = now.hold[1] = now.gear = 1;
  now.engine = setup.idle;
  now.heat = 88;
  now.disc[0] = now.disc[1] = 60;
}

static inline float size(float x) { return x < 0 ? -x : x; }
static inline float mix(float a, float b, float t) { return a + (b - a) * t; }

/** The body on its springs. */
static void sway(float h) {
  const float g = 9.81f, fz = setup.base * (1 - setup.front), rz = -setup.base * setup.front, half = setup.track / 2;
  float lift = 0, nod = -setup.mass * now.along * setup.tall, lean = setup.mass * now.across * setup.tall;
  float in[4], rate[4];
  for (int i = 0; i < 4; i++) {
    const float z = i < 2 ? fz : rz, x = i & 1 ? -half : half;
    in[i] = now.bump[i] - (now.heave - now.pitch * z + now.roll * x);
    rate[i] = -(now.heaving - now.pitching * z + now.rolling * x);
  }
  for (int i = 0; i < 4; i++) {
    const int a = i >> 1;
    const float z = a ? rz : fz, x = i & 1 ? -half : half, still = setup.mass * g * (a ? 1 - setup.front : setup.front) / 2;
    const float past = most(0, size(in[i]) - setup.travel[a]) * (in[i] < 0 ? -1 : 1);
    float f = setup.spring[a] * (in[i] + past * 5) + setup.damper[a] * rate[i] + setup.bar[a] * (in[i] - in[i ^ 1]);
    // A wheel in the air pulls on nothing.
    f = most(f, -still);
    now.load[i] = still + f;
    now.travel[i] = in[i];
    lift += f;
    nod -= f * z;
    lean += f * x;
  }
  now.heaving += lift / setup.mass * h;
  now.pitching += nod / (setup.mass * 1.25f) * h;
  now.rolling += lean / (setup.mass * 0.36f) * h;
  now.heave = clamp(now.heave + now.heaving * h, -0.14f, 0.14f);
  now.pitch = clamp(now.pitch + now.pitching * h, -0.11f, 0.11f);
  now.roll = clamp(now.roll + now.rolling * h, -0.13f, 0.13f);
}

/** A tyre that carries one wheel's share of two grips worse the more uneven the two are: that is how springs and bars shift the balance. */
static void balance(void) {
  const float all = setup.mass * size(now.across) * setup.was_tall / setup.track;
  for (int a = 0; a < 2; a++) {
    const float *n = now.load + a * 2, both = most(1, n[0] + n[1]);
    const float uneven = least(1, size(n[0] - n[1]) / both);
    const float usual = least(1, all * (a ? 1 - setup.even : setup.even) / (setup.mass * 9.81f * (a ? 1 - setup.front : setup.front) / 2));
    now.hold[a] = clamp((1 - 0.28f * uneven * uneven) / (1 - 0.28f * usual * usual), 0.7f, 1.2f);
  }
}

static float top_torque(float w) {
  const float at = clamp(w / setup.limit, 0, 1) * (CURVE - 1);
  const int k = at >= CURVE - 1 ? CURVE - 2 : (int)at;
  return mix(setup.torque[k], setup.torque[k + 1], at - k) * (1 + setup.boost * now.pressure);
}

/** How hard the engine could push in gear `g` at this speed. */
static float reach(int g, float wheel) {
  const float w = wheel * setup.ratio[g];
  return w > setup.limit * 0.985f ? 0 : top_torque(w) * setup.ratio[g];
}

/** Pick a gear as an automatic does: by the speed over the ground, so that spinning wheels do not fool it. */
static void choose(float dt) {
  now.shift = most(0, now.shift - dt);
  const int last = (int)setup.gears;
  int g = (int)now.gear;
  if (now.way < 0) {
    now.gear = 0;
    return;
  }
  if (g < 1) g = 1;
  const float wheel = most(0, now.speed) / setup.radius, up = mix(0.62f, 0.965f, now.throttle), down = mix(0.4f, 0.8f, now.throttle);
  if (now.shift <= 0) {
    int to = g;
    if (now.throttle > 0.9f) {
      // Foot down: the gear that pushes hardest, with enough of a margin that it does not hunt.
      // Wheels that push also slip a little, so the engine meets its limit before the speed over the ground says so.
      const float fs = setup.ahead, drum = fs * (now.spin[0] + now.spin[1]) / 2 + (1 - fs) * (now.spin[2] + now.spin[3]) / 2;
      const float w = clamp(drum, wheel, wheel * 1.25f);
      if (g < last && reach(g + 1, w) > reach(g, w) * 1.01f) to = g + 1;
      else while (to > 1 && wheel * setup.ratio[to - 1] < down * setup.limit && reach(to - 1, w) > reach(to, w) * 1.05f) to--;
    } else {
      if (g < last && wheel * setup.ratio[g] > up * setup.limit) to = g + 1;
      while (to > 1 && wheel * setup.ratio[to - 1] < down * setup.limit) to--;
    }
    if (to != g) now.shift = setup.change * (to > g ? 1 : 0.6f);
    g = to;
  }
  now.gear = g;
}

/** One pair of wheels behind a differential: `torque` comes in. Returns the newtons at the road. */
static float pair(int a, float torque, float h, const float *limit, const float *stiff) {
  const float r = setup.radius, half = setup.track / 2, j = setup.rim;
  float ease[2], w[2], f[2];
  for (int k = 0; k < 2; k++) {
    const int i = a * 2 + k;
    const float v = now.speed - now.turning * (k ? -half : half);
    // As if the tyre held; if it cannot, it slides and pushes back with what it has.
    ease[k] = j + h * r * r * stiff[i];
    w[k] = (j * now.spin[i] + h * (torque / 2 + r * stiff[i] * v)) / ease[k];
    f[k] = stiff[i] * (r * w[k] - v);
    if (size(f[k]) > limit[i]) {
      f[k] = f[k] < 0 ? -limit[i] : limit[i];
      ease[k] = j;
      w[k] = now.spin[i] + h * (torque / 2 - r * f[k]) / j;
    }
  }
  // The clutches in the differential carry torque from the faster wheel to the slower.
  const float share = torque * now.way > 0 ? setup.lock_on : setup.lock_off, most_of = setup.lock_always + share * size(torque) / 2;
  float across = clamp((w[0] - w[1]) / h / (1 / ease[0] + 1 / ease[1]), -most_of, most_of);
  // Steering to the right is positive and wants more at the left wheel.
  if (setup.steer > 0) across -= setup.steer * clamp(now.steer * 5, -1, 1) * clamp(size(now.speed) / 12, 0, 1) * (0.35f + 0.65f * now.throttle);
  float sum = 0;
  for (int k = 0; k < 2; k++) {
    const int i = a * 2 + k;
    const float v = now.speed - now.turning * (k ? -half : half), t = torque / 2 + (k ? across : -across);
    w[k] = (j * now.spin[i] + h * (t + r * stiff[i] * v)) / (j + h * r * r * stiff[i]);
    f[k] = stiff[i] * (r * w[k] - v);
    if (size(f[k]) > limit[i]) {
      f[k] = f[k] < 0 ? -limit[i] : limit[i];
      w[k] = now.spin[i] + h * (t - r * f[k]) / j;
    }
    now.spin[i] = clamp(w[k], -400, 400);
    now.force[i] += f[k] / PARTS_OF_STEP;
    sum += f[k];
  }
  return sum;
}

/** Engine, clutch, gearbox and wheels for `h` seconds. Returns the torque of the engine. */
static float turn_over(float h, const float *limit, const float *stiff) {
  const float ratio = setup.ratio[(int)now.gear] * (now.gear < 1 ? -1 : 1), r = setup.radius;
  const float fs = setup.ahead, rs = 1 - fs;
  const float drum = fs * (now.spin[0] + now.spin[1]) / 2 + rs * (now.spin[2] + now.spin[3]) / 2;
  // Hold the engine back when its wheels spin.
  const float extra = (size(drum * r) - size(now.speed)) / most(size(now.speed), 3);
  now.slip = most(now.slip, extra);
  float foot = now.throttle * clamp(1 - (extra - setup.assist) * 7, 0.12f, 1);
  if (now.shift > 0) foot *= setup.carry;
  if (now.gear < 1 && now.speed < -11) foot = 0;
  if (now.engine > setup.limit) foot = 0;
  const float revs = now.engine / setup.limit;
  float torque = now.dead > 0 ? -setup.drag : top_torque(now.engine) * foot * now.power - setup.drag * (0.3f + 0.7f * revs) * (1 - foot);
  if (now.dead <= 0 && now.engine < setup.idle) torque += (setup.idle - now.engine) * setup.flywheel * 25;
  now.pressure += (foot * clamp(revs * 2.2f - 0.35f, 0, 1) - now.pressure) * least(1, setup.spool * h);

  // The clutch lets the engine come up to speed before the car does, and opens at a standstill.
  const float launch = setup.idle + now.throttle * 0.34f * (setup.limit - setup.idle);
  float grab = setup.clutch * clamp((now.engine - setup.idle * 0.9f) / most(10, launch - setup.idle * 0.9f), 0, 1);
  if (size(drum * ratio) > setup.idle) grab = setup.clutch;
  else if (now.throttle < 0.04f) grab = 0;
  if (now.shift > 0) {
    grab *= setup.carry;
    now.engine += (size(drum * ratio) - now.engine) * least(1, 16 * h);
  }
  if (now.dead > 0) grab = 0;

  // Engine and wheels turn as one unless that takes more than the clutch can carry.
  const float driven = (fs > 0 ? 2 : 0) + (rs > 0 ? 2 : 0), eff = setup.efficient;
  float s = 0, all = 0, pull = 0;
  for (int i = 0; i < 4; i++) if (i < 2 ? fs > 0 : rs > 0) {
    s += stiff[i];
    all += limit[i];
    pull += stiff[i] * (r * now.spin[i] - now.speed);
  }
  const float heavy = setup.flywheel * ratio * ratio * eff, j = setup.rim * driven;
  float wheel;
  if (size(pull) > all) wheel = (heavy * now.engine / ratio + j * drum + h * (torque * ratio * eff - r * (pull < 0 ? -all : all))) / (heavy + j);
  else wheel = (heavy * now.engine / ratio + j * drum + h * (torque * ratio * eff + r * s * now.speed)) / (heavy + j + h * r * r * s);
  const float through = clamp(torque - setup.flywheel * (wheel * ratio - now.engine) / h, -grab, grab);
  now.engine = clamp(now.engine + (torque - through) * h / setup.flywheel, 0, setup.limit * 1.08f);

  const float out = through * ratio * eff;
  if (fs > 0) pair(0, out * fs, h, limit, stiff);
  if (rs > 0) pair(1, out * rs, h, limit, stiff);
  return torque;
}

/** Advance by `dt`. */
void EXPORT(drive)(float dt) {
  const float h = dt / PARTS_OF_STEP, v = size(now.speed);
  choose(dt);
  now.slip = 0;
  for (int i = 0; i < 4; i++) now.force[i] = 0;
  for (int k = 0; k < PARTS_OF_STEP; k++) {
    sway(h);
    float limit[4], stiff[4];
    // What a tyre spends on cornering is not there for pulling.
    const float use = least(1, size(now.across) / most(1, now.grip * 9.81f)), left = root(1 - 0.3f * use * use);
    for (int i = 0; i < 4; i++) {
      // Halfway between what the wheel carries and its usual share, or a wheel on the inside of a bend would spin at a touch of the pedal.
      const float usual = setup.mass * 9.81f * (i < 2 ? setup.front : 1 - setup.front) / 2;
      limit[i] = setup.mu * setup.bite * now.grip * now.keep[i] * (now.load[i] + usual) / 2 * left;
      stiff[i] = 13 * (now.load[i] * now.keep[i] + 30) / most(v, 3);
    }
    const float torque = turn_over(h, limit, stiff);
    // About as much heat goes into the water as work comes out.
    const float made = 0.8f * most(0, torque * now.engine) + (now.dead > 0 ? 0 : 7000 * now.engine / setup.limit);
    const float flow = now.cooling * now.coolant * (0.35f + 0.65f * least(1, v / 25));
    now.heat += (made - setup.radiator * flow * (now.heat - 25) * clamp((now.heat - 80) / 9, 0, 1) - 60 * (now.heat - 25)) * h / setup.block;
  }
  float push = 0, turn = 0;
  for (int i = 0; i < 4; i++) {
    push += now.force[i];
    turn -= now.force[i] * (i & 1 ? -1 : 1) * setup.track / 2;
  }
  now.push = push / setup.mass;
  // The tyres hold against most of the twist.
  now.turn = 0.4f * turn / setup.inertia;

  // Brakes: as strong as the discs are cool, and never stronger than the tyres.
  float slow = 0;
  for (int a = 0; a < 2; a++) {
    const float good = 1 - 0.6f * clamp((now.disc[a] - setup.fade) / 260, 0, 1);
    float axle = 0;
    for (int i = a * 2; i < a * 2 + 2; i++) {
      const float want = setup.stop[a] * good * now.brake / setup.radius + (a && now.hand > 0 ? setup.mass * 3.1f : 0);
      axle += least(want, setup.mu * now.grip * now.keep[i] * now.load[i]);
    }
    slow += axle;
    now.disc[a] += (axle * v - setup.air[a] * (0.25f + v / 30) * (now.disc[a] - 25)) * dt / setup.disc[a];
  }
  now.slow = slow / setup.mass;
  // Wheels without an engine roll along.
  for (int i = 0; i < 4; i++) if (i < 2 ? setup.ahead <= 0 : setup.ahead >= 1) now.spin[i] = (now.speed + now.turning * (i & 1 ? 1 : -1) * setup.track / 2) / setup.radius;
  balance();
}
