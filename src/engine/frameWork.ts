/** A job in small steps. Each step yields the number of bytes that it had sent to the graphics card, if any. */
export type Job = Generator<number | void>;

/** Milliseconds of each frame that such work may take. */
const TIME = 1.5;
/** Bytes after which the rest waits for the next frame. Props and cars on the move need the other half of the limit in DESIGN_PRINCIPLES.md. */
const BYTES = 64 * 1024;

let sent = 0, props = 0;
/** Call this once at the start of every frame. */
export function beginFrame() {
  sent = props = 0;
}
/** Has something large gone to the graphics card in this frame already? */
export const crowded = () => sent >= BYTES;
/** Props that have come into view send their places. That cannot wait, so the city's squares get what it leaves over. */
export const sendProps = (bytes: number) => void (props += bytes);
/** May this many bytes go to the graphics card in this frame? If not, ask again in the next: `FrameWork.run` comes last in a frame. */
export function claim(bytes: number) {
  if (sent + props && sent + props + bytes > BYTES) return false;
  sent += bytes;
  return true;
}

/** Work that may take several frames, one job after the other: whatever is not needed at once goes through here. */
export class FrameWork {
  private jobs: { job: Job; done?: () => void }[] = [];

  add(job: Job, done?: () => void) {
    this.jobs.push({ job, done });
  }

  /** Do as much as fits in this frame. Call this at its end, when everything else has been sent. */
  run() {
    const start = performance.now();
    while (this.jobs.length && sent + props < BYTES && performance.now() - start < TIME) {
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
