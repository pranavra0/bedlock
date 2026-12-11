# Art and environment

Bedlock is vibrant anime retro-futurism with the energy of old multiplayer frag montages. Influences are GunZ, Jet Set Radio, FLCL, Super Mario Sunshine, Gravity Rush and NieR's landscapes, with Mirror's Edge-like architectural clarity. Its main world, Paradiso ([docs/paradiso.md](docs/paradiso.md)), is a floating exhibition island of painted streets, sweeping rails, red canyons and suspended gardens under a bright summer sky. The older arenas, Sluice and Dunes, keep their concrete-and-meadow look. Shopify's [BFCM skate game](https://shopify.engineering/bfcm-skate-game) is a reference for clean, performant browser stylization, not subject matter. Take influence from none of these directly; copy no assets, layouts or characters.

The world is large, calm and legible. Players, pickups and combat cues are the loudest things on screen.

## Color script

- **Sky is the one big color moment.** Keep the bright, saturated blue and the illustrated clouds. Haze must not flatten it into overcast.
- **World is colorful at large scale and quiet at small scale.** Each Paradiso region owns a few broad mid-value planes, one accent and a shadow hue (`regions[].palette` in `packages/content/maps/paradiso/plan.ts`). Large surfaces stay close in value within a view, and chroma comes from big painted planes, not texture noise. Fine detail stays low-contrast, so the eye still finds actors first. Sluice and Dunes stay restrained: concrete, slate, aged steel and oxide.
- **Glow belongs to gameplay.** The environment never emits light in a pickup or ability hue: patch cyan, rig violet, health green or down-patch red. Lamps, crystals and signage glow amber, coral, warm white or gold.
- **Traversal infrastructure has one shared language.** Rails, pads, rings, cannons and updrafts use white, red and gold in every region, so players read what a structure does before where it is. The conventions are in docs/paradiso.md.
- **Actors and cues carry saturation.** Pilots, gunbots, weapons, chips, health, armor and ability effects each get a distinct hue. Hostile launches and danger read differently from voluntary flight.
- Use the runtime palette in `apps/client/environment/palette.ts`. Add colors there, not inline.
- Match phases may shift the sky: bright day for FFA, warmer light as the Titan showdown begins. Change light and sky, never gameplay readability.

## Rendering

- Visual hierarchy: soft, colorful painted environment; crisp, ink-outlined characters and equipment; extravagant graphic combat effects.
- Crisp cel shading: two diffuse tones with a hard boundary. Shadows are chromatic, never grey: they keep the paint's hue, cool under the sky fill (`skyFill`) and warm slightly where they face down (`bounceFill`). Lit faces step brighter as they turn toward the sun, so planes separate. Saturation boosts use vibrance, so pastels gain hue while vivid paint holds.
- Pilot skin uses warm light and rose-toned shadows. Matte cloth keeps a firm shadow edge with sky fill on upturned folds. The sculpted hair carries angular painted shine bands, while hardware catches small, sharp glints.
- Actors get a narrow sun rim and a cool sky rim (`skyRim`) on upturned shadow edges. Both rims pick up the underlying pigment, with quieter edges on skin and fabric.
- Ink outlines are inverted hulls in CSS pixels. The body contour uses warm sepia, and outfit ink takes its hue from the dye over a deep violet base. The line holds full weight to about 7 m, tapers to about 60% by 36 m and drops out at 60 m. Distant architecture stays lighter or unlined. Contact and airborne shadows stay soft and establish position.
- Haze is a slightly richer horizon blue, so distance turns blue rather than milky. Blends between blue and peach are lifted so they glow instead of greying.
- Grade inside the material shaders, not in a full-screen pass. Patch badges, the HUD and other sprites must keep their exact look.
- Separate foreground, middle distance and distant ruins with illustrated clouds, light haze and value steps. Haze fades distance but must never wash out nearby enemies or landing surfaces.
- Keep post-processing light. Avoid muddy realism, neon cyberpunk and heavy bloom or blur.
- Use one shared procedural grain source for architecture. Let large stains, seams and fine aggregate read at different distances. Blend projection axes on sloped stone where the tier has room. Keep moving modules' paint attached to the module.

## Motion and effects

Expressive effects driven by actual motion are the signature. The game should look fast even in a still frame.

- Jet ribbons show speed and direction. Dashes get a brief directional accent.
- Smoke, dust, steam and clouds react to movement: trails, shear, drifting columns after explosions. These are visual only and must not hide opponents or block sight lines.
- Blade arcs match damaging reach. Parries have a distinct stance, a ring flash and a metallic bell.
- Hitstop, ink flashes and cancel afterimages mark contact. Reserve strong effects for major exchanges. Simulation, networking and mouse aim never freeze.
- The gunbot has personality. Docked, deployed, returning and unavailable states read through animation, sound and equipment cues rather than interface elements.
- Ability effects communicate their physical behavior, reach and danger.

## Characters

- Individual pilots in utility streetwear with expressive poses, compact jet equipment, blades and companion robots. Avoid generic soldiers and heavy armor.
- Pilots are anime action-game protagonists: attractive, athletic and confident, never frumpy or bodybuilt. A round head with a small chin, large drawn eyes set flush in a flat face, a slim neck, long limbs, small hands and feet, and clean planes with no sculpted muscle striations. Body A is curvy and narrow-waisted; body B has a swimmer's build. Faces are drawn, never sculpted; cute faces rest on a cat mouth, cooler ones on a short line.
- Appeal is fan-service tier (decided 2026-12-09): fitted pilot suits, emphasized curves and long legs, confident posture, on clearly adult pilots. Proportion, tailoring and posture still carry it. At idle, pilots stand with shoulders down and back, chest up, arms close and hands loose.
- Every pilot starts from swimwear and layers clothes on top (top, outerwear, bottoms, legwear, shoes, headwear, back, charms). Players dress their own pilot; nothing is locked. Dyes stay matte; no glow on cosmetics.
- Clothes are tailored, not inflated. Hems run level, loose cloth falls from the chest, upper arm or upper thigh instead of tracing every curve, cuffs taper where the garment has a cuff, and footwear has a toe box and a painted sole. Oversized means a deliberate fall, never a balloon. Each garment offers a few fit controls (fit, length, sleeves, waist, leg shape, sole) so the same item makes different silhouettes.
- Random pilots dress from one style kit and one colour story (two neutrals and an accent), so they look designed rather than assembled.
- Silhouette is the identity. Cloth, ribbons and headgear exaggerate motion and set pilots apart at a distance.
- Titan reads as a distinct, larger figure, not a scaled pilot.
- Preserve attack telegraphs and keep opponents unobscured.

## Maps and assets

- Distinctive spillways, gantries, ramps and towers with large readable shapes, restrained graffiti, signage and wear. Sluice centers on the transfer bridge, spillway, return chute and intake gantry. Dunes is a floating island of rolling meadow and sand around a lattice tower, a broken ring overpass, a dam with a bunker, a shed hollow, a crater and a trench. The target is anime Breath of the Wild crossed with NieR's landscapes. The ground is painted, not textured: broad cool and warm meadow drifts, brushed turf edges onto rippled sand, warm stone only on the steepest faces, and shadows that keep their hue. Grass clumps, flower patches and small stones are scattered once and fixed in the world, never a carpet that follows the camera, so the field stays calm at boost speed and gives the eye something to streak past. Nothing in the meadow stands above a pilot's knee. Drifting cloud shadows cross the whole island, and its sides show layered sandstone beds that cool toward the underside. The fixtures keep the plain finishes until their art pass.
- Paradiso composes at island scale. Each region has one landmark silhouette of a distinct shape class (needle, ring, arch, tower cluster, waterfall, windmills, shaft), visible from most of the island. Mid-height mass stays under about 60 units so landmarks own the skyline. Personality comes from composition, graphic design, color and motion (banners, rotating antennas, aircraft, waterfalls, petals and cloud shadows), not intricate models. Movement disturbs the world visibly but cheaply: dust from slides, bent vegetation from fast passes, petals and paper from explosions. These effects are presentation-only.
- Imported assets are components, not layout. Every import is rescaled to Bedlock units, remapped onto the region palette as vertex color and drawn with the shared cel shading and outline tiers. The curated pack list is in docs/paradiso.md; grow it only when a region needs a role it doesn't fill.
- Geometry communicates routes, launch angles and natural encounters. Preserve open flight routes, ramps, multiple approaches to high ground and Titan clearance. Decorative geometry must not snag movement or create invisible collision.
- Author shared solids in `packages/content/maps/` using the existing architecture builders. Keep client paint, trim and fittings flush with collision geometry; instance repeated props.
- Use licensed assets, record their sources and modifications in [ASSETS.md](ASSETS.md), and keep runtime assets in `public/`.

## HUD

- Ultra-minimal, retro-digital typography and graphics. Keep the health treatment close to the body.
- Menus follow the HUD: plain text commands on a dark fade, one rust accent, no cards, paint bands or tab bars. The pilot standing in the sky carries the colour.
- Show health, fuel, armor, ammunition, selected weapon, chip count, crosshair, the equipped ability, gunbot availability and necessary ranking. Avoid large ability bars, charge meters and cooldown grids.
- Weapons, abilities, chips, health and armor pickups must be visually distinguishable.
- Airborne shadows and drop lines establish spatial position. Music and effects must not mask combat cues.

## Developer views

- `?lookdev=character`: pilot camera, animation and lighting comparisons.
- Development server: `?lookdev=ground&quality=medium`; other fixed views are `ramp`, `high`, `down`, `mech`. Add `&light=soft` or `&graybox` to compare lighting or collision geometry. `?graybox` alone enables playable graybox.
- `?quality=medium` or `?quality=low`: lower render cost.
- Development comparisons: add `&finish=classic` to isolate the previous material treatment, or `&aa=smaa` to try screen-space antialiasing. Match the camera and quality tier between captures.
- `npx tsx scripts/look-shots.ts <out dir> [shot ...]` captures character lookdev and gameplay-distance arena views with draw counts, for before-and-after comparisons.
- Compare the same gameplay viewpoints before and after visual changes. Check ground and aerial routes, bot navigation, Titan clearance, silhouettes and frame time.
