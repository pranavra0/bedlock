# Bedlock patch and loot plan

Bedlock’s four-minute free-for-all should open with a dash for upgrades, turn into a series of fights over routes and drops, and end with a scramble for the Titan slot. Kirby Air Riders’ City Trial is the model for loose upgrades, rides you can swap on the fly, and events that suddenly send everyone in a new direction. Bedlock’s version should reward sliding through a trail, diving across a rival’s line, and chasing the patches out of a landed heavy. [Bedlock gameplay simulation](gameplay-simulation.md#ffa-titan-selection-and-showdown) · [Nintendo’s City Trial overview](https://www.nintendo.com/us/gaming-systems/switch-2/featured-games/kirby-air-riders/city-trial/)

## Spawn patterns

Author by **travel time and route choice** so this survives the map redesign. The numbers below are playtest starting points for an unupgraded pilot.

| Placement | First pass |
| --- | --- |
| Player starts | Spread occupied starts across the playable area and break direct sightlines between them. Face each pilot toward a readable fork within the first few seconds. One branch offers easy patches and cover, the other reaches a rig, ability, or shared crossing sooner. Balance the time to that first decision across seats. |
| Respawns | Favor sheltered sites away from live threats, with a short route back toward action and a second way out. Put useful routes within reach of respawns. Starting stashes are single-use for the round. |
| Loose patches | Put a positive patch within roughly **3–5 seconds** of each start. Use short chains of **2–3** along banked turns, ramp exits, low ledges, and dive landings. Aim the end of a chain at a decision point or an interceptable crossing. Give the ground routes comparable patch yield per second to the upper routes. |
| Rigs | Start with one of each at visible, stock-reachable stands, a short detour off a main line. Give rig sites room to try the rig immediately. Keep the stands legible across rounds and seed the rig assignments among compatible sites. Spread them across districts so the first good rig doesn’t always send everyone to the same place. |
| Abilities | Start with **three distinct copy abilities** at their own sites. Select from sites with room to use the rolled ability on the next leg. Keep most on shared crossings or branching routes where a player with a rig still has a choice to make. |
| Supplies and weapons | Use the existing dropships as the rotating source of field weapons, extra rigs, abilities, and sustain. Keep the current **12-second supply cadence** for the first pass. Rotate viable landing zones across districts. Each should have clear sky, two ways in, and room to burst the capsule and chase its loot. Stagger nearby drops and events so they generate separate decisions. |

**Give sites a reason to exist.** Try Keel at the head of a banked ground loop, Kite at a ramp or launch lip with a landing below, Tether beside visible anchor points, Comet on a long approach, and Anchor where a pilot can brake into a tight vertical fight. A rig swap leaves the previous rig behind, so a stand can still offer something to the next pilot through. Put Big Wheel near a slope, Meteor near a ledge over an open floor, and Twister or Dodgeball near a crossing with an alternate exit. Give Wild Goose cover to launch from and an open lane to steer down. Give Boombox a corner or ledge where a shove matters.

**Use loose biases and seeded variety.** Favor Stride and Weight on lower lines, Lift and Turn on climbs and fly-throughs, Thrust on long routes at either height, and Edge and Drone near crossings. Mix types on every trail so rig caps don’t make whole routes useless. Reserve down-patches for contested loot and keep them out of the opening runs. Give every premium cache two approaches, including one a stock pilot can take. Keep short optional stunt lines for specialists.

**Give the round two big turns.** Around one-third of the way in, run a roaming hazard such as the existing neutral Dodgeball through a shared route and put a patch trail along its path. In the last quarter, announce a richer cache at one of several sites with enough runway for nearby players to reroute. Start with roughly **five patches** in that cache. Place both events away from dead-end hiding spots. The late play should be a choice between stealing from the leader, intercepting the cache runner, and taking the cache yourself. [Current supply tuning](../packages/content/match/ffa.ts) · [Current field events](../packages/shared/match/field-events.ts)

## Paradiso’s first traversal loop

**Canal slide → vent lift → three aerial rings → dive into the Colosseum.** Give the low route a parallel patch trail and bring both lines back together near the rim. A stock pilot should have an easy first hoop and a clear landing. Kite can take the full air line while Keel carries speed through the banks and gets a chance to intercept at the exit. As the redesign moves landmarks, keep the two routes, their shared exit, and a visible way back to the start. [Paradiso polish plan](paradiso-polish.md#4-the-toy-town)

| Piece | Quick first pass |
| --- | --- |
| Cannon and trajectory | Swap the Garden cannon’s barrel for a chunky recolored asset and aim it along the actual launch vector. Replace the permanent dotted arc with a single thin arc and matching landing marker visible from the approach. Give fired pilots a short trail so rivals can track where they’ll arrive. Check that the landing has a clear way out. [Kenney cannon, CC0](https://poly.pizza/m/o452gXvkqD) · [Current traversal visuals](../apps/client/environment/traversal-view.ts) |
| Center wind | Give it one job. Put an obvious vent at the edge of the Canal, draw the flow up toward a visible ledge or the first hoop, and tune the existing air stream so a pilot can peel out mid-rise. Give the fight lane enough room to pass beside it. Use a soft edge on the wind effect and a rising sound so the lift reads before contact. |
| Boost pads | Start with one flush pad as you come out of a bank or approach a takeoff. Use bold animated chevrons aligned with the actual kick, a sharp sound on contact, and a visible destination down the line. Tune the kick by where a stock pilot ends up, then test whether Keel can carry through the next turn. |
| Aerial prizes | Reuse the existing swept ring crossing to make a large entry hoop, a second hoop that asks for a bank, and a third aimed into a dive. Graybox the line with ordinary boost rings and an existing patch pickup on the landing. Once it flies well, show a large patch glyph in each prize hoop, give each claim a chime, and spend each hoop’s prize once globally per round. Ring motion already exists. Patch awards and spent state need server-side gameplay work. [Traversal rules](gameplay-simulation.md#traversal-infrastructure) · [City Trial reward rings](https://kirby.mtwildwood.net/city-trial/events/) |
| Dropship flyover | Try this as a late-cache variant. Have the ship pass a landmark and light a temporary ring line toward the cache. Put the main loot on the ground where the air line ends, with a lower approach that can reach it in time. First test the chase with a normal announced cache at the landing. Tie the rings to the flyover once the route and timing work. |

## Quick wins, in order

1. **Put a patch in the mouth of a shortcut.** Choose an existing roof opening, under-bridge gap, or banked cut. Let players see the oversized glyph from the main line, collect it at speed, and emerge where they can cut off someone who stayed on the road. Start with one shortcut per district and use ordinary map pickups.
2. **Put the first capsule where it produces a chase.** Move a viable landing site to one shoulder of a bowl or a broad crossing with approaches at two heights. Leave both the drop and its scattered loot exposed to runners coming from either side. The existing capsule break and scatter can prove the encounter before any loot behavior changes. [Capsule break and scatter](../packages/shared/match/loot.ts#L510)
3. **Make event destinations visible.** Put a short-lived vertical flare or pulsing ring at the named landmark during the existing five-second event warning. Make it visible from neighboring routes and let it fade once the prize is collected or the event ends. The current notice already carries the position for the warning. [Field-event notices](../packages/shared/match/field-events.ts#L8)

5. **Make the loop a short Practice challenge.** Use the existing timed-course support for a start and finish, and let the rings mark the intended line between them. A short course gives players a reason to try a different rig and gives the team repeatable runs for tuning the vent and pads. [Movement Lab course example](../packages/content/maps/lab.ts#L146)

Build the graybox loop, one cannon swap, and the first contested capsule before dressing the rest of the island. Run it with stock, Keel, and Kite. A successful pass gives all three a route they want to repeat, lets them read where the other routes go, and creates a fight or an interception at the exit. Then add the single-use ring prizes and try the late flyover.

## Patch icons at speed

- **Make the glyph the pickup.** Replace the jewel with a big, upright, camera-facing glyph. Fill it with saturated color and give it a bold dark outline. Keep the icon steady and free of a surrounding frame or glow. Keep icons terrain-occluded and align their ground marks with the actual collection point.
- **Tune for the decision ahead.** At 1080p, start with a **32–40 px badge** for nearby pickups in the flyby decision range. Fade the screen-size boost with distance and keep nearby badges anchored to their world positions. Space trails and scatters so their icons read individually. Test in sun, shade, and combat effects, with the same visual priority for patches knocked loose in a fight. Preserve the existing rising pickup chime for chains. [Current patch rendering](../apps/client/flight-view.ts) · [Current pickup audio](../apps/client/audio.ts)
- **Make hazards obvious in grayscale.** Use the same stat glyph on down-patches, with a large minus marker and a red accent. Use the same glyphs in the HUD and pickup notice. Keep rigs on recognizable stands, abilities on a different-shaped panel, and supply capsules readable as larger world objects. [Kirby Air Riders patch art reference](https://wikirby.com/wiki/Patch#Sprites)

### Free SVG shortlist

These Game-icons.net source pages each offer a transparent SVG. Adapt them into one Bedlock badge family with consistent visual weight, stripped-down details, and a common rim. All seven are **CC BY 3.0**. When importing, credit the listed creators, link the source and license, and record edits in `ASSETS.md` and the game’s credits. [Game-icons.net attribution guidance](https://game-icons.net/faq.html) · [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)

| Patch | Read at a glance | Download page |
| --- | --- | --- |
| Lift | Swept wing | [Feathered wing by Lorc](https://game-icons.net/1x1/lorc/feathered-wing.html) |
| Thrust | Rocket with a broad exhaust trail | [Rocket by Lorc](https://game-icons.net/1x1/lorc/rocket.html) |
| Turn | Single hooked arrow | [Anticlockwise rotation by Delapouite](https://game-icons.net/1x1/delapouite/anticlockwise-rotation.html) |
| Edge | Diagonal blade | [Broadsword by Lorc](https://game-icons.net/1x1/lorc/broadsword.html) |
| Weight | Squat ballast block | [Weight by Delapouite](https://game-icons.net/1x1/delapouite/weight.html) |
| Stride | Low running shoe | [Running shoe by Delapouite](https://game-icons.net/1x1/delapouite/running-shoe.html) |
| Drone | Robot face with a big visor | [Mecha head by Delapouite](https://game-icons.net/1x1/delapouite/mecha-head.html) |

## Progress

**Follow-up.** Removed the Launch Peak rocketship and its collision column. Supply planes remain on the 12-second cadence; unopened pods now expire after 36 seconds so three abandoned pods cannot block deliveries for the rest of the round. The next event is drafted in [Meteor shower event](meteor-event-spec.md); it is not implemented yet.

**Spawning (2026-12-10).** Built in `packages/shared/match/field-loot.ts`, tuned in `ffaRules.fieldLoot`, with Paradiso's layout in `packages/content/maps/paradiso/loot.ts`. Loot comes in three tiers, so players know where something could be but never exactly what:

- **Reliable.** About 210 trail patches in short chains along every road, tunnel, cavern bridge, the ravine and the gorge, plus the bowl banks, plaza, Exchange, Garden, summit, silo and sky islands. They restock 22–34 s after they leave their spot and lean toward the route's favored kinds. Each rig starts at one of eleven suited stands, chosen per round, and stands restock. Trails never hold down-patches, and every start has a patch within about 30 units.
- **Random.** Loose scatter patches (8 + 2.5 per pilot) appear near the authored loot and away from pilots. Oversized breakable crates (3 + 1 per pilot, at about 55 sites) burst when a pilot slides or flies through them at speed, or when they are hit. Abilities move to a new site each time one is taken.
- **Exceptional.** About 1 crate in 8 is a big crate, with 6–8 patches, equipment and sometimes a rig; it needs serious speed or Weight to smash. Wild Goose and Big Wheel are the rare abilities. The authored field events stay.

Patches are now upright, color-filled Game-icons glyphs with dark outlines, and the HUD uses the same icons. Not built yet: traversal, the roaming-hazard trail and the cache flare.
