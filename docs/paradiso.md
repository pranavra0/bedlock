# Paradiso: world plan

This is the first slice of [map.md](map.md) §15. It sets the art direction, region identities, skyline, transport network and curated asset library. The layout itself is data, in `packages/content/maps/paradiso/plan.ts`. `plan.test.ts` checks its connectivity rules. The diagram below is drawn from that data: `npx tsx scripts/maps/paradiso-plan.ts` regenerates it.

Nothing playable changes in this slice. The plan is the seed for the blockout (slice 3), and slice 2's movement laboratory will measure the distances in it.

![Paradiso plan and section](paradiso/plan.svg)

## Slices

1. **World plan** (this document): art direction, regions, skyline, transport network and asset library.
2. **Movement laboratory** (built, awaiting playtest): grind rails, boost rings, launch pads, updrafts and one cannon in a test map. Measure effective speeds with every rig, then fix the world's dimensions.
3. **Blockout**: the whole island in gray box, built from this plan, with every layer and connection.
4. **Free Run**: the mode, rig swapping and traversal evaluation with every rig and upgraded builds.
5. **Art slice**: one representative corner dressed, probably the Well plaza where city, park, canyon and valley meet.
6. **Loot and events**: patch trails, breakables, equipment sites, supply drops and the first three field events.
7. **Playtests and metrics**: player counts, traversal times, encounter frequency and rendering cost.

## Frame

- **Coordinates.** +x is east, +z is south and +y is up. The main surface sits near y = 0.
- **Footprint.** The island is about 640 × 640 units, inside a 660-unit square. Dunes is 225 across, so the island covers about eight Dunes. The rim is irregular, with headlands and bays rather than a square berm.
- **Speed budget.** Soft speeds run 22–34 u/s and top speeds 38–66. At about 40 u/s on an express rail, the Ring Line (about 1,700 units of straight chords, more once curved) takes over 40 s. A good chain crosses the island in 15–20 s. Slice 2 replaces these estimates with measurements.
- **Layers.**

| Layer | Height | What lives there |
| --- | --- | --- |
| Deep | below −12 | Subway, caverns, the Well's floor and the canyon floor (−45) |
| Surface | −12 to 25 | Streets, meadow, plaza, aprons and the canyon rim |
| Elevated | 25 to 100 | Rooftops, Ring Line (38), coaster, mesas and the Halo |
| Sky | 100 and up | The gardens (125–195) and the spire top (170) |

The underside is at −75. Underside windows open beneath the rim, and gusts along the cliffs carry pilots back onto the island. The global fall-death plane moves below −75, which the blockout must handle.

## Layout

Four surface regions sit around a central plaza. The Underworld lies beneath most of them, and the gardens float above the middle.

- **Sunburst City** is the north, and runs south down a boulevard to the plaza and the Well.
- **Velocity Park** is the east. The Coaster Runout carries its rails into the canyon.
- **Grand Canyon** is the southeast. Its floor is at underworld depth, so caves and mines meet the subway on the level.
- **Bloom Valley** is the southwest. It grows out of Dunes, and Mirror Lake drains east into the canyon.
- **Cloudport** is the northwest. Its piers overhang the rim and its hangars sink into maintenance levels.
- **The Underworld** runs under the city, plaza, valley and canyon. Its windows open on the island's underside.
- **Celestial Gardens** are five islands from y = 125 to 195, spread from Cloudport's skies to above the canyon.

The plaza around the Well is the crossroads where four regions meet. The Boulevard, Plaza Steps and Meadow Path all lead there, and the Well's updraft comes up through the middle of it. It is the natural first convergence point and the best candidate for the art slice.

## Skyline

Every region owns one silhouette that can be seen from most of the island. Read together, they give the island a shape a pilot can steer by without a minimap.

| Landmark | Region | Top | Silhouette | Role |
| --- | --- | --- | --- | --- |
| Meridian Spire | City | 175 | A slender needle with three halo rings | Tallest point and island center. Its core is the launch tower to the gardens. |
| The Cascade | Gardens | 200 | A white waterfall from the highest island into Mirror Lake | Joins sky to valley. Read from below, it says "the way up is here". |
| Cloudport Control | Cloudport | 115 | A mushroom tower between gantry cranes, with a moored airship | Marks the northwest. Dropships circle it. |
| The Halo | Velocity Park | 95 | A vertical rail loop 90 across, standing on edge | The east's ring shape. The Skyway leaves from its crown. |
| Sunset Arch | Canyon | 75 (120 above the floor) | A sandstone arch over the river | The southeast's arc. Stunt rails run over it and a thermal rises under it. |
| Windmill Hill | Valley | 75 | Three oversized windmills on a round hill | Moving sails read at distance. |
| The Well | Underworld | 6 | A lit round shaft in the plaza, with a dust column | Marks the underworld from above. |

Skyline rules:

- Keep one needle (the Spire), one ring (the Halo), one arch, one tower cluster and one waterfall. Each silhouette is a different shape class, so they never read as each other.
- Mid-height mass (city blocks, hangars and mesas) stays under 60. Only landmarks break that, so the skyline stays legible.
- From the gardens the whole island reads as a map: the regions' colors, the Ring Line's red loop and the river's turquoise line.

## Transport network

The network alone connects every site without jet fuel, and the tests hold it to that. They also check that there are no dead ends except secrets, that every region connects to at least two others, and that the underground opens from at least four surface regions. The gardens must be reachable by cannon, rail, updraft, boost rings and the launch tower.

| Line | Kind | Route | Character |
| --- | --- | --- | --- |
| Ring Line | Express rail, y 38 | Cloudport → City → Park → Canyon (trestle over the ravine) → Valley → Cloudport | The backbone. It is fast, always visible, and gives the island its red outline. |
| Crosstown | Urban rail | Catapult deck → City rooftops → Park halfpipes | Threads between towers, then drops into the bowls to feed momentum. |
| Deep Line | Subway rail, y −25 to −45 | Hangars → Spire station → Well → Junction → Canyon mine | The underground's spine. It carries interceptions and shortcuts under the plaza. |
| Skyway, Garden Line, Crown Stair, Spire Bridge | Sky rails | Halo crown → gardens, and between the islands | Altitude, and the high-dive start points. |
| The Halo and Coaster Runout | Stunt rails | Through the loop, then the coaster out over Sunset Arch to the mesa | The demanding route, with the biggest reward in momentum. |
| River run | Slide | Mirror Lake outlet → falls → canyon floor | A downhill water channel from the valley into the canyon. |

Free height comes from the Spire core (launch tower), the street pads, the rim pad and the halfpipe lip (launch pads), and the Freight Catapult (cannon). The updrafts are the Well, the canyon thermal, the Arch thermal and the rim gusts. The Cascade Ladder is a chain of boost rings climbing beside the waterfall.

Height is spent through the Cascade dive, the Skyline dive (the spire top between towers onto the street), the Harbor dive, the Park dive, rooftop chutes and the canyon drops.

The map.md §5 example route exists in this graph: garden terrace → rooftop drop → rooftop chutes → street → covered passage → Spire station → Deep Line → canyon mine → riverbed.

## Region identities

Each region has broad planes in a few mid-value colors, one accent color and its own shadow hue. Exact values are in `regions[].palette`.

### Sunburst City

- **Silhouette:** stepped towers with rounded tops, deep street canyons sloping south, oversized billboards and the Spire at the plaza's head.
- **Palette:** cream and coral facades, teal glass, warm off-white trim and a sunflower-yellow signage accent. Shadows turn periwinkle.
- **Traversal:** street pads launch onto rooftops, and chutes drop back down. Crosstown runs between towers and the Skyline dive comes down between them. Covered passages lead to the Spire station. Streets are wide enough to stay in flight without scraping walls.
- **Rig readings:** Tether swings from the Spire rings and billboard frames. Anchor stops dead in street canyons. Keel slides the south-sloping boulevard into the plaza.
- **Event hooks:** a treasure drone fleeing across rooftops, and billboards that flip to announce events.

### Velocity Park

- **Silhouette:** the Halo, coaster spaghetti, banked bowls and tall launch towers.
- **Palette:** white track, candy-red and cobalt structures, and pale steel. The accent is yellow.
- **Traversal:** halfpipes convert speed into height, and the lip launches to the Halo's crown. The Halo feeds the Skyway, and the Coaster Runout leaves for the canyon.
- **Rig readings:** Comet uses the long straights. Keel uses the bowls and banked curves. Kite dives off the Halo crown.
- **Event hooks:** rail rallies, and a runaway train on the Ring Line scattering patches.

### Bloom Valley

- **Silhouette:** soft round hills, windmills, Mirror Lake under the Cascade, and Dunes' rolling ground.
- **Palette:** Dunes' painted meadow greens, with lilac and pink flower accents. Shadows turn blue.
- **Traversal:** the Windmill slope slides to the meadow, and the Meadow run's rings fly low over the grass. The Sinkhole beside the lake drops into the Great Cavern. The Cascade Ladder climbs to the gardens.
- **Rig readings:** Keel and the starter rig slide the hills. Kite rides the low ring run. Comet uses the open stretches.
- **Event hooks:** giant dodgeballs rolling downhill, and petal storms.

### Cloudport

- **Silhouette:** curved hangar roofs, gantry cranes, the control tower, piers over the rim and a moored airship.
- **Palette:** slate blue and pale grey-white industrial planes, with a safety-orange accent. This is the closest region to the current concrete look.
- **Traversal:** the Freight Catapult fires to the west garden, and maintenance ramps lead into the hangar deep. The Hangar window opens on the underside, and the Rim gust lifts back up. Large open hangars give room for fast aerial and Titan fights.
- **Rig readings:** Tether uses the cranes. Anchor uses the hangar interiors. Comet uses the apron runways.
- **Event hooks:** supply dropships, a flying fortress and a convoy carrying rigs.

### The Underworld

- **Silhouette (from inside):** vaulted subway halls, the Great Cavern, the Well's shaft of daylight and machinery the size of buildings.
- **Palette:** indigo stone, slate violet and warm umber, lit by sodium-amber lamps. Mineral veins in coral and amber. No cyan or violet glow, because those hues belong to pickups.
- **Traversal:** the Deep Line can be flown or grinded, and chambers are big enough for air fights. The Well's updraft returns pilots to the plaza. The windows open onto the sky beneath the island.
- **Rig readings:** Comet uses the Deep Line tunnels. Anchor and Tether use the chamber ceilings and machinery.
- **Event hooks:** blackouts, an opening vault (the sealed vault site) and crystal growth.

### Celestial Gardens

- **Silhouette:** white terraced islands with hanging vegetation, waterfalls falling off their edges, and colonnades.
- **Palette:** white stone, mint and leaf green, and pale sky grey, with a gold accent.
- **Traversal:** sky rails between islands, and every edge is a dive start. The highest point is the Crown, the Cascade's source.
- **Rig readings:** Kite has the long dives. Anchor hops from island to island. Tether swings under the colonnades.
- **Event hooks:** low gravity, patch showers falling to the island below, and tower contests.

### Grand Canyon

- **Silhouette:** layered terracotta cliffs, mesas, Sunset Arch, the river and the trestle where the Ring Line crosses.
- **Palette:** terracotta, coral, ochre and sandstone, with turquoise water as the accent. Shadows turn violet.
- **Traversal:** the River run enters over the falls. Thermals lift from the floor to the rim and from the arch to the south garden. Stunt rails cross the ravine, and the cliffs are for wall-kicks. The mine joins the Deep Line on the level.
- **Rig readings:** Tether swings under the arch. Kite dives into the ravine. Keel rides the riverbed slide. Anchor holds in thermals.
- **Event hooks:** flash floods down the river channel.

## Traversal visual language

Players should read what a structure does from its look. Every region uses the same conventions, tinted by its palette only where noted.

| Structure | Look |
| --- | --- |
| Grind rail | A round tube on spaced brackets. Express rails are red with white sleepers, sky rails white with gold collars, subway rails steel with amber marker lamps, stunt rails yellow. |
| Boost pad | A flat plate with three stacked chevrons that pulse in the travel direction. |
| Launch pad | A round plate with a ring and an upward chevron. The ring's tilt shows the launch direction. |
| Launch cannon or tower | A big barrel or shaft with a lit muzzle ring and a dotted arc painted in the sky along its path. |
| Boost ring | A free-floating hoop with an inner chevron. Chains are evenly spaced so the line reads. |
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
| Modular Sci-Fi MegaKit | Quaternius, CC0, already in use | Underworld machinery, hangar interiors and supports |
| Cyberpunk Game Kit | Quaternius, CC0, already in use | Vending machines and crates (breakables) |
| Ultimate Spaceships | Quaternius, CC0 | Background aircraft and the flying fortress silhouette |
| City Builder Bits, Space Base Bits | KayKit, CC0 | Low-poly filler for skyline buildings and Cloudport structures |

Unification: every import goes through one pipeline. It rescales to Bedlock units, remaps materials onto the region palette (vertex colors, no textures), applies the shared cel shading and outline tiers, and instances repeated props. We don't collect packs beyond this list unless a region needs a role it doesn't fill.

## Movement laboratory

Slice 2 is built and awaiting its first playtest. Open it from the home menu's **Movement Lab** button (or `?map=lab`), then **Practice**. The map is in `packages/content/maps/lab.ts`, the infrastructure in `packages/content/traversal/network.ts` (data and tuning) and `packages/shared/movement/traversal.ts` (the motor's side). [Gameplay simulation](gameplay-simulation.md#traversal-infrastructure) describes the rules.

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

## Open questions

1. **Name.** Paradiso is still a working name.
2. **Dunes.** Bloom Valley grows out of Dunes, but Dunes' layout doesn't fit inside the valley as it stands. Either keep Dunes as a separate map, or rebuild its tower and ring as valley features.
3. **Fall death.** Today the island is ringed by cliffs. With underside windows and gusts, falling past −75 should still kill or respawn. Should pilots get a recovery rule, such as a rim gust that catches anyone falling near the cliff?
4. **Rails in the simulation.** Ruled in slice 2: a rail is a motor state. See [Movement laboratory](#movement-laboratory).
