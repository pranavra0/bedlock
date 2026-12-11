# Paradiso rework: Skyah, made for Bedlock

This proposal records the design of the current blockout. The [as-built notes](paradiso.md#the-island-as-built) record the results of building R1 through R4 in a single pass. See the [ravine rework](paradiso-ravine.md) for the next playable pass.

The brief was to take Skyah, the City Trial island in Kirby Air Riders, and fit it to Bedlock's verbs. Then ask how Masahiro Sakurai would build a map whose job is to make action happen.

## Decided

- **Footprint:** about 320 across. That is 0.6× the blockout, 1.4× Dunes, and Skyah's ~165 × 187 m scaled by our speed. Height takes the space back.
- **Ring Line:** kept, but much shorter. It becomes an aerial mastery route instead of a lazy express.
- **Rails:** a few stay above ground. The tangle goes.
- **From the slice 3 playtest:**
  - Dunes-style hills everywhere.
  - A road system.
  - More cannons and boost pads.
  - Bigger buildings.
  - Ring direction you can read, and nothing that looks like Sonic.
  - The Underworld kept, and improved a little.

## What Sakurai has said about Skyah

From Nintendo's *Development Insights* series ([Part 2](https://www.nintendo.com/au/news-and-articles/kirby-air-riders-development-insights-with-masahiro-sakurai-part-2/), [Part 3](https://www.nintendo.com/au/news-and-articles/kirby-air-riders-development-insights-with-masahiro-sakurai-part-3/)):

1. **The field is tuned as one system.** Field size, attack frequency, the ratio of surface, underground and building areas, how high jumps go, machine speed and item rate are all coupled. A small speed change changes the width and height the field needs.
2. **Zones trade off differently.** "Some areas are extremely wide and flat, while others are more complicated." Open ground has more items and good visibility, but leaves you exposed from behind and the side. The underground's straighter paths make you harder to target, but it holds fewer items.
3. **No dominant route.** The floating island is valuable, but it "almost never becomes the single best course of action": someone else may have got there first, a rival may have built a better land machine, or you may get knocked out of the sky.
4. **Neither flying nor driving dominates.** Flyers were made weaker on paper but get the event and item-reach advantages.
5. **Improvised play is the point.** Players should "try out whatever they like in the moment, and actually see the results."
6. **Variety comes from events and progression, not random terrain.** Skyah is one fixed field. Some events are bound to an area and resolve there: Dustup Derby in the colosseum and the caves, Button Rush on the plaza.

## Skyah's structure, translated

Skyah has five biomes around a central city, with:

- an underground mall under the city with six entrances
- caves under the grassland
- a volcano at the north edge whose mouth leads to a chamber, where a geyser blasts riders out toward the garden
- a dash panel on the peak aimed at the floating garden
- a four-floor building with super jump ramps on each floor, whose roof is the second-highest land point
- a one-way river tunnel from the highlands to the flower field
- a colosseum where area events run
- a subway in the pier biome linking the underground

Bedlock keeps that skeleton and swaps the content:

| Skyah | Paradiso | Why it changes |
| --- | --- | --- |
| City in the center | **Sunburst City**, on a rise in the center | Hero buildings with interiors, roads and the Spire. Every route passes through it. |
| Underground mall, six entrances | **The Concourse** under the plaza, six entrances | Close quarters for shotgun and melee, and the Deep Line's hub. |
| Four-floor building with jump ramps | **The Exchange**, a hollow tower with an atrium and launch pads on each floor | Indoor air duels. The roof is the second-highest land point. |
| Volcano, mouth, geyser and peak dash panel aimed at the garden | **Launch Peak**: a mountain hollowed into a rocket silo. Fly in through the hangar mouth, and the exhaust updraft blasts you out of the summit. A boost pad on the summit aims at the garden. | An exhibition island for flight gets a launch mountain instead of a volcano. |
| Highlands, waterfall, one-way river tunnel | **The Highlands** and **the Flume**, a one-way water slide tunnel from the waterfall down to Bloom Valley | A slide tunnel is Keel's dream and a fast, committed route. |
| Grassland, windmill, caves with breakable crystals | **Bloom Valley** with Dunes ground, windmills and flower fields, over **the Grotto** with crystals that break into patches | Dunes' hills, plus the loot under them. |
| Remains: colosseum, breakable ruins, marooned ship | **Sunset Ruins**: sandstone, a gorge under Sunset Arch, the **Colosseum**, and a crashed airship hull | Merges the Grand Canyon's look into Skyah's Remains. The Colosseum hosts area events. |
| Pier: subway station, forest, sea | **Cloudport** on the east edge: piers over the void, hangars, cranes, the control tower and the Deep Line's terminus | The void plays Skyah's sea. Cranes and pylons play its forest for Tether. |
| Floating garden over the city, plus Field Change islands | **The Garden** over the city at about 95, and **event islands** that appear at fixed spots | The high-value, high-exposure spot. |
| Rail stations at each biome's far end | **A cannon station** at each region's far end, firing into the city | Cannons are what playtesters asked for, and pointing them inward creates encounters. |
| Five dash rings that cycle through patches | **Prize turbines**: five turbines that show the patch they'll pay out, changing every few seconds | The same action-on-the-move idea, in a directional shape. |

**Velocity Park dissolves into the rest.** Its coaster becomes Launch Peak's descent, its halfpipe goes on the Colosseum's outer wall, and the Velodrome idea becomes the Colosseum's banked bowl. The Grand Canyon shrinks to the Sunset Ruins gorge. Sakurai condensed City Trial into one setting, and seven regions on 320 units would leave each one too thin.

## Action rules

Bedlock's own verbs are:

- jets on a fuel tank that refills on the ground
- dash, hover, slide and wall-kick
- the blade, whose parry steals speed and bats back bullets, patches and balls
- guns from SMG to sniper (a 155 range)
- a gunbot drone that fires or carries an ability
- rigs that change how you fly
- patches that spill on hits and can be caught mid-air
- loud, temporary abilities

Each rule below is a check the blockout must pass.

1. **Everything converges on the city.** Every cannon station, road and descent ends at or near the center. A pilot anywhere should be able to get back to the plaza in about 6 s. That is the gravity well the island's shape creates.
2. **Exposure buys loot** (Sakurai's zone rule). There are three loot tiers:
   - **Open:** Bloom's fields, the Colosseum floor, the Garden and the Ring Line's gaps. Rich in loot, sniper-visible and nowhere to hide.
   - **Complicated:** the city's streets and interiors, the Ruins and Cloudport. Medium loot, short sightlines, the shotgun, blade and parry fights.
   - **Underground:** the Concourse, the Grotto, the Silo and the Deep Line. Thin loot but safe and fast, a place to rebuild and flank.
3. **Height is power, with a counter.** The Garden, the Spire deck and the Ring Line hold the best loot and are the Meteor perches. Nothing up there has cover, everyone below can see you, and getting there means a predictable cannon arc or updraft. Being up high should "almost never be the single best course".
4. **Duels happen near geometry.** Air duels, hangs, wall-kicks and Tether all want a surface within about 15 units. Every place meant for fighting has pillars, walls, arches or frames nearby. The only big open air is deliberate: Bloom's fields and the sky around the Garden, which are the sniper and Kite zones.
5. **Hills are moving cover.** The Dunes-style crests break sniper lines every 20 units or so. A fight over hills becomes peek-a-boo at speed, and Big Wheel and Keel own the hills.
6. **Fuel sets a rhythm.** The jets last about 2.8 s per tank. The air layer has a landing perch (a roof, ledge, crest or deck) about every 40–60 units, so a flyer's path is jet, perch, refuel, jet. Updrafts give free height. The only long crossings with no perch are the deliberate ones: the Garden and the event islands.
7. **Movement tools end at a fight.** A cannon's arc is drawn in the sky, so everyone can see where you'll land. Landing zones are loot spots with cover nearby, so an ambusher can wait there and a lander can parry out of it. A hit knocks a rail rider off. Travel isn't time off from fighting; it is how fights begin.
8. **Every ability has a stage on the map:**

   | Ability | Where it shines |
   | --- | --- |
   | Big Wheel | The hills, the roads and Launch Peak's descent |
   | Meteor | Drops from the Garden and Ring Line onto the plaza and Colosseum |
   | Dodgeball | Enclosed bounces in the Colosseum and Concourse |
   | Twister | Open fields with loose patches, and the updrafts |
   | Boombox | Ledges, rails and piers, to blow people off |
   | Wild Goose | Long flights down streets, avenues and tunnels |

9. **Every rig has turf, and none owns the map:**

   | Rig | Turf |
   | --- | --- |
   | Kite | The Garden, the thermals and the Peak's dives |
   | Keel | The roads, the hills, the Flume and the coaster |
   | Comet | The avenues and cannon lines |
   | Anchor | The Concourse, the Exchange's atrium and the Silo |
   | Tether | City towers, cranes, the arch and the Spire's frames |

   This is Sakurai's rule that neither flying nor driving should dominate: ground routes are faster on the straights, and air routes reach more loot.
10. **Breakables are everywhere.** Crates in the city, crystals in the Grotto, cargo at Cloudport and pots in the Ruins all break into patches the blade can bat. You are always swinging or shooting at something, even with no one else around.
11. **Events are area-bound and visible from anywhere.** The Colosseum, the Grotto chamber, the plaza and the Garden are the event stages. Each event starts in a zone, can be seen from the whole island, and resolves there. The island itself never changes shape at random.

## Layout

```
                                 north (-z)
   HIGHLANDS                  LAUNCH PEAK (~70)
   plateau ~35, waterfall     silo inside, coaster down the face,
   → the Flume (one-way)      summit boost aimed at the Garden
          ╲                         │ switchbacks
           ╲                        │
            ╲               SUNBURST CITY (rise ~15)  ─────────  CLOUDPORT
             ╲              Spire · Exchange · Helix ·            piers over the void,
              ╲             plaza · Concourse below               hangars, cranes,
               ╲            GARDEN floats above at ~95            Deep Line terminus
                ╲                   │ Sunset Avenue
   BLOOM VALLEY                     │
   Dunes ground, windmills,     SUNSET RUINS
   flowers, lake, Grotto below  Colosseum, gorge under the arch, ruins, airship wreck
                                 south (+z)
```

**Terrain.** The ground falls from Launch Peak (north, about 70) across the city's rise (about 15) to the south rim (about 0). Everything outside the city's terraces carries Dunes' ripple at wavelength 18–22 and amplitude about 4.

- **North to south is the long downhill.** Slide or roll from the Peak through the city to the Colosseum.
- **Coming back up** takes cannons, the silo or switchbacks.
- **The ground rolls in every region,** not only the valley.

| Region | Center (x, z) | Character |
| --- | --- | --- |
| Sunburst City | (0, 0), r ≈ 70 | Terraces on a rise, streets as rolling roads, a dozen big buildings. The Spire at the center, the plaza southeast of it, the Concourse below. |
| Launch Peak | (10, −115) | A steep mountain with the silo inside. The hangar mouth faces the city. Its coaster and switchbacks come down the south face. |
| The Highlands | (−90, −85) | A plateau at about 35 with the waterfall. The Flume starts here. Cliffs for wall-kicks. |
| Bloom Valley | (−95, 80) | The full Dunes feel: windmill hill, flower fields, the lake, the Flume's outlet. The Grotto is underneath. |
| Sunset Ruins | (55, 100) | A sandstone basin with the Colosseum, about 60 across with banked walls and a halfpipe on its outer face. A gorge 25 deep under Sunset Arch. Breakable ruins, and the crashed airship hull. |
| Cloudport | (125, −15) | Piers and the runway reaching out over the void, hangars, two gantry cranes, the control tower. The Deep Line station is below. |
| The Garden | Over the city at about 95 | One big floating garden with a fountain hub, and event islands at about 10 fixed spots up to 130. |

## The movement network

### Rails

There are four rails above ground, each with one job, plus the subway.

| Rail | Where | Job |
| --- | --- | --- |
| **Ring Line** | A broken halo around the Spire, between the roofs and the Garden (y 55–75, radius about 65, about 400 long) | **Aerial mastery.** Five segments with four gaps of 12–20 units. Each segment ends angled at the next, so staying on means hop, jet and catch. One gap hides a prize turbine. Riding a full lap is the fastest way around the city's airspace, a Meteor perch over the plaza, and a target for everyone below, since a hit knocks you off. |
| **Peak coaster** | From the silo summit down Launch Peak's face to the city's north edge | The fast, committed way down. Keel and Big Wheel heaven. |
| **Gorge line** | Across the Ruins gorge, under Sunset Arch | A short skill line through the arch's legs. |
| **Gantry line** | Along Cloudport's cranes and out over the piers | Edge risk: a Boombox, launch or hit sends you over the void. |
| Deep Line (subway) | Cloudport station → Concourse → Grotto, with a spur to the silo | The underground spine, following Skyah's subway, mall and caves. |

**Cut:** the express loop around the island, Crosstown, every sky rail between gardens, the Halo, and the Coaster Runout.

### Cannons (about 10)

Cannons are the express network, and almost all of them fire toward the center:

- **Station cannons** stand at each region's far end, as Skyah has rail stations: the Highlands, Bloom's west edge, the Ruins' south rim, the end of Cloudport's pier, and the Peak's north face. Each fires to a different landing spot in the city: the plaza, a terrace, the Exchange's roof, the Helix and the Spire's foot.
- **Climb cannons** go to the Garden (from the plaza and from Cloudport's catapult), to the Peak summit (from the Colosseum rim), and to the Spire deck (from a rooftop).
- **Arc display:** arcs are drawn faint in the distance and bright near the barrel. The full arc lights up while a pilot is in flight, which announces the landing.

### Roads, boost pads and turbines

- **Roads:**
  - **Ring Road** circles the city's rise, rolling over the hills with banked bends.
  - **Peak Switchbacks** come down from the Peak.
  - **Sunset Avenue** is a long straight downhill from the plaza to the Colosseum, built for the slide.
  - **Valley Lane** meanders through Bloom.
  - **The Runway** runs out along Cloudport's pier.

  The roads are graded into the heightfield, so a road lies level across its width but follows the hills along its length. Elevated sections are sweeps on trestles. One interchange stacks the Ring Road, the Switchbacks and the Avenue on three levels. The **Gate** building straddles the Ring Road.
- **Boost pads (about 20):** at the foot of crests, before banked bends, on the Runway, and down the Avenue, where speed turns into air.
- **Turbines (about 6):** the ring gadget with a jet-nacelle look (intake in front, exhaust behind, spinning blades), so its direction reads from any angle. Turbines are mounted on things, never floated in rows. They stand:
  - under the arch
  - on the Spire's flank, aimed at the Garden
  - at the Colosseum's exit
  - at the Runway's end
  - in the Ring Line's gaps, where the five prize turbines show the patch they'll pay
- **Updrafts:**
  - the silo, the volcano-geyser route, out of the summit and toward the Garden
  - the Spire core
  - the Concourse well up into the plaza
  - the gorge thermal
  - the rim gusts that catch fallers

## The city

The city should be a fight, not a grid of boxes. About a dozen big buildings stand on two or three terraces, each with a way up and a way down:

| Building | Silhouette | Play |
| --- | --- | --- |
| **Meridian Spire** | A 110 needle with three open frames | The landmark and the Ring Line's center. The core updraft goes to the deck, and the frames are Tether anchors. A Star Pole–style prize appears on top as an event. |
| **The Exchange** | A hollow tower with a four-floor atrium | Launch pads on each floor, balconies, and a bridge from its roof to a neighbor. This is the indoor duel. |
| **The Helix** | A 70 tower wrapped in a spiral road | Climb it with momentum, or slide or wheel the whole spiral down. |
| **The Gate** | A building over the Ring Road | Tunnel underneath, landing deck on top. Its legs make a wall-kick slot. |
| **Twin towers** | Two 55 slabs about 6 apart | A wall-kick chimney. |
| Terrace blocks | 20–45 tall, varied | Roof perches every 40–60 units, crates on the roofs, chutes down. |

**Skyline:**

| Shape | Landmark |
| --- | --- |
| Needle | Spire |
| Helix | The Helix |
| Mountain with smoke | Launch Peak |
| Bowl | Colosseum |
| Mushroom | Cloudport tower |
| Arch | Sunset Arch |
| Waterfall | The Highlands |

Everything else stays under about 45.

## Underground

The underground sits in three pockets joined by the Deep Line, following Skyah's mall, caves and subway:

- **The Concourse** is under the plaza: a pillared hall with ramps and storefronts. It has six entrances:
  - the plaza ramp, which launches like Skyah's mall ramp
  - two street stairs
  - the Ring Road tunnel
  - the Avenue tunnel
  - the well updraft
- **The Grotto** is under Bloom: a big crystal chamber with breakable crystals and an event stage. Two pads and the sinkhole lead out.
- **The Silo** is inside Launch Peak: a tall cylinder, reached through the hangar mouth or the Deep Line spur. The exhaust updraft throws you out of the summit.
- **Cloudport station** is the Deep Line's end, with windows open onto the island's underside.
- **The Flume** is the one-way slide tube from the Highlands waterfall to Bloom's lake.

**Construction:** the blockout's rule that voids sit under flat ground at y = 2 is generalized, so a void sits under a terrace at any height. The Concourse sits under the plaza terrace, the Silo inside the Peak's built shell, and the Grotto under a flat meadow shelf. Tunnels under rolling ground are roofed with pitched slabs that follow the hill along the tunnel.

## Event hooks

Events are for slice 6, so this lists only the stages each one needs:

- **The Colosseum:** a brawl inside, and the Titan showdown stage if that moves somewhere fixed.
- **The plaza:** a scramble across the plaza and streets.
- **The Grotto:** a crystal bloom.
- **The Garden and its event islands.**
- **The Spire top:** a prize pole.
- **The Ring Line:** patches along the rail, like Skyah's Item Rails event.
- **The sky:** a fortress flyover, and supply dropships over Cloudport.

## Build order

1. **R1: ground, roads and cannons.**
   - The 320 island, the Peak, the terraces, the Highlands and the Ruins basin, with Dunes ripple throughout.
   - The roads and the interchange, the boost pads and the cannon network.
   - Buildings as plain massing.

   **Stop here for a playtest.** It checks scale, hills, roads, the convergence on the city and fuel rhythm.
2. **R2: underground.** Terrace roofs, the Concourse, the Grotto, the Silo, the Deep Line and the Flume.
3. **R3: above.** The Ring Line, the other three rails, the Garden, the turbine look, and the hero buildings' movement features (the Exchange atrium, the Helix, the Gate).
4. **R4: tidy up.**
   - Restate `plan.ts` as the new regions and update its connectivity tests.
   - Regenerate `plan.svg` and update [paradiso.md](paradiso.md) and map.md §4 (regions).
   - Remove the old blockout's content.
   - Then resume slice 4, Free Run.

No new simulation mechanic is needed. Prize turbines are a ring with a payout, which waits for slice 6 loot.

## Open questions

Built as proposed, and open to change after the playtest:

1. **Region merge:** Velocity Park dissolves, and the Grand Canyon shrinks into Sunset Ruins. map.md §4 now lists the new regions.
2. **Ring Line:** built as a broken halo with gaps. The alternative is an unbroken but harder line: steep pitches, inversions, and sections that need jets to hold on.
3. **Cannons into the center:** every station cannon fires at the city. Some could cross between outer regions (Cloudport to Bloom, for example) to spread the fights out.
