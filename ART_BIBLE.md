# Art and environment

Bedlock takes place in weathered industrial ruins. Use broad silhouettes, quiet backgrounds and readable high-speed combat. Phantom Dust is a reference for atmosphere and scale, not assets or layouts.

## Rendering

- Use two diffuse tones with a crisp boundary, cool shadows and a narrow directional rim on actors. Keep outlines restrained and contact shadows soft.
- Separate foreground, middle distance and distant ruins with illustrated clouds and haze. Keep nearby enemies and landing surfaces readable.
- Favor dusty concrete, slate, aged steel, oxide and pale sky colors. Reserve strong contrast and saturation for actors, pickups and combat cues. Use the runtime palette in `apps/client/environment/palette.ts`.
- Use one shared procedural grain source for architecture. Let large stains, seams and fine aggregate read at different distances. Blend projection axes on sloped stone where the tier has room for it. Keep moving modules’ paint attached to the module.
- Use simple pilot, gunbot and mech silhouettes, expressive animation and brief, legible attack effects. Preserve attack telegraphs and avoid obscuring opponents.
- Keep the HUD compact; prioritize health, fuel, ammo, crosshair and phase information.

## Maps and assets

- Build recognizable ruined infrastructure with plausible original functions and deliberate structural failures. Sluice centers on the transfer bridge, spillway, return chute and intake gantry.
- Preserve open flight routes, ramps, multiple approaches to high ground and mech clearance. Decorative geometry must not snag movement or create invisible collision.
- Author shared solids in `packages/content/maps/` using the existing architecture builders. Keep client paint, trim and fittings flush with collision geometry; instance repeated props.
- Use licensed assets, record their sources and modifications in [ASSETS.md](ASSETS.md), and keep runtime assets in `public/`.

## Developer views

- `?lookdev=character`: pilot camera, animation and lighting comparisons.
- Development server: `?lookdev=ground&quality=medium`; other fixed views are `ramp`, `high`, `down`, `mech`. Add `&light=soft` or `&graybox` to compare lighting or collision geometry. `?graybox` alone enables playable graybox.
- `?quality=medium` or `?quality=low`: lower render cost.
- Development comparisons: add `&finish=classic` to isolate the previous material treatment and pressure-wheel batch, or `&aa=smaa` to try screen-space antialiasing. Match the camera and quality tier between captures.
- Compare the same gameplay viewpoints before and after visual changes. Check ground and aerial routes, bot navigation, mech clearance, silhouettes and frame time.
