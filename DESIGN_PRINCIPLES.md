# Tarmak — Visual Art Direction, Game Psychology & Performance Constitution

Every agent working on this repository must treat this document as non-negotiable acceptance criteria.

## 1. Visual Realism Bar (Escaping the "GTA 3/4" Look)
Never use flat un-beveled primitives (`BoxGeometry`, `CylinderGeometry`) as final visible geometry.
- **Architectural Depth:** Procedural buildings must have 3 vertical zones (ground-floor storefronts/plinths with awnings/doors, middle floors with recessed window reveals or parallax interior-mapping shaders, and roof parapets/cornices/HVAC props). Windows must use low-roughness reflective glass with subtle interior depth, never flat matte painted rectangles.
- **Grounding & Contact:** Every building, traffic car, bench, pole, and monument MUST have a contact ambient occlusion skirt/shadow quad at ground contact (`y = 0.01` with polygonOffset) so nothing floats.
- **Material Separation (PBR):** Enforce distinct roughness/metalness contrast: rough weathered stone/stucco (`roughness 0.85–0.95`), brushed/painted metal (`metalness 0.7–0.9, roughness 0.25–0.45`), automotive clearcoat (`clearcoat 1.0, clearcoatRoughness 0.08`), semi-reflective asphalt with subtle tire-track roughness variation.
- **Material-Specific Destruction:** Crashable props must break according to material (e.g., lamp poles bend/hinge at a bolted baseplate + shatter glass globe; benches splinter wood slats off cast-iron frames; concrete bollards chip with dust puffs).
- **Landmarks & Civic Structures:** Fountains, statues, pavilions, and monuments must be built from tiered architectural assemblies (beveled stepped plinths, fluted columns/molded capitals, sculpted/lathe forms, weathered stone/bronze patina shaders, and animated water surface + particle spray for fountains).

## 2. Game-Dev Psychologist & UX Principles
Design every screen and HUD element around **Flow State, Cognitive Load Theory, and Peripheral Attention**:
- **Protect the Foveal Sightline:** The center 60% of the viewport belongs to the road ahead and the car's silhouette. Never float stark text alerts directly over the car or horizon; place brief, glanceable status cues in a restrained top-center toast or diegetic visual/audio cue (steam from hood, steering wheel pull, subtle corner vignette).
- **Progressive / Contextual Telemetry Disclosure:** Never display static numbers when a system is nominal. Hide engine temp, coolant %, and tire pressures when healthy; smoothly animate only the affected component into view (with color/pulse hierarchy) when a threshold is breached, or allow a 1-tap toggle to expand full telemetry.
- **Thumb-Zone Ergonomics (Mobile):** All primary driving controls (`Gas`, `Brake`, `Drift`, steering) must sit cleanly inside natural lower-left / lower-right thumb arcs with generous hit targets (≥ 48×48 CSS px), subtle transparency, and zero visual clutter directly above them.
- **Frictionless First 5 Seconds (Onboarding):** Launch directly into a clean, unobstructed hero showcase of the car with a single unmistakable primary CTA (`Drive`). Move legal/map attributions into an `About / Credits` modal. Hide desktop keyboard controls completely on touch devices (`pointer: coarse`).
- **Novice-to-Enthusiast Empowerment (Modding):** New players must never feel intimidated by automotive jargon. Always offer 1-tap **Presets** (e.g., Stock, Street Sport, Drift Spec, Grip Track, Rally/Rough Road) alongside granular part swaps. Every adjustable part must include an **interactive animated visual explainer** (code-driven 2D/3D schematic) showing physically what the part does, which neighboring parts it couples with, and a live preview of how changing it shifts handling/acceleration/durability across dry, wet, and rough conditions.

## 3. Hard Performance Budgets (Mobile-First)
All visual upgrades MUST respect the graphics tier budgets below. Prefer `InstancedMesh`, `BatchedMesh`, merged static geometry per city tile, texture atlases, and LODs over individual draw calls.

| Metric | Low (Budget Phone) | Medium (Mid-Range) | High (Flagship / Desktop) |
| :--- | :--- | :--- | :--- |
| Target Frame Time | ≤ 33.3 ms (30 fps) | ≤ 16.6 ms (60 fps) | ≤ 16.6 ms (60+ fps) |
| Max WebGL Draw Calls (P95 over a drive) | ≤ 120 | ≤ 250 | ≤ 400 |
| Max WebGL Draw Calls (worst frame) | ≤ 132 | ≤ 275 | ≤ 440 |
| Max Visible Triangles (camera view) | ≤ 250k | ≤ 700k | ≤ 1.5M |
| Max Triangles (all passes, with shadows and mirror) | ≤ 250k | ≤ 1.3M | ≤ 2.4M |
| Shaders Built While Driving | 0 | 0 | 0 |
| Max Upload to the Graphics Chip (per frame) | ≤ 256 KB | ≤ 256 KB | ≤ 256 KB |
| Resolution Scale (DPR) | 0.75–1.0 (dynamic) | 1.0–1.5 (dynamic) | Up to 2.0 |
| Shadows | Baked/contact blobs only | 1024px 2-cascade | 1536px 4-cascade (far ones redrawn in turn) |
| Post-Processing | Off (ACES tone map only) | Lightweight bloom | Full effects |

The limits hold for a whole drive, not for one still view. Frame time wins over every other limit: where a phone misses it, the counts come down.
