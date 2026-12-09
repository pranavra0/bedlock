# Map study: Sidearms.io terrain and a plan for Bedlock

Sources: frames sampled from three gameplay videos. The release map is from `lUo3cumr0_s` (2019-08, 15-kill FFA plus O.N.I. phase). The untextured beta blockout is from `rc8nptnrdK8` (2019-10). Character heights are the unit, and one Sidearms android is about one Bedlock pilot (1.72 u).

## What the footage shows

The release map is one continuous rolling landscape. Hardly anything is flat. Built pieces sit on it or span over it.

| Fixture | What it looks like | How it plays |
| --- | --- | --- |
| Dunes | Sand and grass hills, 3–6 heights tall, a crest every 15–25 heights. Grass marks the gentler tops and sand the slopes. | You are always going up or down. Crests hide and reveal players. |
| Overpasses | Narrow curved roads on trestle legs, 4–6 heights up and 3–4 heights wide. Some end in mid-air, and wooden plank ramps reach them from the dunes. | They are lines rather than floors. You ride them, drop off them and fight under them. |
| Tilted slabs | Big grey wedges and fallen monoliths tilted 25–40°, sometimes with a ladder or plank. | Each is a launch ramp, a wall and cover at once. |
| Steep concrete faces | Dam-like walls that players run up and ride along. | They work as wall rides and give a vertical escape. |
| Trestles and towers | Steel lattice legs, a water tower, a bell tower. | Close cover to weave through, and landmarks visible from anywhere. |
| Sheds and bunkers | Small red-roofed houses with doorways and concrete pillboxes. | Close-quarters pockets where melee happens. |
| Beta blockout | Snow-colored rolling hills with half-pipe trenches, curled quarter-pipe lips, tilted slabs and a few buildings. | Same grammar before art, which shows it is driven by the ground. |

The pattern is that terrain makes the movement and the fixtures make the fights. Sightlines end at hill crests, not walls, so opponents pop over a ridge. That produces the hunt and the volley.

## Why Sluice doesn't play like that

- **Flat floors at fixed heights.** Sluice stands at 0, −5, 4.1, 8.5 and 15, joined by straight roads. Ramp-riding thrust (`ridingRamp`, 24 u/s along the surface) and downhill slide starts (`slideDownhillStartSpeed`) only happen on the few ramps. On dunes they would be the default way to move.
- **Roads are wide floors.** Sluice's roads are 10–12 u wide and the viaduct is 81 u long. That makes a highway and a sniping lane instead of a line you ride.
- **Hard-edged cover.** Boxes and baffles create peek-and-shoot corners. The open bowl exposes long sightlines across the middle.
- **Few overlapping layers.** Apart from the viaduct and the gantry, there is rarely anything above or below you.

## Scale targets in Bedlock units

Bedlock movement (`packages/shared/movement/pilot.ts`): run 8, dash 18, ramp ride 24, jet 35 soft and 55 max, gravity 12, jump 2.04, wall jump 7, max walkable slope 48.6°.

These are starting points to tune in playtest:

- **Arena.** About 150 × 150 with a dense core of about 110, against Sluice's 124 × 120. Riding takes about 6 s to cross, and running about 19 s. Bedlock is faster than Sidearms, so go no bigger until encounter rate is tested.
- **Ground.** Dune amplitude 5–10 u over a 25–45 u wavelength. Most surfaces sit at 8–35°, so they can be ridden and start a slide. A few faces are steeper than 55° and act as wall-jump walls. Flat ground only at fixture footings.
- **Overpasses.** 7–11 u high and 5–7 u wide, with legs every 8–10 u and gaps you can jump.
- **Landmarks.** One central structure of 20–28 u, plus one secondary landmark per quadrant.
- **Sightlines.** Terrain breaks most of them at 30–50 u. The longest lane is about 90 u, along an exposed overpass.

## What to build

1. **Heightfield solid.** Add a `StageHeightfield` to `packages/shared/physics/stage.ts`. Rapier 0.21 has `ColliderDesc.heightfield(rows, cols, heights, scale, flags)`, and `FIX_INTERNAL_EDGES` stops seam bumps. Heights come from deterministic content code. One collider is far cheaper than hundreds of `terrainPanel` hulls. The client mesh uses vertex color by slope (grass on gentle ground, sand on steep) for the readable Sidearms look.
2. **Curved sweep solid.** Generalize `roadMesh` from a straight segment to a sampled spline with banking and an optional cross-section curl. That covers curved overpasses, half-pipe trenches and quarter-pipe lips. It is still a trimesh, like roads today.
3. **Map seam.** Sluice is imported directly in `room.ts`, `connection.ts`, `main.ts`, `boss.ts`, `loot.ts`, `round.ts` and the bots. Add one `ArenaMap` definition (stage, bounds, contains, seats, mech and assault spawns, supplies, navigation, patrol, practice starts) and choose it by ID. Keep Sluice selectable for A/B playtests.
4. **Generated navigation.** On dunes almost everything is walkable, so hand-placed route points don't scale. Sample a walkable grid from the heightfield (slope below max, clearance) and add authored `ramp`, `drop` and `launch` links for fixtures, in the existing `routeGraph` format.
5. **Parity.** A new default map changes the parity checkpoints. Record them again after comparing two identical runs, as `docs/gameplay-simulation.md` describes.

## First blockout

Untextured, like the Sidearms beta. Art comes after the layout plays well.

- **Center.** A broad mound with a tall gantry tower on it. A broken ring overpass circles it at about 9 u, with a radius around 35. Tilted-slab on-ramps rise from the dunes, and two gaps must be jumped or jetted.
- **Quadrants** each get one landform so players can tell where they are:
  - A winding half-pipe trench.
  - A crater with a quarter-pipe lip.
  - A shed pocket in a dune hollow, for close quarters.
  - A steep concrete dam face with a bunker on top.
- **Rim.** A berm rises at the edge, so players ride up and roll back instead of hitting a wall or a void.
- **Spawns and supplies.** Spawns sit on the outer ring facing inward. Supplies drop on crests, where they are exposed, and in pockets, where they are safe.

## Procedural generation (side study)

As far as the footage shows, Sidearms maps were authored. For Bedlock, procedural generation is cheap if the first map is built from the generator's vocabulary:

- **Terrain is a sum of landform stamps.** Mound, crater, trench, ridge and berm, each with a few parameters, plus seeded low-amplitude noise and slope clamps. The authored map is one parameter set, and the generator varies it.
- **Fixtures are authored kit pieces with sockets.** Overpass segments, slabs, sheds, towers and walls. A generate-and-test solver places them: footings on terrain, clearance, a loop closure, no dead ends.
- **Every candidate is scored.** Metrics: slope histogram, sightline lengths, at least three height bands, a route graph with no bridge edges, spawn fairness, and supply reachability. Candidates below threshold are rejected and reseeded.
- **WFC and model synthesis fit discrete tiles.** They fit smooth continuous terrain poorly, and a socket solver is simpler for the fixture layer. Hold ASP and constraint solvers in reserve. Generate-and-test with metrics is enough to start.
- **Determinism.** The generator lives in shared content and runs from a seed. The server sends the seed and both sides build the same stage, with a stage hash in parity tests. Version the ruleset, because any change to the kit changes every seed.

Items 1 and 4 above (heightfield and generated navigation) are most of the procedural-generation groundwork. A small first step: seed the stamp parameters of the authored map and sweep 1,000 seeds through the metrics.

References: Boris the Brave, [WFC explained](https://www.boristhebrave.com/2020/04/13/wave-function-collapse-explained/). Smith and Mateas, [ASP for PCG](https://course.khoury.northeastern.edu/cs5150f14/readings/smith_asp4pcg.pdf). Shaker et al., [Constructive generation methods](https://pure.tudelft.nl/ws/files/45041707/chapter03.Online.pdf). [How Townscaper works](https://www.gamedeveloper.com/game-platforms/how-townscaper-works-a-story-four-games-in-the-making).
