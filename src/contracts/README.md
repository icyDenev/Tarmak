# Contracts

What the four tracks of the overhaul agree on. A track may read any of these files and change none of them:
a change goes in as a small pull request of its own, which every track then merges.

| File | Fixes | Filled by | Read by |
| :--- | :--- | :--- | :--- |
| `lodSet.ts` | Up to three shapes of one thing and where each takes over | A, B, C | `InstanceField`, `Fleet` |
| `passes.ts` | Which shape goes into the mirror and the shadows | A, B, C | the renderer |
| `propBreak.ts` | What a prop is made of, the blow it takes, and whether it bends, breaks or chips | C sends the blow | A |
| `streetCar.ts` | Everything needed to draw one car that is not the player's | traffic, police | B |
| `mech.ts` | Health, temperature, speed and place of every mechanical part | C | C draws leaks, D shows it |
| `build.ts` | The parts chosen for a car, as they are saved | C | D |
| `hudCue.ts` | One thing the player has to know | anyone | D |
| `menuTab.ts` | A page in the menu | C, D | D |

Working parts that go with them: `engine/frameWork.ts` (work that may take several frames), `engine/shaderSet.ts`
(materials that are built while loading) and `engine/contactPatches.ts` (soft shadows where things meet the ground).
The limits per quality and part of the picture are in `scripts/verify/budget.mjs`.

## Who changes which files

| Track | Files |
| :--- | :--- |
| Everyone's, changed only on their own | `src/contracts/**`, `src/engine/**`, `src/game/core.ts`, `stage.ts` and `effects.ts`, `src/main.ts`, `config.ts`, `settings.ts`, `gameplay/session.ts`, `ui/tokens.css`, `scripts/verify*`, and in `src/world`: `city.ts`, `patch.ts`, `ground.ts`, `collision.ts`, `surfaces.ts` |
| A, streets | `src/world/props/**`, buildings, facades, landmarks and places in `src/world`, `breakables.ts`, `loose.ts`, `timber.ts`, `src/game/streetFx.ts` |
| B, traffic | `src/vehicles/fleet.ts`, `carBuilder.ts`, `bruises.ts`, `traffic.ts`, `police.ts`, `streetFormat.ts`, `src/game/fleetView.ts`, `scripts/cars/**` |
| C, mechanics | the rest of `src/vehicles`, `src/mechanics/**`, `src/own/**`, `scripts/crash/**`, `src/game/carFx.ts`, `src/ui/mods/**`, `ui/mods.css` |
| D, menu and HUD | the rest of `src/ui`, `src/input/**`, `index.html` |
