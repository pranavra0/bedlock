# Bedlock — Art Bible

*Visual direction v1 · Working reference for asset selection, rendering, environment design and combat presentation*

## 1. The image we are trying to make

A frame from a stylish anime action sequence: an expressive adult pilot with a floating gunbot and a katana rockets over the remains of an immense industrial civilization. A giant mech is fighting in the distance, dwarfed by the ruins beyond it. Hard two-tone shading, luminous rim light, restrained colors, illustrated haze and graphic action effects give the image a deliberate, animated quality.

The setting is contemplative and strange. The characters are fashionable and mischievous. The combat is absurdly energetic. Bedlock is not a military simulator, a clean cyberpunk city or a grim survival game.

**Signature:** a quiet, immense world interrupted by tiny, stylish people doing ridiculous things at high speed.

## 2. Reference roles

| Reference | Borrow | Do not copy |
| --- | --- | --- |
| Phantom Dust | Ruined infrastructure, isolated and uncanny spaces, weathered scale | Specific maps, architecture layouts, characters or assets |
| Supplied cel-shaded Battlefield clone screenshot | Silhouette separation, blue-gray atmospheric layering, hard character shadows and illustrated cloud shapes | Military armor, tactical HUD or exact dark city palette |
| SideArms.io | Pilot/drone/mech scale relationships and aerial combat readability | Proprietary assets or a fixed visual identity |

Reference images are targets for specific decisions, never a request to reproduce an entire game.

## 3. Rendering language

### Two-tone cel shading

Exactly two primary diffuse lighting tones: lit and shadow. The boundary is crisp with enough antialiasing to avoid shimmer. Shadow color is intentionally cooler than the lit color rather than pure black or a neutral multiplier. Ambient fill must not wash out the separation. Texture color variation may remain; it must not create additional artificial shading bands.

Cel shading rules
The cel shading must look graphic and intentional, not merely flattened.

Requirements:
- one clear lit tone and one clear shadow tone
- noticeably stronger value separation between lit and shadowed areas
- shadow tone must be cooler and darker, not just slightly dimmer
- character shading must read cleanly at gameplay distance
- atmospheric fog must not erase the light/shadow read on pilots
- directional rim light should separate the character from the background
- key silhouettes should remain readable in motion and at range
- avoid muddy midtones and excessive desaturation on the character
- do not let the environment and characters collapse into the same value range
The pilot, gunbot and mech should visually pop against the environment through controlled contrast, rim light, and a cleaner tone split.

### Rim light

A clearly visible, directional edge light on pilots, drones and mechs, keyed to a consistent light direction. Favor a pale cool-white or blue-white edge that reads against dark ruins. Use a narrow rim with a strong graphic shape, not a full-body glow or a uniform Fresnel halo. Use more restrained rims on selected foreground structures.

### Outlines and contact

Test thin, dark, colored silhouette outlines on characters and select hero objects only. Do not outline every environmental edge. Prefer deep blue-charcoal over black. Keep soft local contact shadows and coherent cast shadows so stylized objects still occupy physical space.

### Atmosphere

Depth is essential: a crisp foreground, a readable middle distance and progressively softer, lower-contrast distant ruins. Keep fog matched to the sky and outside the main combat space where possible. Use large illustrated cloud masses and broad light shapes. The game must read in upward, downward and horizontal views.

## 4. Starting palette

These sRGB hex colors are suggested swatches, not mandatory material values. Tune them together in a rendered look-development scene.

| Role | Swatch | Intent |
| --- | --- | --- |
| Deep ink | `#27343F` | Recesses, outlines, deepest shadows |
| Shadow slate | `#647888` | Cool shadow family |
| Weathered steel | `#849496` | Metal structures |
| Dusty concrete | `#B9B6A6` | Broad architectural surfaces |
| Chalk highlights | `#D7D4C3` | Sunlit exposed planes |
| Oxide red | `#A36E5D` | Faded machinery and landmarks |
| Atmospheric sky | `#A9BEC9` | Sky and distant silhouettes |
| Rim light | `#DDECF2` | Narrow character edge highlights |
| Combat amber | `#E9B465` | Exhaust and selected hit effects |
| Tech teal | `#78C2C0` | Drone and selected pickup accents |

Muted environment colors are the baseline, not a ban on interesting color. Favor complementary warm stone and cool shadow tones. Pilots can use distinct fashion colors; critical effects and pickups get priority. Avoid a universal color-grading filter that removes those differences.

## 5. Character design — adult anime fashion, not spacesuits

Pilots should look like stylish adult anime action characters rather than military troopers, generic astronauts or armored superheroes. Aim for a slightly provocative, confident streetwear/action-fashion sensibility: fitted or cropped jackets, shorts or fitted separates, asymmetrical layers, exposed shoulders or midriff where appropriate, tall boots, distinctive hair and expressive poses. Use taste and intentional silhouette design rather than gratuitous exposure or body-focused camera framing.

- One strong silhouette, one dominant clothing shape and one or two memorable details. Hair, jacket hems and boots should read in normal gameplay framing.
- Prefer recognizable clothing construction to painted-on panel lines. Rocket boots, sword and gunbot supply the sci-fi identity; the clothes do not need to look futuristic.
- Use mature adult proportions, readable anatomy and expressive posture. Avoid juvenile-looking characters, exaggerated sexual anatomy and generic tactical equipment.
- Keep the existing rig and animation compatibility where practical. If a new licensed adult character is a better fit, inspect the actual mesh, license and animation compatibility before replacing the current GLB. Make authored model and material changes in a normal asset editor; do not generate clothing or pseudo-detail by painting UV atlases from Python.
- Character variation should come from coherent colorways, clothing and hair, not a blanket glowing tint. Check team readability and color contrast against the arena.

Character direction — anime tactical pilot suit
Pilots should look like stylish adult anime combat pilots, with a silhouette inspired by high-mobility tactical pilot suits rather than generic superheroes, astronauts, or casual streetwear.

The target feel is:
- sleek
- mature
- fitted
- dramatic
- slightly sensual
- combat-ready
- high-mobility
Use a design language based on:
- close-fitting bodysuit foundations
- segmented armor or hard-surface panels on shoulders, forearms, hips, thighs, knees and boots
- elegant leg silhouette and strong boot design
- narrow waist and confident torso framing
- optional cropped jacket, harness or asymmetrical upper-body detail
- anime-tech details such as neck seals, connectors, seam lines, small emitters and compact utility hardware
- expressive adult hairstyle or distinctive headgear / visor
- visual balance between exposed fitted surfaces and structured armor pieces
Avoid:
- generic superhero spandex
- Western comic-book “spandex hero” proportions
- bulky military plate carriers
- casual hoodie/streetwear looks
- plain civilian clothing
- childish or school-uniform-coded silhouettes
- overcomplicated greebles and excessive hard-surface noise
The pilot’s sci-fi identity should come from the suit construction, boots, drone, sword and motion language. The character should immediately read as an anime heroine built for extreme mobility and aerial combat.

### Gunbot

A compact companion with an immediately recognizable face/front and a little personality. Floating posture, reactive aim, weapon recoil and animation can sell its character without adding visual clutter. Avoid large tactical backpack silhouettes or an oversized weapon blocking the pilot.

### Mech

A huge, expressive mechanical combatant that appears to inhabit the same illustrated world. Keep a simple strong silhouette, recognizable joints and weapons. Its scale, heavy footsteps, weight shifts and deliberate attack anticipation should sell power more than armor detail. Apply the same two-tone and rim rules used by pilots. Preserve clear attack telegraphs.

## 6. Environment design

See `ENVIRONMENT_STYLE.md` for detailed guidance. Compose ruined infrastructure as an aerial playground, with clear movement routes and vast contextual structures. The map should tell its story through scale, collapse, weathering and empty space rather than signs, invented corporate lore or decorative prop density.

One recognizable landmark is more valuable than fifty interchangeable sci-fi props. Let the player see that landmark from above and below. Keep flight and mech routes accessible and make visual surfaces match collision where it matters.

## 7. Motion and combat effects

Visual energy comes from animation, timing and silhouettes. Aim for expressive airborne poses, strong directional lean, decisive sword anticipation and follow-through. Use short graphic slash arcs, sharp impact stars, compact smoke clouds and tapered directional streaks. Prefer a few big, clear shapes to showers of small particles. Keep existing smoke trails where they work; remove or simplify effects that obscure opponents or cost too much.

Borrow fighting-game timing for successful melee: very brief confirmed-hit pose holds, a strong impact shape, an audible hit confirm and a restrained camera impulse. A missed attack must feel different from a landed attack. Keep these effects local and presentation-driven unless gameplay changes are explicitly validated by the authoritative simulation. Avoid global screen freezes, constant shake and effects that conceal telegraphs.

## 8. UI and camera

Keep the current HUD functional and compact. Clear fuel, health, ammo, crosshair and phase information matter more than a new interface theme. Use confident typography and simple graphic hierarchy; do not add a themed panel to every number. Keep the pilot readable in normal third-person framing and preserve visibility when aiming, boosting and fighting the mech. Art direction must work with the actual gameplay camera, not only staged close-ups.

## 9. Look-development workflow

1. Establish a repeatable practice-mode gameplay viewpoint with one pilot, gunbot, mech, nearby ruined structure and a distant landmark. Use the real renderer and existing assets, not an isolated promotional render.
2. Capture a baseline. Tune the two-tone response, shadow color, directional rim and fog together. Compare a handful of lighting treatments from the same camera before choosing one.
3. Choose and inspect the pilot's clothing and silhouette. Apply the selected rendering treatment to the pilot, equipment and mech together. Verify animations, attachments, material slots and scale.
4. Apply the world treatment to a playable arena slice. Inspect ground, flight and boss viewpoints. Extend it only once the slice is cohesive.
5. Compare actual before/after screenshots, test at normal movement speed and profile eight actors. Keep the simplest successful implementation; delete abandoned experiments.

## 10. Review standard

A successful gameplay screenshot should show a recognizable two-tone lighting response, a crisp directional character rim, a muted but varied palette, an unusual ruined landmark and a convincing sense of scale. In motion, pilots should look expressive, hits should read immediately and the arena should stay navigable. No screenshot-only hacks.

Do not ship unlicensed assets, hardcoded outfit-generation hacks, generic procedural humanoids, noisy industrial clutter, neon cyberpunk glow, excessive bloom or gratuitous post effects. Keep asset sources and modifications documented in `ASSETS.md`; finished runtime assets belong in `public/`. Git history is the archive for discarded scripts and experiments.
