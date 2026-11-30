# Bedlock environment style

Treat the two maps as an internal development build. Both should read as playable grayboxes under natural daylight. Use the practice range to check new materials and the match map to check navigation and faction readability at distance.

## Materials and light

- Use neutral concrete for the ground and walls, muted steel for ramps and decks, and dark recesses for openings. Distinguish adjacent surfaces by value. Keep the sky pale blue and the shadows neutral.
- Use a single sun with simple baked shadows. Keep haze subtle at combat distances. The shared materials and post pipeline support look development. Bloom, grain, vignette, and decorative atmosphere are off by default.
- Reserve saturated color for factions, resources, hazards, and combat feedback. Give objectives a distinct shape as well as a color. Keep physical wayfinding markings sparse and place signs where a player needs to identify a shop, healing station, or traversal route.

## Building a space

- Use `makeStage` to assemble a level. Use `addStageBox` for collider-aligned floors, walls, barriers, platforms, and ramps. Use `addBuilding` and `EnvironmentKit.frame` for simple contextual geometry. Named finishes in `palette.ts` and `materials.ts` share lighting and haze. Keep batching and cached shadow maps.
- Favor large forms and flat faces. Align covers, edges, and markings with collision. Keep static scenery away from traversal clearance. Use simple geometric placeholders for players and objectives.
- In grayscale, the next landing, the edge of cover, and the drop should read immediately. Then check that faction markers and pickups remain distinct against the background. Inspect street, roof, and tunnel views in an actual browser.

## Interface

Use plain labels, system typography, small groups of related controls, and consistent spacing. Give the crosshair, health, ammo, and objective state priority. Use settings and debugging overlays to expose development information on demand. Keep faction colors tied to faction state.

Use [palette.ts](apps/client/environment/palette.ts) for visual defaults. The `quality` URL parameter adjusts rendering cost.
