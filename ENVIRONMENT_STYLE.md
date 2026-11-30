# Bedlock environment style

Build the pilot arena around three routes: open ground, banks and launch ramps, and reachable high ground. Start with broad planes and clear silhouettes. The current flight yard uses authored ramps and a bridge to test approach angles, lip launches and crossfire. Its quarry walls and cooling towers extend the view beyond the collision boundary. Instanced Quaternius supports trim the bridge and outer retaining wall.

## Materials and light

- Use neutral concrete, chalky stone, muted steel, dusty earth, and dark recesses. Separate overlapping surfaces by value. Keep the sky pale blue and the shadows neutral.
- Use one sun, restrained fill, and cached static shadows. Match haze to the sky and reserve stronger haze for the scenery beyond the arena. The palette and environment kit provide shared materials, batching, and lighting.
- Use authored pilots and equipment with a shared cel-shading ramp. A soft contact shadow keeps each pilot grounded, and warm exhaust reads against the pale sky. The flight suit uses muted blue fabric with a seat-color panel.
- Reserve saturated color for pilots, pickups, hazards, and combat feedback. Give pickups shape as well as color. Use sparse edge warnings and signs for routes that benefit from a label.

## Building a space

- Use `makeStage` to assemble a level and `addStageBox` for collider-aligned floors, walls, cover, and ramps. Share map descriptors between physics and rendering. Use `EnvironmentKit.frame` for large contextual forms and repeated scenery.
- Give important perches at least two approaches. Leave enough open ground for a larger actor to pass and turn. Check that high ground has both cover and exposure and that ramps carry a pilot cleanly over the lip.
- In grayscale, the edge of cover, next landing, and drop should read immediately. Inspect the ground, ramp approach, overhead, and downward views in the browser. Check character, pickup, and rocket silhouettes against the sky and concrete.

## Interface

Use plain labels, small groups of related controls, and consistent spacing. Give the crosshair, health, fuel, ammo, and phase priority. Put tuning and debug overlays behind controls. Use [palette.ts](apps/client/environment/palette.ts) for visual defaults.
