import { carById, cityById } from '../config';
import { cityUniforms } from '../engine/cityMaterial';
import type { Pipeline } from '../engine/pipeline';
import { saveSettings } from '../settings';
import { loadCity } from '../world/osmLoader';
import { toast } from './dom';
import { GarageUI } from './garage';
import { GarageScene } from './garage3d';
import type { SettingsHooks } from './settingsPanel';
import { tunePage } from './mods/tune';
import { followWindow } from './viewport';

/** The launch screen: the car in the studio, and the garage's pages in front of it. */
export class Menu {
  readonly studio: GarageScene;
  readonly ui: GarageUI;
  private open = false;

  constructor(private o: SettingsHooks & { pipeline: Pipeline; canvas: HTMLCanvasElement; onDrive: () => void }) {
    const { settings } = o;
    this.studio = new GarageScene(o.pipeline.renderer, o.pipeline.reflection);
    followWindow();
    this.ui = new GarageUI({
      ...o,
      // Pages from other files go in this list. They stand before the settings.
      pages: [tunePage({ settings, car: () => carById(settings.car), onShow: () => this.studio.car, changed: (key) => { o.changed(key); this.ui.refresh(); } })],
      onCar: () => {
        this.showCar();
        saveSettings(settings);
      },
      onCity: () => {
        void this.showCity();
        saveSettings(settings);
      },
      onPreview: (cfg) => this.studio.setCar(cfg, cfg.colors[0] ?? '#ffffff'),
    });
    for (const type of ['dragover', 'drop'] as const) window.addEventListener(type, (e) => {
      e.preventDefault();
      if (type === 'drop' && this.open && e.dataTransfer?.files.length) this.ui.drop([...e.dataTransfer.files]);
    });
    let dragX: number | null = null, moved = 0;
    o.canvas.addEventListener('pointerdown', (e) => {
      if (this.open) [dragX, moved] = [e.clientX, 0];
    });
    window.addEventListener('pointermove', (e) => {
      if (dragX === null) return;
      this.studio.drag(e.clientX - dragX);
      moved += Math.abs(e.clientX - dragX);
      dragX = e.clientX;
    });
    window.addEventListener('pointerup', () => {
      // A tap on the car puts the open page away.
      if (dragX !== null && moved < 6) this.ui.close();
      dragX = null;
      this.studio.release();
    });
  }

  enter() {
    const { pipeline } = this.o;
    this.open = true;
    this.studio.enter(pipeline.reflection);
    pipeline.camera.far = 200;
    pipeline.grade.set({ lift: [0, 0, 0.004], gamma: [1, 1, 1], gain: [1.03, 1.01, 1], contrast: 1.06, saturation: 1.06, vignette: 0.3 });
    pipeline.grade.pulse(0);
    pipeline.setBloom(0.55);
    pipeline.volumetrics.shaftColor.setRGB(0, 0, 0);
    this.showCar();
    // Coming back from a drive, the car stands alone again.
    this.ui.close();
    this.ui.refresh();
  }
  leave() {
    this.open = false;
  }

  /** `real` is the elapsed wall-clock time in seconds. */
  frame(real: number) {
    const { studio, o: { pipeline } } = this;
    cityUniforms.uTime.value += real;
    studio.update(real, pipeline.camera, this.ui.free());
    studio.focus(pipeline.lens, pipeline.camera, real);
    pipeline.render(studio.scene, real, [studio.floor]);
    this.ui.tick();
  }

  private showCar() {
    const { settings } = this.o;
    const c = carById(settings.car);
    this.studio.setCar(c, settings.colors[c.id] ?? c.colors[0] ?? '#ffffff').catch(() => toast('That car did not load. Check the connection and try again.'));
  }
  async showCity() {
    const { settings } = this.o;
    const id = settings.city;
    try {
      const map = await loadCity(id, settings.quality);
      if (settings.city === id) this.studio.setCity(map, cityById(id).american ? '#ffcf5a' : '#fff0cf');
    } catch {
      toast('That city map did not load. Check the connection and try again.');
    }
  }
}
