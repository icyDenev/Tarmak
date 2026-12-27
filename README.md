# Tarmak

A 3D city driving game for phones that installs as a web app and works in Airplane Mode. You drive real streets in Miami, New York, Sofia and Varna, either freely or with the police after you.

Built with Vite, TypeScript, Three.js (WebGL2), `postprocessing` and `vite-plugin-pwa`. Cars, textures and sounds are all generated in code. The maps are real OpenStreetMap data stored in this repository.

## Run it

Needs Node 22.12 or newer.

```bash
npm install
npm run dev         # http://localhost:5173, also reachable from phones on your Wi-Fi
npm test            # unit tests
npm run typecheck   # tsc --noEmit
npm run build       # type check, bundle and offline precache, into dist/
npm run preview     # serve dist/, with the service worker
```

Tilt steering and installing need HTTPS, so on a phone use a deployed copy. Over plain Wi-Fi the game falls back to touch buttons.

| Key | Action |
| --- | --- |
| `W A S D` or arrows | Drive |
| `Space` | Handbrake |
| `C` | Camera: chase, hood, bumper |
| `T` | Time of day |
| `R` | Back to the road |
| `Esc` | Pause |

## Put it online

**Vercel:** [import the repository](https://vercel.com/new/clone?repository-url=https://github.com/icyDenev/Tarmak) and press Deploy. The settings are in `vercel.json`.

**Cloudflare Pages:** in the dashboard choose Workers & Pages, Create, Pages, Connect to Git, then pick the repository. Set the build command to `npm run build` and the output directory to `dist`.

Both give you an HTTPS address. New versions reach installed copies by themselves the next time they are opened online.

## Install on a phone

1. Open the HTTPS address and wait for **Ready for Offline Play** in the garage.
2. **iPhone or iPad (Safari):** Share, then Add to Home Screen.
   **Android (Chrome):** the ⋮ menu, then Add to Home screen or Install app.
3. Open it from the new icon. On an iPhone, allow motion access when you press Drive.

## Wanted rules

You are being busted while a police car is within 5 ft (1.524 m, bodywork to bodywork) and you are doing 10 km/h (about 5 mph) or less. The bar fills in 5 seconds and drains twice as fast as soon as either stops being true.

## Maps

| District | File |
| --- | --- |
| Miami, Brickell and Biscayne Blvd | `miami.geojson` |
| Miami, Ocean Drive | `miami-beach.geojson` |
| New York, Midtown Manhattan | `nyc.geojson` |
| Central Sofia | `sofia.geojson` |
| Central Varna and Primorski Blvd | `varna.geojson` |

Each has a `.terrain.json` beside it with the height of the ground. They live in `src/world/cities/` and each covers about 2 × 2 km. The game never contacts a map server. To refresh them, run `npm run maps:fetch`, or `npm run maps:fetch -- varna` for one. The "Bake maps" GitHub Actions workflow does the same.

Where OpenStreetMap has no building height, the game estimates one. The ground follows real elevation data, smoothed a little along the streets so a coarse survey does not put bumps in the road. The blocks beyond the edge of each district are scenery.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Keep that credit visible if you publish the game.

Terrain: Miami and New York come from the [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program) (public domain). Sofia and Varna are adapted from [GEDTM30](https://doi.org/10.5281/zenodo.18887460) by OpenGeoHub, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); that credit must stay visible too.

## Where things are

| Folder | Contents |
| --- | --- |
| `src/engine` | Renderer, post-processing, reflections, light cones, instancing |
| `src/world` | Map loader, road graph, buildings, textures |
| `src/vehicles` | Physics, car builder, traffic, police |
| `src/gameplay` | Modes, heat levels, busted meter |
| `src/input` | Tilt, touch and keyboard, merged into one input |
| `src/audio` | Synthesised engine, tyres, crashes and sirens |
| `src/ui` | Garage, HUD, settings |
