Bedlock — Environment Direction
Vision
A strange, abandoned industrial world, rendered like a cel-shaded anime background. Vast, weathered infrastructure has become an accidental playground for rocket-powered pilots. The setting is quiet and mysterious; the action is fast, playful and excessive.

Use Phantom Dust as a reference for the mood and spatial character of ruined infrastructure, not as a map or asset to reproduce. The supplied stylized Battlefield screenshot is a reference for atmospheric depth, illustrated silhouettes and cohesion between characters and architecture. Neither reference dictates the color palette or character design.
World and composition
- Ruined industrial infrastructure rather than a clean sci-fi facility, military base or generic factory. Use fractured retaining walls, tilted concrete slabs, exposed steel, enormous ducts, broken viaducts, abandoned machinery and partly buried structures.
- Compose a few large, memorable forms rather than filling the map with props. Each major area needs a recognizable silhouette or landmark. Let empty space and distant structures create a sense of scale.
- Pilots are small, mechs are large, and the environment is larger still. Frame the sky and horizon with enormous structural remnants; let distant scenery imply a world beyond the arena.
- Ruins should feel authored, not randomly damaged. Give structures a plausible original purpose, then show a few deliberate failures: a collapsed span, displaced slab or severed support. Use odd angles and asymmetry selectively.
- Preserve open flight routes and generous sky exposure. Ground routes, boost ramps and reachable high ground must remain clear; major perches should have multiple approaches. A mech must fit and turn on its intended routes. Decorative rubble must not create invisible collision or snag movement.
Lighting and materials
- Two-tone cel shading: one lit surface tone and one shadow tone. Use a clear light/shadow boundary and deliberately chosen cool shadow colors. Avoid extra stepped bands or smooth glossy PBR gradients. Atmospheric fog and contact shadows may remain soft.
- A pronounced directional rim light should separate silhouettes from the world. Use a narrow, coherent rim on pilots and mechs, with restrained use on hero architecture. Rim lighting is not a constant neon outline or a substitute for a key light.
- Use a single dominant sun, controlled fill and a consistent light direction across the environment, characters and effects. Preserve cached static shadows where useful. Let large shadow shapes organize the composition.
- Matte, broad surfaces with subtle weathering at meaningful edges and joints. Large stains, faded paint, cracks and occasional graphic markings are preferable to noisy detail textures.
- The sky should be broad and illustrated in character, with a few purposeful cloud masses. Layer foreground, middle distance and distant ruins using aerial perspective; haze should become denser and lower-contrast farther away without hiding nearby enemies or landing surfaces.
Palette
Muted does not mean monochrome. Use dusty stone, washed concrete, aged steel, faded oxidized red and cool slate shadows, with a pale blue-gray sky. Vary value and temperature to distinguish adjacent surfaces. Use restrained accent colors for recognizable landmarks and route markings. Reserve the strongest contrast and chroma for pilots, pickups and combat effects.

See ART_BIBLE.md for the starting palette and visual rules. Treat exact colors as look-development values, not immutable requirements.
Implementation
Use `makeStage`, `addStageSolid`, and the environment kit. Author collision surfaces with the deck, ramp, terrain grid and viaduct builders in `packages/content/maps/architecture.ts`. The client and Rapier use the same solids, including the terrain panel vertices and ramp transforms.

Review routes in the playable graybox before adding finishes. Keep paint, trim and GLB fittings in the client environment. Instance repeated modules and keep their visible profiles flush with the shared collision surfaces.
Acceptance
Capture comparable gameplay screenshots at ground level, ramp approach, high altitude, looking down and during the mech battle. The arena should read as a strange ruined place, not a graybox with a fog filter. Landings, cover and enemy silhouettes must remain legible at speed and on lower quality settings. Confirm that the art pass does not compromise flight, bot routes, mech clearance or multiplayer behavior.

Avoid neon cyberpunk, glossy armor lighting, uniform gray concrete, random rubble, ornamental sci-fi greebles, gratuitous warning stripes, thick outlines everywhere and heavy post-processing.

### Sluice

The transfer bridge crosses a drained spillway and joins two raised aprons. A broken return chute aims toward the catch deck, while the filter gallery rises from the north bank. Oxide guide rails on the intake gantry point toward the original spillgate beyond the arena. One of its arches survives with a crane above it. Bent reinforcement and the separated east abutment show where the second span failed.

Chalk concrete, teal steel, slate shadows, and faded oxide paint carry from the playable ramps into the old works. Tall shoreline trees and broad leaves frame the basin, with shorter plants growing in the seams and on existing baffles. Beyond the breakwater, ridges and a broken viaduct frame the reservoir. The sky uses procedural banks and cirrus with warm silver linings. Stack exhaust, a seeping outfall, and moving water sit beyond the playable routes.
