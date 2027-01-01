import { carById, cityById } from '../config';
import { cityUniforms } from '../engine/cityMaterial';
import type { Pipeline } from '../engine/pipeline';
import { saveSettings } from '../settings';
import { loadCity } from '../world/osmLoader';
import { toast } from './dom';
import { GarageUI } from './garage';
import { GarageScene } from './garage3d';
import type { SettingsHooks } from './settingsPanel';

/** The launch screen: the car in the studio, and the garage's pages in front of it. */
export class Menu {
  readonly studio: GarageScene;
  readonly ui: GarageUI;
  private open = false;

  constructor(private o: SettingsHooks & { pipeline: Pipeline; canvas: HTMLCanvasElement; onDrive: () => void }) {
    const { settings } = o;
    this.studio = new GarageScene(o.pipeline.renderer, o.pipeline.reflection);
    this.ui = new GarageUI({
      ...o,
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
    let dragX: number | null = null;
    o.canvas.addEventListener('pointerdown', (e) => {
      if (this.open) dragX = e.clientX;
    });
    window.addEventListener('pointermove', (e) => {
      if (dragX === null) return;
      this.studio.drag(e.clientX - dragX);
      dragX = e.clientX;
    });
    window.addEventListener('pointerup', () => {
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
    this.ui.refresh();
  }
  leave() {
    this.open = false;
  }

  /** `real` is the elapsed wall-clock time in seconds. */
  frame(real: number) {
    const { studio, o: { pipeline } } = this;
    cityUniforms.uTime.value += real;
    const portrait = window.innerWidth < window.innerHeight;
    studio.update(real, pipeline.camera, portrait ? 0 : 0.09, portrait ? 0.07 : 0.1);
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
      const map = await loadCity(id);
      if (settings.city === id) this.studio.setCity(map, cityById(id).american ? '#ffcf5a' : '#fff0cf');
    } catch {
      toast('That city map did not load. Check the connection and try again.');
    }
  }
}
