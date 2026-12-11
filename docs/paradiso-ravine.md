# Paradiso ravine rework

This is the proposal for the next playable blockout. The starting footprint is roughly 320 units across. See [the island as built](paradiso.md#the-island-as-built) to open the graybox in Practice.

## Build the city into the ravine

Cut a playable ravine from Launch Peak through Sunburst City and open it into the Colosseum. Build on both banks and step the buildings down into the cut. A street on one bank is level with a roof on the other. Bridges enter buildings halfway up. The Concourse opens into daylight along the ravine floor, and openings around the plaza let pilots drop through. A building should give you something to do from above, below and beside it.

Dunes' hills are the model for how the ground plays. A bank can hide a pilot, build slide speed, launch them over a crossing, or catch them on the way back down. Carry that terrain into city streets, along building edges and across low roofs. At each main crossing, offer a broad line that carries speed and a tighter line that rewards a wall-kick, short jet burst or Tether swing. Put a lower route beneath the harder jump so a miss becomes a drop into another line.

### Island layout

| Area | Geometry and movement |
| --- | --- |
| **Launch Peak and the Highlands** | The Peak's south shoulder banks down into the ravine. Give the descent a few rideable shelves and crests with room to pick different takeoffs. The Silo exhaust carries pilots up to the summit and into the upper airspace. The Highlands joins Bloom via the Flume and reaches the city by a graded ridge. |
| **Bloom Valley and the west bank** | Carry the valley's rolling ground into town. Use a bank to bring a pilot up to the Exchange's lower roof and another to carry them down to the Concourse. The Grotto opens into the valley from below. Keep room between these approaches for fast slides and long, broken sightlines over crests. |
| **Sunburst City** | Use three distinct crossings. In the north, the upper banks meet at staggered roofs below the Spire. In the middle, the Exchange takes a bridge through an upper floor and has fly-through openings, balconies and a roof exit. In the south, Sunset Avenue crosses over the open edge of the Concourse. Use the Helix and Gate as part of the approaches where their slopes or decks extend one of these routes. |
| **Cloudport and the east bank** | Bring an east-bank street onto the low hangar roofs. Use crane arms and offset service decks to bridge the last stretch toward the piers. The runway carries ground speed back into the city, and a cut down to the station gives pilots a sheltered route inland. |
| **Sunset Ruins and the Colosseum** | Let the ravine mouth widen and descend into the bowl. The upper bank and arch provide a dive into the fight. A banked floor exit lets a pilot carry speed out or climb back into the air. Keep the bowl wide enough for the Titan to fight and leave. |
| **The Garden** | Place it off the main sky route, above and offset from the Spire. Give it a broad approach, an alternate route via the Peak plume, and two clear dive exits toward different rooftops or banks. Keep the Garden visible from below and the deck visible from the final approach. |

Use a cross-section through the Exchange, plaza and Concourse to set elevations before placing buildings. Start with changes of about 3–7 units between an approach and a nearby ledge or roof, then stack those surfaces into routes that gain several storeys. Treat those heights as a starting point and calibrate them with the standard pilot in Practice. The layout should let Keel climb by slopes and wall-kicks, give Tether solid anchors with space to swing, and give Kite room to convert a dive into a long exit.

Approximate section through the central crossing, facing north.

```text
           Garden            Open sky            Spire decks

Bloom crest → Exchange roof                   East-bank roofs → Cloudport
              Exchange upper floor ═ bridge ═ east-bank street
                   Airspace below the bridge   ╱
Bloom slope → Concourse mouth ─ ravine floor ─╯
```

## Make aerial duels part of the island

Build three kinds of airspace into the first blockout, with different room to turn, different cover and a place to recover fuel.

| Airspace | Fight it should produce | Geometry to provide |
| --- | --- | --- |
| **Exchange and central ravine** | A close chase can turn into a wall-kick reversal, a jet-assisted slash or a drop through the bridge. | Two or more levels of full-speed openings, readable walls to kick off, and ledges below on both banks. Keep the middle clear enough for pilots to pass and turn with a third-person camera. |
| **Over the Colosseum mouth** | A pilot goes high for an airshot or Meteor, while the other banks out of the bowl and climbs to meet them. | Clear air above the rim, usable arch faces on one side, and the sloped bowl and rim ledges below. Give the two sides of the bowl different escape headings. |
| **Spire to Garden** | A longer aerial fight with room to dive, break away and make a second pass. A pilot on the ground can predict where the fight will come back down. | Staggered Spire decks and rooftop shoulders between the city and the high deck, an offset Garden, and clear air on more than one approach. Each climb should show the next landing surface. Give exposed approaches short stretches of cover near solid frames and decks. |

Set the reach of each local crossing so the standard pilot can make a correction or an attack before committing their remaining fuel. The base tank has about 2.8 seconds of continuous thrust, and ground refuelling starts after a delay. Place ledges with enough usable surface to brake, refuel, or launch straight back into the fight. Give a low-fuel pilot a visible place to go and a pursuer a way to predict that choice. Start with a few perches at different heights in each airspace and use Practice to work out their spacing. [Pilot movement and rig rules](gameplay-simulation.md#pilot-movement-inputs)

High routes earn their altitude with better angles, longer dives and the option to intercept below. Ground routes get speed, cover and access to the same fights from a different direction. At the loot stage, place incentives on both so the best aerial duel can happen over a bridge or a bowl as readily as over the Garden.

## Keep rails and rings sparse

| Infrastructure | First playable budget and placement |
| --- | --- |
| **Above-ground grind rails** | Start with **two**. Put the Peak coaster on the shoulder as a fast downhill line with an early drop-off. Put a short rail under the bridge near the Sunset Arch crossing, with a roof exit and a good slope below. Remove the full Ring Line from the blockout. The Deep Line is the underground express connection. |
| **Boost rings** | Start with **two** directional turbines. Put one on the Spire flank for a fast Garden approach and one under Sunset Arch to carry a pilot out toward the upper Colosseum rim. The nacelles should show the intake, exhaust and direction from a normal approach. Give each turbine a visible destination and some room to steer after passing through it. |
| **Cannons and updrafts** | Prioritize the Silo lift, the Garden cannon and a long return cannon from an outer edge such as Cloudport. Assess the other station cannons after the ground and roof connections are playable. Put an express landing where a pilot can see the next choice and reach cover. |
| **Ground boosts and launch pads** | Use a small number on signature moves, such as a bank that throws a pilot out of the Colosseum. A pad that only compensates for an awkward street-to-roof transition is a signal to reshape the approach. |

Each slot is an authoring starting point. A shortcut earns its place when it changes the timing of a chase or makes a landmark useful in a way the terrain alone cannot. Keep the geometry traversable with the rails, rings and cannons disabled during the first Practice pass. [Traversal rules](gameplay-simulation.md#traversal-infrastructure)

## Build and evaluate one playable pass

1. **Grade the island in section.** Lay out the ravine, the two banks, the three city crossings and the descent into the Colosseum. Build the west-to-east crossing from Bloom through the Exchange to Cloudport in the same pass as the north-to-south descent. Establish the Concourse mouths and the low route before closing roofs over them.
2. **Block the surfaces that join the levels.** Set ground and roof heights together. Put collision on slopes, exterior ledges, through-openings, decks and catch surfaces early. Use existing shared solids and traversal data. Size openings and landings by checking pilot and camera clearance at speed and through sharp turns.
3. **Block all three aerial fights.** Play the airspace from each side with standard flight. Test where a close pass, interrupted climb or low-fuel retreat takes the pilot. Place the small set of express devices after checking that ordinary movement reaches the map's main layers.
4. **Deliver a complete graybox in Paradiso Practice.** Start on the plaza with access to rig swaps. Update the plan data and diagram from the blockout. Put the art, loot and events passes after this playtest, when the shape of the crossings and airspace has settled.

### Playtest checks

- **Solo crossing.** Go from Bloom to Cloudport with standard flight and no upgrades. Find two lines through the city, change levels twice and deliberately miss one roof. The lower landing should let you continue moving toward Cloudport. Take the first run at ordinary speed and repeat it with Keel or Tether.
- **Two-player chase.** Start on the Peak shoulder and chase through the city to the Colosseum. Each player should be able to change levels mid-chase. Look for a moment where the pursuer can read a crossing and cut ahead, and a moment where the lead pilot can use a slope or opening to escape.
- **Aerial duel.** Start two pilots from different sides in each of the three airspaces. Look for a climb into contact, a close pass or an airshot, and a second pass after someone breaks away or lands briefly. Try standard flight first, then Kite against Tether or Anchor. Watch for collisions while looking at the opponent, fuel-starved drops to the bottom, and safe high perches that stall a fight.
- **Express routes.** Bring the sparse devices back in and run the chase again. Look for when a rail exit, turbine or cannon creates a new interception. Remove a device if ordinary trips start to cluster around it and nearby surfaces fall out of use.

## Map references

- **Fortnite.** Use ridgelines for cover and keep several routes into the same fight. Carry those choices through stacked rooftops and underground passages in Paradiso.
- **Dunes, Bedlock.** Use crests, slopes and ramps as links that can be ridden at different speeds and angles. Its slab approaches can put a pilot on the overpass or launch them over it. [Dunes layout](../packages/content/maps/dunes.ts#L124)
- **Deadlock.** Valve shortened some buildings, added passages partway to the roof and added a catwalk between buildings. Use intermediate floors as part of a through route and reserve powered assists for conspicuous shortcuts. [Rooftop changes](https://forums.playdeadlock.com/threads/08-29-2024-update.22253/), [catwalk changes](https://forums.playdeadlock.com/threads/08-15-2024-update.16378/)
- **Angel City, Titanfall.** A chase can continue through a building or up its outside, with several entry and exit points. Give Bedlock walls and openings that work for the jet, the wall-kick and the swing. [Angel City play impressions](https://www.pcgamesn.com/titanfall-beta-first-impressions-remote-control-robots-arent-what-mechs-it-special)
- **Lockout, Halo 2.** A glimpse of someone on an adjacent level gives you enough information to attempt an interception. Use that relationship across the ravine, where a short sightline and a fast drop can reward different reads of the same fight. [Interview with Lockout's designers](https://www.pcgamer.com/the-story-of-halo-2s-iconic-multiplayer-maps-tight-deadlines-a-tiny-team-and-a-visit-from-napoleon-dynamite/)
