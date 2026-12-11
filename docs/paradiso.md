# Paradiso: world plan

The diagram shows the playable [ravine blockout](paradiso-ravine.md). It uses the routes in `packages/content/maps/paradiso/plan.ts` and samples the terrain through the Exchange. Run `npx tsx scripts/maps/paradiso-plan.ts` to regenerate it. [The island as built](#the-island-as-built) describes how to open it in Practice.

![Paradiso plan and section](paradiso/plan.svg)

The following sections capture the original world plan and [Skyah-inspired blockout](paradiso-rework.md).

## Slices

1. **World plan** (this document): art direction, regions, skyline, movement network and asset library.
2. **Movement laboratory** (built and playtested): grind rails, boost rings, launch pads, updrafts and one cannon in a test map. Measure effective speeds with every rig, then fix the world's dimensions.
3. **Blockout** (Skyah-inspired build): the whole island in gray box, with every layer and connection. See [The island as built](#the-island-as-built) and the [plan for the next blockout](paradiso-ravine.md).
4. **Free Run**: the mode, rig swapping and traversal evaluation with every rig and upgraded builds.
5. **Art slice**: one representative corner dressed, probably the plaza where the Avenue, the Concourse and the Spire meet.
6. **Loot and events**: patch trails, breakables, prize turbines, equipment sites, supply drops, event islands and the first three field events.
7. **Playtests and metrics**: player counts, traversal times, encounter frequency and rendering cost.

## Frame

- **Coordinates.** +x is east, +z is south and +y is up.
- **Footprint.** The island is about 317 × 328 units, inside a 352-unit square. Cloudport's piers reach about 50 past the east rim. That is 0.6× the first blockout and 1.4× Dunes, and Skyah's size scaled by Bedlock's speed. Height takes the space back.
- **Ground.** It falls from Launch Peak (summit 70) across the city's terraces (15–22) to the south rim (about 0). Everything outside the terraces carries Dunes' ripple at wavelength 20 and amplitude 4, damped in the city's streets.
- **Layers.**

| Layer | Height | What lives there |
| --- | --- | --- |
| Deep | below −2.5 | The Concourse (−3), the Deep Line, the Grotto (−18), Cloudport station (−10), the Colosseum floor (−8) and the gorge (−20) |
| Surface | −2.5 to 25 | Streets, terraces, the Ring Road, meadows, the apron and the Silo floor |
| Elevated | 25 to 85 | Rooftops, the Highlands (36), the Peak (70), the Ring Line (55–75) and the Helix (74) |
| Sky | 85 and up | The Garden (95) and the Spire deck (100) |

The underside is at −60, and the fall-death plane at −72. Gusts at the rim's edges catch fallers: under Cloudport's piers, at the gorge's mouth, off Bloom's west edge and north of the Peak.

## Layout

```
                                 north (-z)
   HIGHLANDS (36)             LAUNCH PEAK (70)
   cliffs, waterfall,         silo inside, road cut into the face,
   the Flume's head           coaster down the southwest shoulder
          \                         |
           \               SUNBURST CITY (terraces 15-22)  ---------  CLOUDPORT (6)
            \              Spire, Exchange, Helix, Gate,             apron, hangars, cranes,
             \             plaza over the Concourse                  runway and crane piers
              \            THE GARDEN floats at 95                   over the void
               \                   | Sunset Avenue
   BLOOM VALLEY                     |
   Dunes ground, windmills,     SUNSET RUINS
   Mirror Lake, Grotto below    Colosseum, gorge under the arch, airship wreck
                                 south (+z)
```

| Region | Center (x, z) | Character |
| --- | --- | --- |
| Sunburst City | (0, 4), Ring Road radius 66 | Four terraces on a rise: the crown (22) under the Spire, the north terrace (22) under the Helix, the west terrace (17) under the Exchange and the plaza (15) over the Concourse. Streets ramp between them. |
| Launch Peak | (10, −115) | A steep cone, wider to the south, with a flat summit ring at 70 round the silo's shaft. The hangar mouth is a slot in the south face. |
| The Highlands | (−100, −88) | A plateau at 36 with sheer cliffs. The waterfall and the Flume's head are on its south edge. |
| Bloom Valley | (−105, 75) | The full Dunes ripple, windmill hill, Mirror Lake and low ruins for cover. The Grotto is under a meadow shelf at 4. |
| Sunset Ruins | (60, 105) | The Colosseum (floor −8, banked walls to a rim at 8, 76 across with its outer bank), the gorge under Sunset Arch, the wreck and broken columns. |
| Cloudport | (125, −15) | A flat apron at 6, two hangars, the control tower, two gantry cranes, the runway pier and the crane pier. Cloudport station is under the apron. |
| The Garden | (−30, 30) at 95 | One deck 44 × 38 with a keel, a fountain hub and two colonnades. |

## Skyline

Each shape class appears once, and everything else stays under about 45, so a pilot can steer by silhouette.

| Shape | Landmark | Top |
| --- | --- | --- |
| Needle | Meridian Spire | 132 |
| Mountain with a plume | Launch Peak | 70, the plume to about 106 |
| Helix | The Helix | 74 |
| Mushroom | Cloudport Control | 67 |
| Arch | Sunset Arch | 46 |
| Waterfall | Highland Falls | 36 |
| Bowl | The Colosseum | 8, pillars to 18 |

## Movement network

The network alone connects every site without jet fuel, and the tests hold it to that. They also check that there are no dead ends, that every region connects to at least two others, that the underground opens from at least four surface regions, that every site can get back to the plaza, that the Garden is reached by cannon, updraft and turbine but never by rail, and that each outer region's station fires into the city to its own landing.

### Rails

Four above ground, each with one job, plus the subway.

| Rail | Where | Job |
| --- | --- | --- |
| **Ring Line** (express) | A broken halo round the Spire, radius 64, falling from 75 to 55 clockwise | Aerial mastery. Five segments with four gaps of 12–20 units. Each segment ends on a kicker angled at the next, and a turbine sits in every gap. Two stations, decks on steel columns with pads from the street, put you on it. |
| **Peak coaster** (stunt) | From the summit down the southwest shoulder to the west terrace | The fast, committed way down. |
| **Gorge Line** (stunt) | Down into the gorge and under Sunset Arch's crown | A short skill line. |
| **Gantry Line** (urban) | Along the first crane's beam and out over the crane pier | Edge risk over the void. |
| Deep Line and Silo spur (subway) | Cloudport station → Concourse → Grotto, and Concourse → Silo floor | The underground spine. |

### Roads

Roads are graded into the ground: level across their width, smoothed and grade-limited along their length, banked on bends, with soft shoulders back to the terrain. They follow the hills, so they roll.

- **Ring Road** circles the city's rise at radius 66.
- **Sunset Avenue** runs straight downhill from the plaza (15) to the Colosseum's rim (8), with boost pads on it. At the **interchange** it crosses over the Ring Road on a bridge, the Ring Road dips beneath it, and the Avenue tunnel runs under both: three levels.
- **Peak Switchbacks** is one turn round the mountain, cut into its face, from the summit to the Ring Road's northeast. It follows a falling contour, so it hugs the slope.
- **Valley Lane** meanders from the Highlands down the plateau's east face, past the Grotto shelf and the windmills to the Colosseum's west side.
- **Port Road and the Runway** run from the Ring Road across the apron and out along the runway pier.
- City streets ramp between the terraces and out to the Ring Road.

### Cannons

Station cannons stand at each region's far end and all fire into the city, each to its own landing: the Highlands to the Exchange's roof, Bloom to the crown's west side, the Ruins to the plaza, the pier's end to the Helix's roof and the Peak's northeast foot to the Spire's foot. Climb cannons fire to the Garden (from the plaza and Cloudport's catapult), to the Peak's summit (from the Colosseum's rim) and to the Spire's deck (from a rooftop north of the Exchange).

### Pads, turbines and air

- **Boost pads** (about 20): down the Avenue, along the Ring Road, the Switchbacks and Valley Lane, on the runway, down the Flume, at the Helix's foot, in the Colosseum's floor (into the banks) and at the foot of the Concourse's plaza ramp.
- **Launch pads**: across the Exchange's atrium on every floor and up the atrium to the roof, onto the Ring Line's stations, onto the Gate's roof and the crane, up the Highlands' cliffs, and up out of the Grotto.
- **Turbines**: on the Spire's flank aimed at the Garden, under Sunset Arch, on the Colosseum's west rim, at the runway's end, and in the Ring Line's four gaps. Prize payouts wait for slice 6.
- **Updrafts**: the Silo's exhaust and the plume that bends from the summit toward the Garden, the Spire's core, the Concourse well up into the plaza, the gorge thermal and the four rim gusts.

## The city

| Building | Where | Play |
| --- | --- | --- |
| Meridian Spire | Crown terrace | Four legs round an updraft core to the deck at 100, open frames at 50, 75 and 92 for Tether, a turbine on the flank to the Garden. |
| The Exchange | West terrace | 26 across, four floors of 11 round a 12-wide atrium open to the sky. Wall openings turn a quarter each floor. A pad on every floor throws across the atrium to the floor above; the atrium pad throws to the roof (61). A bridge joins the roof to the next block north, whose roof cannon fires to the Spire's deck. |
| The Helix | North terrace | An 18-wide tower to 74 wrapped three times by a 7-wide spiral road. A boost pad at its foot. |
| The Gate | Over the Ring Road, southwest | Two legs either side of the road and a block on top, with a pad up to the roof. |
| Twin towers | East | Two 52-tall slabs 6 apart: a wall-kick chimney. |
| Terrace blocks | Around the rise | Seven blocks 18–36 tall, perches every 40–60 units. One has a chute down to the Ring Road. |

## Underground

Rooms sit under flat terraces and are roofed with slabs at the terrace's height. Tunnels are roofed by convex fills from their ceiling up to the ground above, wherever they run deep enough, so the surface keeps rolling over them. Shallow stretches stay open: those are the cuts where tunnels come out.

- **The Concourse** (32 × 30, floor −3, ceiling 10) under the plaza: two pillars, and six ways in: the plaza ramp (a boost pad at its foot launches you out, like Skyah's mall ramp), two street stairs, the well's updraft, the Ring Road tunnel and the Avenue tunnel (which comes out on the Colosseum's floor). The Deep Line and the Silo spur leave from it too.
- **The Grotto** (44 × 40, floor −18, ceiling −1) under Bloom: crystal pillars round an event dais, the sinkhole in and two pads up through the roof.
- **Cloudport station** (floor −10) under the apron: platforms, a stair up, and a window east onto the island's underside, with a rim gust outside.
- **The Silo** inside Launch Peak: a shaft 24 across from its floor at 4 to the summit at 70. The hangar mouth's floor (16) runs in as a ledge, and the Silo spur arrives at the floor.
- **The Flume**: a half-pipe slide from the Highlands' edge (35) down past the Grotto and through windmill hill into Mirror Lake, on trestles where it leaves the ground. Boost pads keep it one way.

## Region identities

Each region has broad planes in a few mid-value colors, one accent color and its own shadow hue. Exact values are in `regions[].palette`.

| Region | Palette | Rigs and abilities |
| --- | --- | --- |
| Sunburst City | Cream and coral facades, teal glass, warm off-white trim, a sunflower-yellow accent. Shadows turn periwinkle. | Tether on the Spire's frames and the towers; Anchor in the Exchange's atrium; Comet down the Avenue; Meteor from the Ring Line onto the plaza; Wild Goose down the streets. |
| Launch Peak | Grey-brown rock, launch-pad white and rocket red, a warm amber accent. | Kite on the plume and the dives; Keel and Big Wheel down the Switchbacks and the coaster; Anchor in the Silo. |
| The Highlands | Meadow greens and pale stone, a coral accent. | Wall-kicks on the cliffs; Keel down the Flume. |
| Bloom Valley | Dunes' painted meadow greens, lilac and pink flower accents. Shadows turn blue. | Big Wheel and Keel over the hills; Kite and snipers in the open; Twister among loose patches. |
| Sunset Ruins | Terracotta, coral, ochre and sandstone, turquoise accent. Shadows turn violet. | Dodgeball and brawls in the Colosseum; Meteor from the Garden onto its floor; Tether under the arch. |
| Cloudport | Slate blue and pale grey-white, safety-orange accent. | Boombox on the piers; Tether on the cranes; Comet down the runway. |
| The Underground | Indigo stone, slate violet and warm umber, sodium-amber lamps. No cyan or violet glow, because those hues belong to pickups. | Shotgun, blade and parry in the Concourse; Dodgeball bounces; Wild Goose down the tunnels. |
| The Garden | White stone, mint and leaf green, a gold accent. | The high-value, high-exposure perch: Meteor, Kite, snipers, and everyone below shooting up. |

## Traversal visual language

Players should read what a structure does from its look. Every region uses the same conventions, tinted by its palette only where noted.

| Structure | Look |
| --- | --- |
| Grind rail | A round tube on spaced brackets. Express rails are red with white sleepers, sky rails white with gold collars, subway rails steel with amber marker lamps, stunt rails yellow. |
| Boost pad | A flat plate with three stacked chevrons that pulse in the travel direction. |
| Launch pad | A round plate with a ring and an upward chevron. The ring's tilt shows the launch direction. |
| Launch cannon | A red barrel with a gold muzzle ring and its arc dotted across the sky: bold near the barrel, fading toward the landing, so everyone can read where a shot will come down. |
| Turbine | A boost ring dressed as a jet nacelle: a gold intake lip in front, a white cowl, a red exhaust narrowing behind and a fan spinning round the rim. It is always mounted on something (a pylon, a frame, a rim), never floated in rows. |
| Updraft | A column of drifting leaves, paper or dust with streaks moving up. No solid surface. |
| Slide channel or river | A smooth trough with flow lines on the water. |

Traversal infrastructure uses white, red and gold as its shared colors, so it never takes the hues of pickups or abilities.

## Asset library

Free assets add detail. Gameplay geometry stays authored. Large signature structures are procedural: rails, the Halo, the arch, mesas, island hulls and the Spire's halos. The shortlist below lists each pack's intended role. Each license is re-checked on download and recorded in [ASSETS.md](../ASSETS.md) when a file first ships.

| Pack | Source and license | Role |
| --- | --- | --- |
| City Kit (Commercial), City Kit (Suburban) | Kenney, CC0 | City facades, shopfronts, awnings and rooftop units |
| City Kit (Roads) | Kenney, CC0 | Street furniture, lamps, crossings and signs |
| City Kit (Industrial) | Kenney, CC0, already in use | Cloudport sheds, chimneys and tanks |
| Train Kit | Kenney, CC0 | Subway cars, station platforms and the runaway train |
| Coaster Kit | Kenney, CC0 | Coaster cars and station dressing. The track itself is procedural. |
| Nature Kit | Kenney, CC0 | Valley and garden props: fences, logs and small rocks |
| Stylized Nature MegaKit | Quaternius, CC0 | Trees, bushes, flowers and garden vegetation |
| Modular Sci-Fi MegaKit | Quaternius, CC0, already in use | Underground machinery, hangar interiors and supports |
| Cyberpunk Game Kit | Quaternius, CC0, already in use | Vending machines and crates (breakables) |
| Ultimate Spaceships | Quaternius, CC0 | Background aircraft and the flying fortress silhouette |
| City Builder Bits, Space Base Bits | KayKit, CC0 | Low-poly filler for skyline buildings and Cloudport structures |

Unification: every import goes through one pipeline. It rescales to Bedlock units, remaps materials onto the region palette (vertex colors, no textures), applies the shared cel shading and outline tiers, and instances repeated props. We don't collect packs beyond this list unless a region needs a role it doesn't fill.

## Movement laboratory

Slice 2 is built, and its first playtest found the movement infrastructure working well. Open it from the home menu's **Movement Lab** button (or `?map=lab`), then **Practice**. The map is in `packages/content/maps/lab.ts`, the infrastructure in `packages/content/traversal/network.ts` (data and tuning) and `packages/shared/movement/traversal.ts` (the motor's side). [Gameplay simulation](gameplay-simulation.md#traversal-infrastructure) describes the rules.

| Station | Where | What it tests |
| --- | --- | --- |
| Express loop | A 230-radius ring at y 38 around the middle | Ring Line speed (cruise 40). An on-ramp leaves from beside the spawn, and two pads under the loop throw a pilot up onto it. One lap is timed. |
| Speed strip | East edge, 600 units, posts every 50 | Three boosters, then flat-out speed. Strip 500 is timed. |
| Coaster | Northeast, off the top of a 60-unit tower (launch pad at its foot) | Stunt-rail slopes from 6 to 61, a ring in the dip, and a kicker over open ground. |
| Garden and the routes up | A deck at y 140, north of the center | The cannon from south of the spawn, the updraft, and the ring ladder (a pad and six rings). A sky rail runs down from the garden onto the coaster. |
| Urban grid | Northwest | Pillars of mixed height for wall kicks and Tether, a weaving low rail, a wind-tunnel canyon between two 50-unit walls, and an arch. |
| Launch field | Southeast | Pads onto pillars of 15, 35 and 80, a 110-unit long jump, and a low run of eight rings behind a booster. |
| Momentum ground | Southwest | A halfpipe, a 26-unit slide hill with a booster at its foot, and a banked turn. |

The readout at the top of the screen shows speed, peak speed and the running course clock. Courses are timed in simulation ticks, and a finish posts the time and average speed. Crossing 580 times a full south-to-north crossing of the lab by any route, which is the island-scale measurement slice 2 is for. Rig stands sit in a row just north of the spawn.

## The island as built

Open **Paradiso** from the home menu, then **Practice**. Start on the plaza with rig stands or choose **Underground Switchyard**, **Sunset Gorge**, or **Beacon Island** under **Developer → Practice drill**. The dressed blockout is the default view. Add `graybox` to the URL to inspect collision, or use `?map=paradiso&traversal=off` to try a route without powered infrastructure.

The ravine runs from the Peak shoulder through Sunburst City into the Colosseum. In the north, a bridge on piers crosses it, with a building on each bank and a water tower in the ravine standing between their roofs. A banked ramp winds from the bridge onto the east roof. Bloom has lines onto the Exchange and down to the Concourse. The Exchange has a bridge at its upper floor and a lower opening above the ravine floor. Sunset Avenue crosses the open southern channel on piers and runs down onto the ground east of it. The east bank leads onto the barrel roofs of Cloudport's hangars and the runway, with a ramp down to the station. Round pads step up the Spire's striped mast to its deck, and two islets lead on to the Garden, whose east and west edges open onto different dives.

The mainland rim spans about **357 × 382 units**, with graded routes around the west and south. Sunset Gorge bends through six sandstone spires and opens beneath the arch into the Colosseum. The floor runs below the rock benches, and the spire tops offer short landing perches. Two hoodoos flank the bowl's mouth, and the east one catches the arch turbine's throw. A broken colonnade stands on the south rim. Bloom has one windmill on its hill.

The Garden remains over Sunburst. It and the sky islands are rounded lawns on clods of earth. **Windbreak**, **Beacon Island**, and **Sunset Isle** sit over open air beyond the west, east, and south rims. Each has an outbound cannon and a return to a different mainland landing. Together with the mainland, they span roughly **480 × 430 units**.

The Deep Line still runs from the Grotto through the Concourse to Cloudport. The blue northern loop adds the Pumpworks, Switchyard, and Machine Hall, with a ramp into the north ravine. The amber southern loop connects the Grotto to the Cistern, Sunset Vault, and Concourse, with a side exit into the gorge. Both loops have walkable routes. Some of the big rooms also have overhead platforms and machinery for air fights and shortcuts.

Matches start with patch trails and sheltered ability pickups. An announced Dodgeball Run draws players to the Colosseum early. Later, the round seed picks a cache at the Cistern or Beacon Island. Either cache has time to be contested before Titan selection.

[Surface plan, Exchange section, and underground plan](paradiso/plan.svg) · [Ravine proposal and playtest checks](paradiso-ravine.md)

## Open questions

1. **Name.** Paradiso is still a working name.
2. **Dunes.** Dunes stays a separate map. Bloom Valley carries its ripple.
3. **Fall death.** −72 on Paradiso, set per map. Gusts stand at four points on the rim. Should more of the rim catch a falling pilot?
4. **Rails in the simulation.** Ruled in slice 2: a rail is a motor state. See [Movement laboratory](#movement-laboratory).
5. **Bots** can route along the underground walkways. Their use of rails, pads, and cannons still needs traversal-aware planning.
