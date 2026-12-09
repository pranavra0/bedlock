# Implementation plan: a Sidearms-style terrain map

Companion to `docs/map-study-sidearms.md`, which holds the footage analysis, the scale targets and the layout rationale. This plan builds a second map, working name **Dunes**: smooth hills from a heightfield, with curved overpasses, tilted slabs, sheds, a tower and a dam face. Sluice stays selectable so the two can be compared in playtests.

Each phase ends green on `npm test` and `npm run build`. Browser playtests are the user's.

## Decisions to confirm before starting

1. **Default map.** Dunes is default map, sluice becomes opt-in (`?map=sluice` locally and a room option online) until the user prefers it.
2. **Look.** The first pass is an untextured blockout: grass and sand vertex colors on the terrain and plain finishes on fixtures. No steam, planting or modules. Art comes after the layout plays well.
3. **Breakables and salvage.** Dunes has no breakable failures and no salvage ship. Both become per-map and optional.
4. **Name.** "Dunes" is a placeholder.

## Phase 0: map seam (no behavior change)

Sluice and its failure and salvage content are imported directly in about a dozen runtime files, plus the performance scripts. Put one definition in front of it.

**Add** `packages/content/maps/index.ts`:

```ts
export interface ArenaMap {
  id: MapId
  createStage: () => RAPIER.World
  solids: readonly StageSolid[]          // client rendering and tests
  bounds: { x: number; z: number }
  contains(position: Vec3): boolean
  seats: readonly { spawn: Vec3; yaw: number }[]
  mechSpawn: Vec3
  assaultSpawns: readonly Vec3[]
  supplies: readonly Vec3[]
  patrol: readonly Vec3[]
  failures: readonly Breakable[]         // [] when the map has none
  salvage?: SalvageSite                  // Sluice only
  routes(world: CombatWorld): readonly NavigationNode[]   // replaces the routeTopology mask lookup
  practice: { spawn: Vec3; starts: PracticeStarts; targets: TargetDefinition[] }
}
export const arenaMaps: Record<MapId, ArenaMap>
```

**Wire it through:**

| File | Change |
| --- | --- |
| `packages/shared/combat/world.ts` | The `CombatWorld` resources gain `map: ArenaMap`. `createCombatWorld` takes the map instead of a bare stage factory and `arenaBounds`, and keeps the old signature for test stages. |
| `packages/shared/combat/fracture.ts` | Read `world.map.failures` instead of `sluiceFailures`. `freshFractures` maps over it, so an empty list gives `[]`. |
| `packages/shared/combat/salvage.ts` | Read `world.map.salvage`. `syncSalvage` does nothing when the map has no salvage site. |
| `packages/shared/match/world.ts` | `createMatch(…, mapId = 'sluice')` stores the map. Seat counts, tie order and spawn seats read `match.map.seats`. |
| `round.ts`, `loot.ts`, `boss.ts`, `bot.ts` | `sluiceContains`, `sluiceSeats`, `sluiceSupplies`, `sluicePatrol`, `mechSpawn` and `assaultSpawns` come from `world.map`. |
| `packages/shared/match/navigation.ts` | `findRoute` uses `arena.world.map.routes(arena.world)`. Sluice's `routes` wraps the existing eight variants and `routeTopology` mask. |
| `apps/server/room.ts` | `onCreate(options)` reads `options.map` (validated against `arenaMaps`, default `sluice`), calls `setMetadata({ map })` and sets `maxClients` from the map's seats. The matchmaker filters rooms by `map`. |
| `apps/client/connection.ts` | Join with `{ map }`, read `room.metadata.map`, then build the stage and seat from that map. |
| `apps/client/main.ts` | `?map=` (or the menu) picks the map for practice and for joining. `buildSluice`, `addSluiceModules`, `SalvageView` and `FailureView` run only for Sluice. |
| `apps/client/environment/stage.ts` | Move `addSluiceSteam` into Sluice's build callback so `makeStage` is map-neutral. |
| `scripts/performance/*`, `scripts/sluice-network.ts` | Pass `arenaMaps.sluice` explicitly. |

**Done when** every existing test passes with **unchanged parity hashes**. That proves the seam changed no behavior. Add one test that creates a match on each map ID and checks the seats are distinct and that each seat sits on the ground (`groundPosition`).

## Phase 1: heightfield solid

**`packages/shared/physics/stage.ts`**

```ts
export interface StageHeightfield {
  center: Vec3            // world position of the grid center at height 0
  size: { x: number; z: number }
  rows: number; cols: number      // subdivisions; heights has (rows + 1) * (cols + 1) entries
  heights: Float32Array           // Rapier order: column-major
  tone: 'terrain'
}
export type StageSolid = StageBox | StageHull | StageRoad | StageHeightfield
```

- **Collider.** `addStageCollider` gets a `'heights' in solid` branch: `ColliderDesc.heightfield(rows, cols, heights, { x: size.x, y: 1, z: size.z }, HeightFieldFlags.FIX_INTERNAL_EDGES)` translated to `center`. Rapier 0.21 exports both in `dist/geometry/collider.d.ts` and `shape.d.ts`.
- **Discriminant.** Any `'vertices' in` or `'edgeRise' in` checks across the repo must also handle the new variant.
- **Content helper.** Add `heightfield(center, size, cell, sample: (x, z) => number)` to `packages/content/maps/architecture.ts`. It fills the `Float32Array` once, in a fixed loop order, using only deterministic arithmetic.
- **Client.** `apps/client/environment/architecture.ts` gets a heightfield branch in `addStageSolid`. It builds an indexed grid `BufferGeometry` with the same vertices. Colors are lerped by `normal.y`, with flat ground grass and slopes sand, plus a small hash-noise variation. Add `terrainGrass` and `terrainSand` to `palette.ts`, per the art bible rule. That needs a vertex-colored finish in `materials.ts` and a `kit.mesh(finish, geometry)` entry if `hull` can't carry colors.

**Tests** (`packages/shared/physics/heightfield.test.ts`, with the movement tests next to `controller.test.ts`):

- A downward ray at sampled (x, z) points returns the sampled height to within 1e-3. This pins Rapier's row and column orientation, which is easy to get transposed.
- A pilot runs up a 30° heightfield slope and stays `grounded` every tick across cell seams.
- Boosting uphill on a heightfield sets `ridingRamp` and reaches about 24 u/s along the surface.
- A slide starts downhill at `slideDownhillStartSpeed` and keeps going across seams.
- A face steeper than `maxSlope` (48.6°) counts as a wall and allows a wall jump.
- **Interaction test.** A Dodgeball-style test flight bounces on a slope, and a Skyhook field drags a pilot over a crest without snagging. Both use existing components.
- `stageTemplate` gives the same snapshot bytes twice in a row, so the heightfield is deterministic.

## Phase 2: landform stamps

**Add** `packages/content/maps/landforms.ts`, made of pure functions `(x, z) => height`, with a combinator to compose them:

| Stamp | Parameters | Use |
| --- | --- | --- |
| `mound` | center, radius, height, falloff | the central hill and dunes |
| `crater` | center, radius, depth, lip height, lip sharpness | the bowl with a quarter-pipe lip |
| `trench` | polyline, width, depth, wall steepness | the winding half-pipe |
| `ridge` | polyline, width, height | dividers that break sightlines |
| `berm` | bounds inset, height, width | the rim, so players roll back instead of hitting a wall |
| `pad` | footprint, height, blend | flat footing under fixtures |
| `dunes` | seed, wavelength, amplitude | low-amplitude value noise from `seededRandom` |

- **Composition.** The base is `dunes`. Add mounds, ridges and berms, carve craters and trenches, then blend pads last so footings are exactly flat.
- **Slope clamp.** A relaxation pass caps the gradient at 40°, except inside regions marked `wall`, which may go steeper for wall jumps.
- **Height range.** Clamp the lowest ground to −6 or above. `fallDeathY` (−10, `packages/shared/movement/tuning.ts`) is global.
- **Tests.** Two builds hash identically. The slope histogram is mostly in 8–35°. No height falls below −6.

## Phase 3: curved sweeps

Generalize `packages/shared/physics/road.ts` from a straight segment to a path:

```ts
export interface StageSweep {
  path: readonly Vec3[]          // centerline, sampled every ~2 u (Catmull-Rom in content)
  width: number
  profile: 'road' | 'halfpipe' | 'quarterpipe'
  curl?: number                  // edge rise for pipes, in units
  bank?: readonly number[]       // roll per sample, in radians
  thickness: number
  openEnd?: 'start' | 'end' | 'both'
  tone: StageTone
}
```

- `sweepMesh(sweep)` returns the same `{ vertices, asphalt, stripes, shoulders, shell }` buckets as `roadMesh`. Physics and rendering both reuse them: a trimesh with `FIX_INTERNAL_EDGES`, and `addRoad` on the client.
- The existing `StageRoad` becomes a two-point sweep, and Sluice's road geometry must be **byte-identical**. A test compares `roadMesh` output before and after.
- **Content helpers:**
  - `curvedRoad(points, width, opts)`
  - `trestle(sweep, spacing, groundAt)` places block legs from the deck down to the terrain height.
  - `halfpipe(points, width, depth)`

**Tests:**

- A pilot rides a curved overpass at ramp speed without being caught on seams.
- An open end launches the pilot off the road.
- A banked turn keeps the pilot grounded.
- A pilot can ride up a quarter-pipe curl and leave it vertically.

## Phase 4: fixture kit

Add these to `packages/content/maps/fixtures.ts`. Each fixture returns `{ solids, footprint, links }`. The `footprint` feeds a `pad` stamp, so the terrain flattens under the fixture. The `links` feed navigation in Phase 6.

| Fixture | Built from | Notes |
| --- | --- | --- |
| `slab(base, length, width, pitch, yaw)` | `ramp` plus a convex hull wedge | 25–40°, rideable top and a cover face |
| `shed(x, z, yaw)` | boxes, with a doorway gap and a hull roof | close-quarters pocket |
| `bunker(x, z, yaw)` | boxes with slit gaps | sits on the dam face |
| `tower(x, z, height)` | lattice of `block` legs and a top deck | landmark, 20–28 u |
| `overpass(points, height, width)` | `curvedRoad` and `trestle` | 7–11 u high, 5–7 u wide, jumpable gaps |
| `damFace(polyline, height)` | `wall` terrain region or a steep sweep | ride and wall-jump surface |

## Phase 5: the Dunes blockout

**Add** `packages/content/maps/dunes.ts`. It exports a `DunesRecipe` data object (stamp parameters and fixture placements) and `buildDunes(recipe): ArenaMap`. Keeping the recipe as data is the seam a generator uses later.

- **Arena.** 150 × 150 (`bounds` 75), with a 1.5 u heightfield cell (101 × 101 heights, about 20k triangles).
- **Layout,** per the study:
  - A central mound with a 24 u tower.
  - A broken ring overpass at about 9 u high and about 35 u radius, with three slab on-ramps and two gaps.
  - One quadrant each for the trench, the crater, the shed hollow and the dam face with its bunker.
  - A berm rim.
- **Points.** Eight seats on the outer ring facing in, a mech spawn and eight assault spawns, ten supply sites (crests and pockets), a patrol list and practice starts and targets.
- **Client.** `apps/client/environment/dunes.ts` renders `solids` in the `plain` finish, with the heightfield colored as in Phase 1. A sky and fog pass from `atmosphere.ts` is the only shared dressing.
- **Tests** (`dunes.test.ts`, modeled on `sluice.test.ts`):
  - Every seat, supply site and spawn is grounded and inside `contains`.
  - Seats don't overlap.
  - The mech can stand on the central mound and pass under the overpass.
  - The cloned stage stays independent.

## Phase 6: generated navigation

Hand-placed route points don't scale on open terrain.

- **Grid.** Add `packages/content/maps/terrain-navigation.ts`. It samples a node every 6 u from the recipe's height function, which needs no physics. A node is dropped where the slope exceeds 40° or a fixture footprint covers it.
- **Edges.** Link the eight neighbors when the slope along the edge stays under 40°. The move is `run`, or `ramp` when the rise exceeds 1.5 u.
- **Fixture links.** Each fixture's `links` add authored nodes and edges:
  - overpass on-ramps as `ramp`, and the overpass deck as `run`
  - drops off the deck as `drop`
  - slab tops as `launch`
  - shed doorways as `run`
- **Bot shortcut.** `clearWalk` in `packages/shared/match/navigation.ts` refuses any shortcut with `|Δy| > 0.5`, so on hills almost every shortcut fails. Allow a rise of up to `horizontal × tan(35°)` when floor samples along the line follow the ground. Sluice keeps the current behavior through a map flag, so its parity is unchanged.
- **Cost.** `anchors()` sorts every node on each call. At about 600 nodes that is fine. Above about 2,000 nodes, add a spatial bucket.
- **Tests:**
  - The graph is connected.
  - Every seat and supply site has an anchor.
  - Removing any single edge leaves it connected, so there are no dead ends.
  - A seeded bot match on Dunes reaches a supply capsule and a rival within a time bound, in `apps/server/ffa.test.ts` style.

## Phase 7: map metrics script

Add `scripts/map-metrics.ts <mapId>`. It prints:

- the slope histogram
- the sightline distribution, from rays between 200 random grounded points at chest height
- height-band coverage
- route distance from each seat to the nearest rival seat and to the center, as a fairness spread
- route redundancy

It gives a number to compare Sluice and Dunes before playtests. The same metrics are the score function for procedural generation later.

## Phase 8: handoff and tuning

- **Tuning.** Expose the main knobs in `DunesRecipe`: dune amplitude and wavelength, arena size, overpass height and width, number of gaps, and slab pitch.
- **Docs.** Update `docs/gameplay-simulation.md` with the map seam, heightfield and sweep solids. Update `ART_BIBLE.md` if Dunes needs art rules.
- **Playtest.** The user compares `?map=dunes` with Sluice. Flipping the default is a separate, deliberate step: re-record parity checkpoints after two identical runs, and compare tick state and events first.

## Later: procedural recipes (out of scope)

Because Dunes is a `DunesRecipe`, a generator needs to produce recipes and nothing else:

- seeded stamp parameters
- fixture placement by socket and footprint rules
- rejection with the Phase 7 metrics

The server sends the seed in room metadata, and both sides build the same stage. Version the recipe rules, because any change alters every seed.

## Order and size

| Phase | Depends on | Rough size |
| --- | --- | --- |
| 0 Map seam | none | medium (wide but mechanical) |
| 1 Heightfield | 0 | medium |
| 2 Landforms | 1 | small |
| 3 Sweeps | 0 | medium |
| 4 Fixtures | 2, 3 | small to medium |
| 5 Dunes blockout | 4 | medium |
| 6 Navigation | 5 | medium |
| 7 Metrics | 5 | small |
| 8 Handoff | 6, 7 | small |

Phases 1–2 and 3 can run in parallel after Phase 0. The first playable checkpoint is the end of Phase 5, with bots wandering poorly until Phase 6. If the user wants to feel the terrain early, a Phase 2.5 can ship a hills-only Dunes for practice mode.

## Risks

- **Heightfield orientation and seams.** Rapier stores heights column-major and centers the field. The ray test in Phase 1 catches a transpose. `FIX_INTERNAL_EDGES` plus the grounded-across-seams test catch bumps.
- **Motor on continuous slopes.** Ground snap (`groundSnap` 0.14) and slope sliding haven't been exercised on long curved ground. Crests may launch pilots at ride speed. Tune with the crest-speed test before blaming the layout.
- **Bots on open terrain.** The grid graph plus the slope-aware shortcut should cover this. Bot quality is still the most likely thing to need a second pass.
- **Hidden Sluice assumptions.** The global `fallDeathY`, the fracture and salvage sync, and the client's Sluice-only views. Phase 0's unchanged-hash rule is the guard.
