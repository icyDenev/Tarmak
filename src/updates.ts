import { registerSW } from 'virtual:pwa-register';

/** Milliseconds between two looks for a new version. */
const PAUSE = 60e3;

/**
 * Keeps the copy for offline play up to date. The stored copy opens first, and browsers look for a new version only some time after that, often
 * not before the game is closed. So look at every start, and whenever the game comes back to the front.
 */
export class Updates {
  private swap: (() => Promise<void>) | null = null;
  private asked = -Infinity;

  constructor() {
    const swap = registerSW({
      immediate: true,
      onNeedRefresh: () => (this.swap = swap),
      onRegisteredSW: (_url, r) => {
        if (!r) return;
        const look = () => {
          if (document.hidden || performance.now() - this.asked < PAUSE) return;
          this.asked = performance.now();
          // Without a connection there is nothing to find.
          r.update().catch(() => {});
        };
        look();
        document.addEventListener('visibilitychange', look);
      },
    });
  }

  /**
   * Change to a new version, if one is stored and waiting. This loads the page again, so call it only where nothing is lost. Until then the
   * old version keeps all its files.
   */
  take() {
    const { swap } = this;
    this.swap = null;
    void swap?.();
  }
}
