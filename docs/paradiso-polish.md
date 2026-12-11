# Paradiso polish pass

This is the plan for the broad polish pass on the island in [paradiso.md](paradiso.md). The target is a City Trial–style toybox: chunky rounded shapes, saturated color zones, one big silly landmark per region, and ground shaped like a skatepark. Small props and character pieces come in a later pass.

Approve or edit this plan before the build starts.

## What the audit found

Screenshots come from `npx tsx scripts/maps/paradiso-shots.ts <dir>`. Set `BEDLOCK_SHOTS_GPU=hardware` to render on the GPU and `BEDLOCK_SHOTS_MAP=dunes` to shoot Dunes for comparison.

- **Sawtooth edges everywhere.** Terrace faces, road shoulders, the ravine banks, the Peak and the island skirt render as stair-steps. The 2-unit heightfield can't hold a steep face, and each triangle takes one finish, so steep cuts zigzag in both shape and color. This is the main source of the "clipping" look, and it also catches pilots on lips.
- **Hard edges stop momentum.** Terraces have steep retaining faces and roads have shoulders. Room roofs are flat slabs that sit proud of the meadow as gray rectangles. You can't dive into a dip and ride it back up the way you can on Dunes.
- **Junk geometry.** It reads as random:
  - the offset decks stacked round the Spire
  - floating red slabs over the ravine
  - the "low ruins" in Bloom, which read as yellow and green bricks
  - the three windmills, which read as tall slabs
  - the blocks on the Highlands summit
  - the white slab clutter at Cloudport
  - the teal slab and pillars cutting into the Colosseum bowl
  - the plain wedges under the Garden and the sky islands
- **The city.** About fifteen flat-roofed red boxes overlap at odd angles over the ravine. None of them reads as a building. The streets are gray shadowed gaps.
- **Two climates, one seam.** The west is Dunes green and the east is sand, split along a straight north–south line. The gray cliff rock matches neither.
- **Dunes styling never made it over.** Paradiso has no grass clumps or flowers, no painted patches, no road markings, and none of Dunes' soft warm shadows. Its rock is flat gray.
- **Underground.** The tunnels are dark, flat and featureless, and they're so narrow that the camera clips the walls.
- **The Peak plume** is a giant checkered ribbon across the sky that's louder than any landmark.

## Direction (your rulings)

- The City Trial toybox look replaces BotW/NieR for the map. It keeps Dunes' painted ground and grass-clump technique, recolored brighter.
- The center becomes a small toy town.
- The desert is the Ruins and the Colosseum only. The ravine takes the look of the land it passes through.
- The ground is shaped like a skatepark by default. Hard walls stay only where they're useful.
- The underground becomes big caverns with skylights.
- Assets are CC0 packs, restyled to one look.
- This pass covers shape, color zones and landmarks. Props come later.

## 1. Skatepark ground

These rules apply everywhere a pilot can ride:

1. **No accidental lips.** Any rise under 1.5 units has to ramp. Anything that stops a pilot must be a deliberate wall at least 4 units high, which a pilot can wall-kick.
2. **Terrace faces become quarterpipes.** The step between two levels becomes a curved transition with a radius of 6–10 units. It runs nearly vertical only for the last unit, under a rounded coping lip, so a dive down the face carries back up the next one. Wall-kick cliffs keep their sheer faces: the Highlands' south and west cliffs and the Peak's north face.
3. **Roads blend.** Road shoulders become wide fillets back to the ground with no step. Roads keep their banking.
4. **Valleys get a U-shaped cross-section.** The ravine, the gorge and the Valley Lane cut become halfpipes: a flat floor, curved walls and a rounded top.
5. **Dive-and-ride spots on purpose.** Each region gets at least one bowl or dip that a pilot can dive into from height and pump back out of: the Colosseum, a meadow bowl in Bloom, a sand bowl in the Ruins, the town fountain bowl, and the Peak's runout.

Technique:
- **Smooth steep faces.** Steep faces leave the heightfield and become smooth swept meshes for render and collision, the way `islandSides` builds the rim cliffs. The heightfield keeps only gentle ground. If that turns out too costly, the fallback is a 1-unit heightfield inside the cut areas.
- **Blend finishes.** Ground finishes blend per vertex instead of per triangle, which removes the color zigzag.
- **Smooth the skirt.** The island skirt follows a smoothed rim outline instead of grid cells.

## 2. Color zones

Each region owns one ground color, one accent color and one landmark color, and everything else stays quiet. The values below are starting points. I'll tune them from screenshots.

| Region | Ground | Accent | Feel |
| --- | --- | --- | --- |
| Sunburst town | Warm cream paving, mint lawns | Tomato red, sunflower yellow roofs | Toy town square |
| Launch Peak | Grass slopes up to warm lilac rock | Rocket white and red | Mountain with a toy on top |
| The Highlands | Deep green, blue-gray cliffs | Waterfall white, wood brown | Cool, breezy |
| Bloom Valley | Dunes green, as today but brighter | Flower pink, windmill cream | Meadow |
| Sunset Ruins | Peach and apricot sand, banded coral rock | Turquoise tile, cactus green | Toy desert |
| Cloudport | Light concrete, sky-blue lines | Hazard orange, navy | Toy airport |
| The Underground | Teal stone, warm-lit floors | Crystal magenta, lamp amber | A glowing cave, not a basement |
| The Garden and the sky islands | Bright lawn, white stone | Gold trim | Heaven garden |

The green-to-sand change runs along the ravine's south end and the Ruins' rim, blended over about 30 units with grass tufts thinning into sand. The rock band stops being neutral gray: each region's cliffs take that region's rock tint.

## 3. Landmarks

One oversized, silly hero piece per region, to steer by. The existing skyline rule still holds: each silhouette appears once, and everything else stays low. Cut or swap any of these.

| Region | Landmark | Notes |
| --- | --- | --- |
| Sunburst town | **The Sunburst**, a giant spinning pinwheel sun on top of the Spire | The Spire becomes a clean striped mast. The pinwheel turns slowly and shows the town from anywhere. |
| Sunburst town | **The Helter-Skelter**, a candy-striped spiral slide | This is the Helix restyled. Its spiral road becomes a banked slide down the outside. |
| Launch Peak | **A giant toy rocket** nosing out of the summit crater | The silo exhaust becomes the rocket's thruster plume. The checkered ribbon goes away. |
| The Highlands | **A giant water wheel** at the Flume's head beside the falls | It turns with the water. |
| Bloom Valley | **The Big Windmill**, one huge rounded windmill on the hill | It replaces the two slabs. The sails turn. |
| Sunset Ruins | **Sunset Arch as a banded candy-rock arch**, plus **a giant cactus** | The cactus is a silhouette against the sky. The spires become rounded banded hoodoos. |
| Cloudport | **A docked blimp** at the mushroom control tower | The blimp can later carry an event. |
| The Garden | **One giant tree** whose roots hang below the island | It replaces the plain wedge underside. |
| The Underground | **A giant glowing crystal** in the Grotto cavern | Light from it shows up through the skylights. |
| Sky islands | Beacon: a **lighthouse**. Windbreak: a **giant windsock**. Sunset Isle: a **Ferris wheel**. | Each reads from the mainland. |

Landmarks are **sourced models**, not built by hand. Each one is recolored to its region's palette, scaled up, and given simple authored collision (masts, decks, the slide surface). Its moving parts (sails, wheels, the pinwheel, the blimp's bob) are animated in code. Where no good model exists, the landmark is swapped for one that does, rather than built from scratch.

Candidates found so far:

| Landmark | Candidate | License |
| --- | --- | --- |
| Big Windmill | [Quaternius Windmill](https://poly.pizza/m/WUbU1Nct2W), [Tower Windmill](https://poly.pizza/m/52yaPyaAAG) | CC0 |
| Giant cactus | [Quaternius Cactus](https://poly.pizza/m/HsEJgRLQWX) ([second](https://poly.pizza/m/97wBswIAvM)) | CC0 |
| Grotto crystal | [Quaternius Big Crystal](https://poly.pizza/m/pf5lzmgr2J) | CC0 |
| Garden tree | [Quaternius Twisted Tree](https://poly.pizza/m/8oraKn9m0x), [Tree](https://poly.pizza/m/qZtx0AHhcy) | CC0 |
| Ferris wheel | [CreativeTrio Ferris Wheel](https://poly.pizza/m/6CepsZjXBw) | CC0 |
| Toy rocket | [Kenney Space Kit](https://kenney.nl/assets/space-kit) (check at download), or [Minimal Cartoon Rocketship](https://poly.pizza/m/dsjkFYy-rb0) | CC0 / CC-BY |
| Blimp | [Blimp](https://poly.pizza/m/45-KKnBcxvE) | CC-BY |
| Lighthouse | [Lighthouse](https://poly.pizza/m/0t2ZYRBsqX-), or the CC0 [Low-Poly Lighthouse Scene](https://opengameart.org/content/low-poly-lighthouse-scene) on OpenGameArt | CC-BY / CC0 |
| Helter-Skelter, water wheel, windsock, pinwheel | No fitting model found yet. Check Kenney's kits at download, otherwise swap the landmark. | — |

## 4. The toy town

The center keeps its role, with short sightlines and close fights. The rebuild:

- **About eight chunky buildings** instead of the current fifteen-odd boxes. Each has rounded corners, a big colored roof (pitched, domed or striped awning), and readable doors and windows. Roofs sit at 6–14 so they're runnable, and ramps or kickers run between neighboring roofs, giving a rooftop line around the town.
- **Kept:** the Exchange (the through-running building on the west bank), the Gate, the Spire and the Helix, all restyled.
- **Cut:** the stacked offset decks, the floating slabs and the overlapping boxes.
- **Streets:** at least 14 wide, with rounded curbs (no lip) and painted markings like Dunes' roads.
- **The plaza:** a round **fountain bowl**, a shallow skate bowl with the Concourse well and its updraft at the center.
- **The ravine:** where it passes through town, it becomes **the Canal**, a toy concrete flood channel with smooth halfpipe walls, two or three bridges and openings from the Concourse. The Avenue crossing stays.

## 5. Underground caverns

- **Four big caverns:** the Grotto (crystal, under Bloom), the Machine Hall (pumps, north), the Station (Cloudport) and the Cistern (south). Each is about 40–60 across and 20 or more tall, with bowl floors and banked walls.
- **Wide halfpipe channels** join them, at least 16 wide. They replace the narrow tunnels.
- **Two or three skylights per cavern.** Each is a funnel bowl 12–20 across, open to the surface. A pilot can dive in from the surface or pump up and out. Light comes in through them.
- **Kept:** the Deep Line rail and the Concourse.
- **No more gray rectangles:** the gray roof slabs over the rooms go away. Cavern roofs are domed hulls under the surface, and the ground above them is ordinary meadow.

## 6. Assets

Licenses are checked at download and logged in `ASSETS.md`. All candidates below are CC0.

| Pack | Use |
| --- | --- |
| [KayKit City Builder Bits](https://kaylousberg.itch.io/city-builder-bits) | Chunky toy buildings, street lights and trees for the town. It has the closest look to the target. |
| [Kenney Platformer Kit](https://kenney.nl/assets/platformer-kit) | Toy platforms, flags, signs, bridges and springs |
| Kenney City Kit (Commercial and Suburban), Car Kit | Extra building parts and parked toy cars |
| [Quaternius Stylized Nature MegaKit](https://quaternius.com/packs/stylizednaturemegakit.html) | Trees, rocks and flowers for Bloom, the Highlands and the Garden |
| [Quaternius 150 lowpoly nature](https://quaternius.itch.io/150-lowpoly-nature-models) | Cactus and desert rock |
| KayKit Forest Nature Pack | Only if its license checks out as CC0 |
| Poly Pizza | Single pieces, CC0 only, case by case |

Pipeline: a script (numpy, like `build-anime-pilots.py`, or headless Blender) does three things:
1. merges the chosen meshes into a few atlas GLBs
2. remaps their colors onto each region's palette
3. strips the materials so the existing toon shader and outlines draw them

Gameplay collision stays authored in `island.ts`. Imported models are dressing only.

## Build order

1. **Ground.** The skatepark rules, smooth steep faces, finish blending, the smooth skirt, the climate blend, and Dunes meadow dressing (grass clumps, flowers, painted patches) carried onto Paradiso.
2. **Cleanup.** Remove or rebuild every junk piece from the audit.
3. **Underground caverns.**
4. **The toy town and the Canal.**
5. **Color zones and landmarks.**
6. **Asset pipeline and building facades.**

I'll take before and after screenshots of every region at each step. The plan tests (`plan.test.ts`) and `npm test` / `npm run build` keep the route network connected. `npm run map:metrics` checks travel times.

## Decisions

- Landmarks are sourced models, recolored and scaled. They aren't modeled by hand.
- CC-BY models are allowed. The game won't be released, so `ASSETS.md` records the author and link, and no in-game credits screen is needed.
- The build stops after step 1 (ground) for a playtest.
- The Peak coaster is left as it is in this pass. The Ring Line was already cut in the ravine rework.

## Progress

**Steps 1–6 were built on 2026-12-10 (6, 4, 5 and 3 in that order, after 1 and 2) and are waiting for a playtest.** Steps 7 and 8 are still to do.

### Step 1, the ground

- **One transition profile.** `transition()` in `island.ts` gives every reshaped edge the same cross-section: flat, then curling steeper, then a rounded lip.
  - Terraces now curl down to the ground as quarterpipes. The Highlands' south, southwest and west cliffs stay sheer for wall-kicks.
  - The ravine and the gorge are halfpipes. The gorge's ledge step is gone.
  - Shallow tunnel cuts curl up from their floor deck instead of stepping down.
  - Ground now blends into the room roofs over 24 units instead of 12.
- **Rim.** The rim follows a smoothed outline. The ground rolls over a rounded lip onto a tapered cliff skirt that pilots can wall-kick off. The client draws the lip as a smooth band over the heightfield's stepped edge.
- **Look.** The ground is one mesh with Dunes' painted meadow (`islandGround`, kind 16). Zone weights per vertex blend in three looks: the Ruins' toy desert, cream paving in the town core and on the apron, and cooler rock on the Peak and the Highlands.
  - Roads are Dunes-style ribbons with curbs and markings.
  - Grass clumps grow everywhere except the desert and the paving.
  - Room roofs and tunnel fills shade as ground.
- **Left for later steps:**
  - The Grotto sinkhole and the hangar tunnel's roof fills still show stepped edges (step 3).
  - The junk blocks are all still there (step 2).
  - The city is unchanged (step 4).

### Step 2, cleanup

Every junk piece from the audit is now rebuilt or gone. The rebuilds use a small set of rounded shapes in `island.ts`: columns, pads, rounded slabs, island undersides and barrel roofs. The client shades their curved sides smooth (`smooth` in the build, and `addStageSolid`'s `smooth` flag).

- **The Spire** is a striped mast. Six round pads on arms climb round it, one every 6 units, from the west roof up to a round deck at 70. The turbine sits on the deck's rim. Two islets lead on to the Garden, just west of the turbine's line.
- **The north crossing.** Its floating roofs are now a building on each bank and a water tower in the ravine between them, with the roofs at 27, 30 and 33. The switchback ramps became one banked ramp that winds from the bridge onto the east roof. The bridge stands on piers.
- **Sunset Avenue** stands on piers, and its east ramp now runs down onto the ground. The floating catch decks and the stray ramp are gone, and the stunt rail under the bridge stands on posts outside the channel.
- **Bloom.** The low ruins are gone, and the three windmill slabs are now one rounded windmill with a red cap. Its sails turn, drawn by the client, and carry no collision.
- **The Highlands.** The summit blocks are gone.
- **Cloudport.**
  - The hangars have barrel roofs that the east-bank ramps ride onto.
  - The control tower is a mushroom.
  - The crane's posts, decks and beam became three helipads on stems.
- **The Colosseum.** The teal slab and the square pillars are gone. A broken colonnade stands on the south rim. The two floating catch decks at the mouth are now hoodoo perches, and the east one still catches the arch turbine's throw.
- **The Garden and the sky islands** are rounded lawns on clods of banded earth that match the island's skirt, in place of the plain wedges. The clutter blocks on them are gone. The Peak's hangar-mouth posts and lintel are gone too.

Inconsistencies fixed along the way:
- The desert followed the Ruins' plan outline, and that outline's straight edge showed up as a north–south seam. The desert now has its own rounded outline round the Colosseum, the gorge and the spires, with a wandering edge blended over 30 units.
- Cloudport's return cannon, and the `sunset-avenue` site, were aimed under the Avenue bridge's deck. Both now sit on its top.
- The build promised turning windmill sails that the client never drew. It draws them now.
- Plan sites and landmarks were updated to the new geometry: the Spire, the Helix, the hangar roofs, `sunset-east` and the Colosseum. `plan.svg` was regenerated from them.

Left for later steps:
- The Exchange, the Gate and the four city blocks are unchanged (step 4).
- Sunset Arch is still built from segments, and the Peak plume is still the checkered ribbon (step 5).
- The underground rooms, the Grotto sinkhole and the shallow tunnel cuts are untouched (step 3).

### Step 6, the asset pipeline

- **Sourcing.** KayKit City Builder Bits, five Kenney kits, Quaternius' Ultimate Nature Pack and a dozen Poly Pizza models. Their sources and licences are listed in `ASSETS.md`. Six of the Poly Pizza models are CC-BY 3.0 and need credit.
- **Build.** `blender -b -P scripts/maps/build-paradiso-assets.py -- <download dir>` writes three files: `paradiso-town.glb`, `paradiso-toys.glb` and `paradiso-landmarks.glb`.
  - Every model loses its materials. Its colors are baked into the vertices from the region palettes. KayKit models are recolored by atlas swatch; the others by hue and value role, keeping each face's shade.
  - Turning parts are split out as named meshes: the Sunburst fan, the windmill's sails, the water wheel, the Ferris wheel and its 12 cabins.
  - `--only <group>` rebuilds one file. `PARADISO_ASSETS_DEBUG=1` prints each model's color roles.
- **Content.** Content stays model-free. `ParadisoBuild.dressing` lists `{ model, at, yaw, size, glow }`, and `dressed` marks the collision solids that a model replaces in the drawing. Every model stands on authored collision: a box for a building, a column for a mast, a pad, a drum or an ellipsoid.
- **Client.** `apps/client/assets/scenery.ts` loads the files before the stage is built.
  - `environment/scenery-view.ts` fits each model to its size: the base of its bounds sits at `at`, and any axes the dressing leaves out scale with the others. Still models are baked into the architecture batch (`toy`, and the unlit `toyGlow`). Moving parts get their own meshes: fans and sails spin, the Ferris cabins hang level, and the blimp bobs.
  - If a file is missing, its models are skipped and the solids underneath are left undrawn.

### Step 4, the toy town and the Canal

- **Buildings.** City blocks and the north crossing are KayKit shops and halls with tomato and sunflower roofs and pastel walls. Each stands on a box whose top is its roof. The Exchange's long walls wear hall facades. The south houses are Kenney suburban houses on a box plus a ridged roof hull.
- **The Spire** is a lattice radio mast with the Sunburst pinwheel on top. The six climbing pads are Kenney hex pads, with the arms removed. Its deck is a tall hex pad, and the Garden islets are hex pads too.
- **Town decks and ramps** take cream paving and a slate ramp finish instead of the region tomato.
- **The Canal.** A water strip runs down the ravine floor from z −45 to 52. The silo plume's checker lanes are finer and fade with distance.
- The east bank road is wider (half 7).

### Step 5, landmarks

| Region | Landmark | Model |
| --- | --- | --- |
| Sunburst | Spire | radio mast + windpump fan (spins, unlit) |
| Bloom | windmill | Quaternius windmill (sails turn) |
| Peak | rocket over the crater | Gambsmoore rocketship |
| Highlands | water wheel at the flume | Kenney water wheel (turns) |
| Ruins | giant cactus | Quaternius cactus |
| Cloudport | blimp | Poly by Google blimp (bobs) |
| Garden | giant tree and hanging roots | Quaternius common tree, dead tree flipped under the island |
| Beacon | lighthouse | Poly by Google lighthouse |
| Windbreak | giant flag | Arif flag, hazard orange |
| Sunset Isle | Ferris wheel | CreativeTrio Ferris wheel (turns, cabins hang) |
| Caverns | glowing crystals | Quaternius crystal, magenta, unlit |

Ground color zones came in with step 1. Cloudport's control tower and helipads are still rounded shapes, because no free model was good enough.

### Step 3, the caverns

The caverns kept their layout but are now **open and precarious**, as asked during the pass.

- **Bottomless caverns.** The Pumpworks, Switchyard, Machine Hall, Cistern, Vault and Grotto (`open: true` rooms) have no floor. Their ground is carved through the island's underside, so a fall drops out into the sky.
- **Crossings.** Tunnel decks jut in as ledges. Each flat walk across a cavern is a 5-wide bridge with no rails. Every item, ability and cache site that no bridge or deck carries gets its own pad, and nearby sites share one.
- **Pillars and machinery** that stood on the old floors now rise from below the underside.
- **Flying lanes.** Each cavern has one or two new skylights, so the roofs are full of holes to dive through. With the floors gone, a cavern is open from roof to sky: you can drop through the chasm and fly out under the island.
- **Crystals.** A glowing crystal stands on a rock pillar in each cavern, and the biggest is in the Grotto.
- **Look.** Cave floors are warm sand and cave stone is teal. The ground mesh stops at the underside, and the chasms' bottomless middles aren't drawn.
- **Kept.** The Deep Line, the Concourse and Cloudport Station keep their floors.
- **Unverified:** bot navigation in the open caverns (`deepNavigation` samples the bridges) and pilots' fall-outs through the chasms. The fall-death height is unchanged.

### Smoothing pass

After a playtest, the user asked for smoother ground and less rigid dressing:

- **Removed:** Sunset Arch, the hex pads stepping up the Spire, the Spire's deck, its turbine, and the islets on to the Garden. The mast now stands alone. The Garden is reached by the silo plume or the plaza cannon. The `garden-approach` site sits on the lawn's north edge, where the plume lands.
- **Tunnel roofs** are cut into four strips across and 4 units along. Each strip's top is lowered until no part of it pokes through the grass. Before this, the fills showed as thin tan slivers on the ground.
- **Ramp feet:** each ramp that lands on the ground is listed in `landings`. The ground rises to meet its foot and shoulders up its sides while the slab runs low, so pilots slide on and off with no lip.
- **Footings:** columns, piers, the water tower, the windmill, the colonnade, the cactus, the hoodoos, the spires and the buildings sink to the lowest ground under their footprint, so none of them hangs off a slope.
- **Cloudport:** the hangars are solid bodies under their barrel roofs, not two end walls. The piers start just inside the rim, so they no longer lie on the apron and z-fight it.
