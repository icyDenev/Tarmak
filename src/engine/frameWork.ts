/** A job in small steps. Each step yields the number of bytes that it had sent to the graphics card, if any. */
export type Job = Generator<number | void>;

/** Milliseconds of each frame that such work may take. */
const TIME = 1.5;
/** Bytes after which the rest waits for the next frame. Props and cars on the move need the other half of the limit in DESIGN_PRINCIPLES.md. */
const BYTES = 128 * 1024;

/** Work that may take several frames, one job after the other: whatever is not needed at once goes through here. */
export class FrameWork {
  private jobs: { job: Job; done?: () => void }[] = [];

  add(job: Job, done?: () => void) {
    this.jobs.push({ job, done });
  }

  /** Do as much as fits in this frame. */
  run() {
    const start = performance.now();
    let sent = 0;
    while (this.jobs.length && sent < BYTES && performance.now() - start < TIME) {
      const { job, done } = this.jobs[0];
      const step = job.next();
      sent += step.value || 0;
      if (!step.done) continue;
      this.jobs.shift();
      done?.();
    }
  }

  /** Do everything now, while a loading screen is up. */
  finish() {
    for (const { job } of this.jobs) for (const _ of job) { /* nobody is playing yet */ }
    this.jobs.length = 0;
  }
}
