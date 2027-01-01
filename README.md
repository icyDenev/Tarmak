# Tarmak

A 3D city driving game for phones that installs as a web app and works in Airplane Mode. You drive real streets in Miami, New York, Sofia and Varna, either freely or with the police after you.

Built with Vite, TypeScript, Three.js (WebGL2), `postprocessing` and `vite-plugin-pwa`. Textures and some cars are generated in code; sounds are real recordings; the Vento, the Bulwark and the Norda are 3D models (see [Credits](#credits)). The maps are real OpenStreetMap data stored in this repository.

## Run it

Needs Node 22.12 or newer.

```bash
npm install
npm run dev         # http://localhost:5173, also reachable from phones on your Wi-Fi
npm test            # unit tests
npm run typecheck   # tsc --noEmit
npm run verify:game # before/after screenshots and WebGL numbers against the budgets, about 6 minutes; needs Playwright
npm run build       # type check, bundle and offline precache, into dist/
npm run preview     # serve dist/, with the service worker
```

Tilt steering and installing need HTTPS, so on a phone use a deployed copy. Over plain Wi-Fi the game falls back to touch buttons.

| Key | Action |
| --- | --- |
| `W A S D` or arrows | Drive |
| `Space` | Handbrake |
| Drag, or `Q` and `E` | Look around; double-click to look ahead again |
| Mouse wheel | Camera closer or further |
| `C` | Camera: chase, hood, bumper |
| `T` | Time of day |
| `V` | Car condition: open or close the full list of parts |
| `R` | Back to the road, repaired |
| `Esc` | Pause |

On a phone, drag any free part of the screen to look around, pinch to move the camera, and tap twice to look ahead again. Touches on or right beside the driving controls never turn the view. The view returns behind the car a moment after you let go, but only while the car is moving (`src/engine/lookAround.ts`).

### Water, snow and sand

- `src/engine/airborne.ts`: gravity, air drag and a car's wake. `src/vehicles/footing.ts`: how far tyres sink, what that costs, and when they float on water. Both use SI units and are tested against measured values.
- `src/vehicles/wheelwork.ts` decides for every wheel what it stands in, what it throws up and which mark it leaves.
- `src/engine/spray.ts` draws the drops, clouds and sheets of water. `src/engine/traces.ts` keeps the ruts, prints and puddle waves in textures that travel with the car; the shader in `src/world/ground.ts` reads them as heights and wetness.

### Tyre smoke

The smoke is a gas that the graphics chip moves through cells of air. Around the rear wheels these are 3.5 cm wide; two bigger boxes with cells of 14 and 56 cm take over what drifts away. Tyres and cars drag the air along, hot smoke rises, and clouds shade themselves and glow in lamps. When nothing smokes, none of it runs.

- `src/vehicles/tyreHeat.ts`: how sliding warms a tyre until it smokes. `src/engine/smokeGrid.ts`: the boxes. `src/engine/tyreSmoke.ts` and `smokeShaders.ts`: moving, lighting and drawing the smoke.
- The size of the boxes and the work per step for each quality are in `QUALITY` in `src/config.ts`. At Medium and Low the smoke still has 3.5 cm cells near the car, but the air there moves in 7 cm cells. If the frame rate drops below 42 while there is smoke, it takes fewer and simpler steps.
- Smoke does not stop at walls; it drifts into them. Phones that cannot draw to half-float pictures get simple puffs instead.

### Your own car models

**Your own** in the garage opens a GLB, glTF, FBX or OBJ model, or a ZIP with the model and its pictures. The game finds the wheels, glass, lamps and panels, cuts the detail down to what a phone can draw, and stores the result in this browser only (IndexedDB). Nothing is uploaded. The code is in `src/own/`; the names it looks for are in `src/vehicles/surfaces.ts`.

### Car condition

While the car is sound, nothing is shown. When something fails, the button with the car at the top right counts the problems and the worst of them appear under it, with their value (`src/ui/telemetry.ts`). Tap the button for everything: the engine temperature, the coolant, the pressure in each tyre, the car from above, dented where the real one is, and the engine, radiator, gearbox, battery, steering and suspension. `src/vehicles/condition.ts` turns the damage model into what is shown and holds the colour scale; `src/ui/conditionView.ts` draws it.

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
| All of Varna, from Hemus in the west to St. Constantine and Helena, and south to Zvezditsa, Galata and Borovets | `varna.region` |

The maps live in `src/world/cities/`. A `.geojson` covers about 2 × 2 km and has a `.terrain.json` beside it with the height of the ground.

Varna is about 24 × 15 km in one packed file of 512 m squares, with its heights and bridges inside (`scripts/osm/regionBake.mjs` writes it, `src/world/region.ts` reads it). Only the squares around the car are built, by workers in the background (`tileMaker.ts`), and `city.ts` puts them into the scene a little per frame. Roads on bridges have their own height; `decks.ts` says which level a car is on.

What lines its streets follows open street photos from Mapillary, looked at but not copied into the game: pale patched asphalt, small paving stones, tall steel masts, fences between carriageways, the railings and wires of the Asparuhov bridge, and the columns and lamps of the tunnel at the Sea Garden. The models are in `src/world/streetKit.ts`, the surfaces in `src/world/ground.ts` (`worn`).

The game never contacts a map server. To refresh them, run `npm run maps:fetch`, or `npm run maps:fetch -- varna` for one. The "Bake maps" GitHub Actions workflow does the same.

Trees, park paths, walls, pools, fountains and shops stand where OpenStreetMap has them. Real shop names never reach the game: `scripts/osm/parody.mjs` swaps them for invented ones while baking. `src/world/landmarks.ts` adds the finishing touches to Bryant Park and the library behind it. `src/world/places.ts` does the same for Varna: the gate of the Sea Garden, the base of the Cherno More hotel, the Festival Complex, the square with Starbuckles, the paving and the beach.

Building fronts are put together in code from storeys and bays drawn after the kinds of house that stand in these cities: town houses of around 1900, apartment houses of the 1930s, flats and panel blocks with glazed balconies, new blocks. Which kind a building gets depends on its height, its size and how close it is to the old town (`src/world/facade/plan.ts`). Some forty buildings in the middle of Varna are drawn after the real ones instead, from openly licensed photos on Wikimedia Commons (`src/world/facade/portraits.ts`), and so are the squares. Only facts are taken from the photos, such as colours, storeys, roofs and towers; no picture is part of the game. Shops show what they sell, block entrances have intercoms and notices, and ground floors follow the slope of the street.

Where OpenStreetMap has no building height, the game estimates one. The ground follows real elevation data, smoothed a little along the streets so a coarse survey does not put bumps in the road. The blocks beyond the edge of each district are scenery.

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Keep that credit visible if you publish the game.

Terrain: Miami and New York come from the [USGS 3D Elevation Program](https://www.usgs.gov/3d-elevation-program) (public domain). Sofia and Varna are adapted from [GEDTM30](https://doi.org/10.5281/zenodo.18887460) by OpenGeoHub, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); that credit must stay visible too.

## Bounced light

Every district has 45,835 light probes, most of them along the streets at 1, 4, 12, 28 and 60 metres above the ground. From each one 512 rays were followed for two bounces to find how much sky it sees and what sunlit walls, streets and the pools of light under the lamps throw back. That is done ahead of time, so the game only looks the answer up (`src/engine/bounce.ts`): one small 3D texture, read three times per pixel, in place of one light for the whole city. The probes fade out over the last 80 metres of the square they cover. Beyond it, and without a light file, a district looks as it would without probes.

Varna as a whole has four times as many, 183,340, in tiles of 512 m like its map. Only the 36 tiles around the car are on the graphics chip; others are unpacked by a worker and swapped in while driving (`src/engine/bounceField.ts`). Tiles without a road get the light of the open country.

After changing a map, the buildings, the trees, the lamps or the position of the sun, run `npm run light:bake`, or `npm run light:bake -- varna` for one city (about a minute, or ten for all of Varna), and commit `src/world/cities/*.light.bin`. The light is worked out from the shapes the game itself builds (`scripts/light/`). Cars, signs, balconies and awnings are left out of it, and headlights and police lights do not bounce.

## Weather

Dry, rain or snow, chosen under Conditions. Rain fills puddles that splash when a wheel really is in one, snow whitens everything that faces up and turns to slush in the wheel tracks, and both cost grip. Cars get wet, dirty and snowed on as they are driven (`src/vehicles/weathering.ts`). The settings for each kind of weather are in `WEATHER` in `src/config.ts`.

## Camera effects

Depth of field, motion blur and film grain, in `src/engine/lens.ts`. They can be switched off together under Settings, Graphics.

- Blur along the streak and over the lens is gathered in one pass at half resolution and laid over the sharp picture in the last pass. Streaks follow a shutter time (`SHUTTER`), so they are the same length at any frame rate.
- Streaks come from the depth of each point and the way the camera moved. Whatever moves by itself needs a box, passed to `LensPass.mover` every frame, or it is blurred as if it stood still. The player's car, traffic and police have one.
- Under way only the far distance is soft. When the car stops, the focus closes in on it, less so while police are about.
- Low quality has grain only. When the frame rate drops, the blur goes before the resolution does.

## Crash damage

Gentle knocks dent the bodywork where they land. From about 9 km/h into something solid, the player's car becomes a soft body until it is back on its wheels and calm: 336 weighted points joined by 2270 struts that spring back a little and then bend for good, worked out 960 times a second. Those sums are written in C (`scripts/crash/crash.c`) and compiled to WebAssembly, four struts at a time; `src/vehicles/softbody.ts` sets them up. Walls, posts, trees, other cars and the road push on those points, and four springs with tyres carry them (`src/vehicles/softcrash.ts`), so the car can fold in any direction, spin, climb and roll over. Only the player's car does this; traffic and police cars dent. After a change to `crash.c`, run `npm run crash:build` (needs clang and lld 16 or newer) and commit the new `src/vehicles/crashCode.ts`; a test fails if you forget.

The player's car also has worked-out mechanics: engine and flywheel, cooling, clutch and gearbox, differentials, shafts, springs, roll bars and brakes (`scripts/crash/drive.h`, compiled with the crash code and run once per step). Stock parts drive as the car always has. Crashes damage the same parts, and `src/mechanics/underSkin.ts` draws them where a panel is gone. The **Tune** page (`src/ui/mods/`) swaps them: five presets, single parts that only fit where they could be bolted on (`src/mechanics/parts.ts`), and a moving drawing of how each one works. Every figure there comes from a test drive in the same code (`src/mechanics/bench.ts`).

`src/vehicles/damage.ts` decides what fails when the metal moves: glass and lamps crack, panels and lamps work loose and tear off, wheels bend or break away, and the radiator, engine, gearbox, battery and steering give up. A badly damaged car may not drive at all. "Back to road" repairs it. Lamps are cut out of the bodywork into mounts of their own when a model is loaded (`mountLamps` in `carFormat.ts`), using the lamp zones of the model.

Lamp posts, signals, bins, benches, bollards and hydrants are knocked over, and trees fall when hit fast enough. Walls lose plaster, shop windows smash and shop signs drop. Parked cars get shoved. Traffic, parked and police cars fold in on the side that was hit and lose paint and lamps (`src/vehicles/bruises.ts`). How hard each thing resists is set in `POST_RULES` in `src/world/breakables.ts`.

## Speed

The budgets are in `DESIGN_PRINCIPLES.md`. `npm run verify:game` compares this branch with the commit it started from and writes a report, screenshots and a before/after picture to `.verify/`. It uses a software renderer, so it counts draw calls and triangles but says nothing about frame rate on a phone.

Settings, Graphics has a speed readout for trying the game on a phone. "Game" is the time spent on driving, traffic and crashes for one picture, "Picture" the time to hand it to the graphics chip. If both are low and the frame rate is too, the chip itself is the limit.

- Props and cars outside the picture, its mirror image and the shadows that fall into it are not drawn (`src/engine/cull.ts`). New props that go through `InstanceField` get this for free.
- Trees more than about 110 m away on High (75 m on Low) are drawn in a simple shape (`simpleTree` in `src/world/propModels.ts`), made from the full one. Trees never grow or shrink: the two shapes swap, and the furthest trees appear, pixel by pixel (`BAND_GLSL` in `src/engine/instancing.ts`).
- All cars that are not the player's are drawn in at most three calls: close by, further off and far away (`src/vehicles/fleet.ts`). Every kind of car in every shape lies in one texture, from which the vertex shader fetches its corners (`packStreet` in `src/vehicles/carBuilder.ts`), so one call can draw a taxi next to a police car. The shapes change pixel by pixel. `DETAIL` in `src/game/fleetView.ts` sets how many triangles each quality may spend on them; in a jam the closest cars are served first.
- Seats, drivers and dashboards of those cars are not modelled. The glass works out what is behind it (`CABIN` in `src/vehicles/streetMaterial.ts`).
- The files of the player's cars also hold lighter versions for Medium and Low (`car-medium`, `car-low` and so on): other lists of triangles over the same corners. The game does not use them yet.
- The sun has four shadow maps in one, from about 2 cm per texel by the car to 23 cm at the edge (`src/engine/sunShadow.ts`). The two far ones are drawn in turn. Things that move their vertices in a shader need a depth material with the same movement (`movedDepth`).
- Ambient occlusion (`src/engine/occlusion.ts`) works at half the resolution. City materials write into alpha how much of their light it must leave alone, so it never dims sunlight, lamps or haze. Medium and High have both effects; Low has neither.
- Everything that can appear later is drawn once while the game loads (`src/engine/warm.ts`), because building a shader in the middle of a crash holds up the picture. Effects that are drawn outside the main scene need a `prepare` of their own.

## Reflections on the car

Paint, glass and chrome on the player's car mirror what is really around it: trees, houses, street lamps, police lights, other cars, the road and the sky. Phones have no ray tracing hardware that a web page can use, so the rays run in the car's own shader, through a simplified city.

- `src/engine/rayField.ts` keeps a map of the 380 m around the car. Every point knows how far it is to the next wall, tree crown and lamp, so a ray can jump over empty space. The map is worked out in small pieces as the car moves, and again where a tree or lamp falls.
- `src/engine/rays.ts` follows the rays. Trees are leafy balls on trunks, houses have their real outline, height and colour with a simple pattern of windows, cars are boxes. Shop signs, balconies, people and shadows do not show in the paint.
- On High and Medium every pixel of smooth paint sends its own ray. Tight curves, rough metal and the Low setting use a small panorama, drawn from the car with the same rays in every frame. `rays` and `panorama` in `QUALITY` set how much is spent.
- Traffic and parked cars look up the same panorama, without rays of their own. In the views from inside, where it is not drawn, they mirror the sky.
- If trees change shape in `propModels.ts`, change `CROWNS` in `rayField.ts` too.

## Surfaces

The coarse pictures of the ground (`src/world/textures.ts`) and of the walls (`src/world/facade/`) hold colour, slope and roughness. On top lies a shared grain a few millimetres high (`src/world/micro.ts`): stones in the asphalt, pores, plaster, turf, sand. Lamps, headlights and police lights leave highlights as well as light (`cityLight` in `src/engine/cityMaterial.ts`).

How much of this is worked out depends on `bumps` in the quality settings, and it is compiled into the shaders (`BUMPS`), so Low does not carry the code for the rest. Use `texture()` rather than `textureGrad()` for anything drawn everywhere; the latter made Low about half as slow again.

## Credits

The Vento is adapted from [Car Concept](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept), © 2024 Darmstadt Graphics Group GmbH, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It is based on a public domain model by Unity Fan. Changes: logos and tyre textures removed, panels split, mesh reduced, crash structure added. Keep this credit, and the one under Settings, About and credits, if you publish the game.

The Bulwark is adapted from [Chevrolet Corvette (C7)](https://sketchfab.com/3d-models/chevrolet-corvette-c7-2b509d1bce104224b147c81757f6f43a) by [Martin Trafas](https://sketchfab.com/Bexxie), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The Norda is adapted from [(FREE) Porsche 911 Carrera 4S](https://sketchfab.com/3d-models/free-porsche-911-carrera-4s-d01b254483794de3819786d93e0e1ebf) by [Karol Miklas](https://sketchfab.com/karolmiklas), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), with the Bulwark's cabin, so `norda.glb` and `traffic.glb` stay under CC BY-SA 4.0. The Pip is adapted from [(FREE) 1995 Fiat Punto GT](https://sketchfab.com/3d-models/free-1995-fiat-punto-gt-48db6facb4b64e99b60f36b8c01185e1) by [Karol Miklas](https://sketchfab.com/karolmiklas), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The Massif is adapted from [Volkswagen Tiguan 2020](https://sketchfab.com/3d-models/volkswagen-tiguan-2020-fc46a721e21440a2a641750007942a13) by [ItsDiyor](https://sketchfab.com/ItsDiyor), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). In traffic there are also cars adapted from [(FREE) 1972 Datsun 240k GT](https://sketchfab.com/3d-models/free-1972-datsun-240k-gt-b2303a552b444e5b8637fdf5169b41cb), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), and [FREE GMC Motorhome reimagined low poly](https://sketchfab.com/3d-models/free-gmc-motorhome-reimagined-low-poly-6hiH0iyDqXqtdD9wbqSbyLLhKmz), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), both by [Karol Miklas](https://sketchfab.com/karolmiklas). Changes to all: lamps, grilles, vents, side windows, tails and wheels redesigned, badges, lettering and plates removed, panels split, meshes reduced, crash structure added. Details are in `src/vehicles/models/README.md`. The game is not connected with any car maker.

To rebuild the models, run `scripts/cars/convert_concept.py` (Vento) or `scripts/cars/convert_street.py` (the others), both of which need `pip install bpy`, then `scripts/cars/compress.mjs`; `scripts/cars/lighter.mjs` adds the lighter versions of the player's cars, and `scripts/cars/traffic.mjs` makes the cars of other drivers. Each file explains its own use.

The sounds are recordings from [Freesound](https://freesound.org), all CC0 or CC BY, cut, filtered, looped and pitched. `src/audio/sounds/credits.json` lists every recording, author and licence, and the game shows the same list under Settings, About and credits. Keep that list if you publish the game.

To rebuild `src/audio/sounds/`, run `node scripts/sounds/fetch.mjs` and then `python3 scripts/sounds/bake.py` (needs ffmpeg, numpy and scipy).

## Where things are

| Folder | Contents |
| --- | --- |
| `src/engine` | Renderer, post-processing, reflections, light cones, instancing |
| `src/world` | Map loader, road graph, buildings, textures |
| `src/world/facade` | Building styles, facade drawings, shop interiors, balconies and awnings |
| `src/vehicles` | Physics, car models and damage, traffic, police |
| `src/gameplay` | Modes, heat levels, busted meter |
| `src/input` | Tilt, touch and keyboard, merged into one input |
| `src/audio` | Recorded engines, tyres, crashes, horns and sirens, and the code that blends them |
| `src/ui` | Start screen and its pages, driving screen, settings, credits |
