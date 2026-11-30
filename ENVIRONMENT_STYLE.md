# Bedlock environment style

Vesper Relay is the visual baseline for Bedlock. Treat the combat yard as a rooftop in a painted occult-industrial city. Give the player a dark, readable foreground, a few amber cues at human scale, and silhouettes that lighten into lavender with distance.

## Color and light

- Use indigo and slate for structure, pale blue-violet for exposed edges, and amber for working lights and route markers. Use muted brick red for hazards. Keep faction hues and saturated spirit color rare so actors and objectives read first.
- Light the world with three bands from one sun. Indigo shadows retain color. Hard rim steps favor the sunward side, and thin painted caps pick out ledges from both approach directions.
- Keep haze light through the close combat range. Build depth with near facades, paler skyline silhouettes, and large cream-and-violet cloud bands. Bloom comes from explicitly emissive fixtures and crystals. Dust, grade, and vignette stay below the visual weight of traversal cues.

## Building a space

Pass a level builder to `makeStage` with the center of its playable shadow coverage. In the builder, use `addStageBox` for collider-aligned floors, walls, barriers, ramps, platforms, and catwalks. Use `addBuilding` for exterior volumes and `EnvironmentKit.frame` for trims, vents, pipes, signs, fixtures, and occult machinery. A named finish gives every piece the shared lighting and haze. The kit batches matching pieces and registers solid shadow casters and emissive finishes.

Use a few large forms and one directional landmark per space. Put detail into inset panels, simple banding, and repeating bays. The facade shader draws windows and floor bands in meters and fades fine detail with distance. Keep visual trim flush with traversal surfaces and place larger set dressing beyond combat collision.

## Checking the look

Check the firing line, west wall-jump corridor, east terraces, and the view back toward the intake. In grayscale, the target, next landing, cover edge, and drop should each read at a glance. At distance, check objectives against lavender haze and pair faction color with a shape or pattern.

Tune colors, light bands, rim, haze, emission, and post in [palette.ts](apps/client/environment/palette.ts). High is the default. Add `?quality=medium` for bloom and grade with a lower resolution cap, or `?quality=low` for the grade alone over the same lit and fogged scene.
