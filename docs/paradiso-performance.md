# Paradiso performance

Keep movement, hits, bot decisions and replay at 60 ticks per second. A display frame at 60 Hz has 16.67 ms. At 30 Hz it has 33.33 ms and normally contains **two** simulation steps. On the client, simulation, presentation, WebGL submission and browser work compete for main-thread time. GPU execution overlaps them until a queue fills. Adding GPU time to CPU time double-counts overlap. A long render call can also mean the CPU is waiting for the GPU.

## Reproduce

```sh
node --import tsx scripts/performance/island-ticks.ts
npm run bench:perf -- --map paradiso --quality high --width 1280 --trials 3 --frames 600 --warmup 120 --out /tmp/island.json
```

The first command runs eight Hard bots through a seeded round, including the final. The digest covers pilot positions and health every tick. It excludes other state and events. Timing excludes hashing and snapshot transport.

The browser benchmark runs a local fight with seven bots and an aerial view with spread spawns. It advances one tick per requested frame. This makes work comparable but misses real-time catch-up. The live room uses a browser plus seven peers with simulated downlink delay. The separate server capacity samples include snapshot construction. Use `--no-network` to skip the live room. Use `--profile --artifacts /tmp/profiles` for traces. Compare like-for-like runs with `npx tsx scripts/performance/compare.ts before.json after.json`. Inspect the first measured frame's draw groups under `resources.firstFrameBatches` and check the whole run for spikes.

Paradiso and its benchmark default to High. Keep the original pixel ratio, MSAA, lighting, shadows, grass density, pilot outlines and animated pickups. The optional `?quality=low` skips individual garment outlines and keeps badges and landing rings for distant rigs while reducing animated pickup detail. Only compare results within one setting.

## Follow-up work in priority order

1. **Measure actual frame delivery on the slowest supported hardware.** Record a five-minute round on integrated graphics at 720p and 1080p, including a crowded spawn, fast turns, overlapping field effects, a mass death, final transition and rematch. Track p50, p95, p99, frames over 33 and 50 ms, input-to-submission delay, ticks per frame and retained memory. Use 60 fps as the target and 30 fps as a low-end fallback. Establish a hardware floor before promising either. Repeat with fixed resolution at half width and height. A large improvement points to pixel shading or bandwidth. Flat timing points toward CPU, geometry or fixed-cost passes.
2. **Reduce island geometry in wide views.** Low groups static parts in 48-unit cells. High retains the original single batch because partitioning increased draw calls and changed the seeded presentation. Split oversized landforms into independently culled patches. Batch cells with multi-draw where available. Test conservative occlusion against large opaque terrain, invalidating visibility on destruction and camera cuts. Keep collision, route graphs, destructible state and sight lines unchanged. Inspect seams from above and during boosts.
3. **Bound pilot cost by screen size.** At distance, seven full bodies and rifles alone submitted about 106k triangles overhead. Batch identical material passes and share posed vertex data between fill and ink passes where the GPU supports it. Keep aim, attack poses, team colors and hit feedback legible. Skip secondary cloth and IK offscreen while continuing timers, projectile origins and gameplay. Test scope zoom, spectating and fast re-entry.
4. **Separate simulation spikes from rendering.** Trace the slowest ticks by tick number, phase, navigation requests, physics queries and allocation. Check first-use compilation, bot replans, course creation and snapshot bursts separately. Precompute immutable map data and warm expensive paths before the countdown. If local simulation still crowds out input, prototype a dedicated worker owning the fixed clock and Rapier world with tick-stamped inputs and double-buffered presentation snapshots. Measure transfer time and input latency before adopting it.
5. **Budget effects and transport under stress.** Pool visual particles, tighten transparent geometry around painted areas and batch repeated props by spatial cell. Preserve hazard boundaries and telegraphs. For online play measure per-client bytes, decode time and replay depth during loot spills. Only introduce deltas or interest filtering with full join and recovery snapshots and a test for every entity that can affect prediction.

## Measurements from this change

One paired Node run on the same host, seed 147, eight Hard bots, 18,000 live ticks. Both versions ran concurrently with other benchmark work, so timings are indicative. Positions and health hashed identically through the final. The maximum got worse and the optimized p99 still exceeded one frame. The next investigation should log the tick and phase of transitions and cold spikes.

| Live tick, ms | Before | After |
| --- | ---: | ---: |
| Median | 4.42 | 4.07 |
| Mean | 6.07 | 5.05 |
| p95 | 16.07 | 11.25 |
| p99 | 27.08 | 18.79 |
| Maximum | 480 | 532 |

### Default High

Chromium SwiftShader at 800 × 450, two warm-up frames and five measured frames per scene. The grass shader uses horizontal distance to discard blades at the edge of its reach. Testing the nearest point on each tile against the same radius avoids submitting entirely invisible tiles. No change to visible density, draw distance or shader quality.

| Scene | Mean calls before | After | Mean triangles before | After | Different pixels in last frame |
| --- | ---: | ---: | ---: | ---: | ---: |
| Battle | 376 | 345 | 1,005,661 | 763,801 | 0 of 360,000 |
| Overlook | 575 | 494 | 1,235,520 | 629,826 | 11 of 360,000 |

Both gameplay traces matched. Short software-rendered runs showed no reliable FPS increase. Triangle counts measure submitted geometry, not fragment cost, frame delivery or input latency.

### Optional Low

Browser replay used Chromium SwiftShader, Low, a 640 × 360 viewport, 4 warm-up and 12 measured frames per scene. These counts measure submitted work. The short replay covers the start of the fight and the first ability cast. It cannot establish sustained frame pacing or a hardware FPS floor.

| Scene | Mean calls before | After | Mean triangles before | After |
| --- | ---: | ---: | ---: | ---: |
| Battle | 311 | 180 | 688,337 | 448,075 |
| Overlook | 576 | 402 | 730,775 | 473,566 |

The first measured battle frame originally sent 89k grass triangles after architecture partitioning. Testing tile distance before submission reduced that to 6.6k. The same check removed all 183k grass triangles from the first overhead frame. The shader already hid those blades. The reduced rig and outfit detail does change the image. Compare at the pickup range boundaries and during zoom before setting visual budgets.

### Bot navigation follow-up

Bot rounds now build the route graph in `beginRound`. The Node benchmark prints this setup time separately. Fixture links use nearby terrain grid cells. Bot searches use an X-sorted index per graph and preserve graph order for ties. A direct check of 200 seeded node pairs, with every third start raised 10 units, returned identical routes. Two timed batches per version averaged 419 ms before and 346 ms after.

In separate Node CPU profiles of seed 147, the worst live tick fell from 338 to 57 ms. Round setup took 292 ms after the change, so loading still pays for graph construction. The position and health digests matched through the final. Mean live tick time rose from 3.23 to 3.62 ms and p99 from 9.36 to 10.10 ms. Other checks ran concurrently, so these runs do not establish a sustained simulation speedup. Browser frame delivery remains unmeasured.

### Larger Paradiso matches

Solo supports up to 23 bots plus the player. The default stays at seven bots. For an experimental online room, start the server with `BEDLOCK_MAX_PLAYERS=16 npm run server` or use 24. The server defaults to the original eight seats and caps expansion at each map's authored starts. Use matching client and server builds. Only Paradiso has extra starts.

The island benchmark accepts a total bot count and an optional tick limit. Omit the limit to include the final.

```sh
node --import tsx scripts/performance/island-ticks.ts 16 1800
node --import tsx scripts/performance/island-ticks.ts 24 1800
```

One Node run per size, first 30 seconds of live simulation, Hard bots, seed 147. These timings exclude snapshots and rendering.

| Bots | Mean ms | p95 ms | p99 ms | Ticks over 16.67 ms |
| ---: | ---: | ---: | ---: | ---: |
| 16 | 5.67 | 8.96 | 12.05 | 4 / 1,800 |
| 24 | 8.94 | 13.95 | 19.07 | 36 / 1,800 |

An earlier paired 24-bot CPU profile used the same provisional starts and planning schedule on both sides. Rejecting separated projectile and ray bounds before Rapier, selecting the best contact in one pass and skipping sight checks for unusable loot reduced mean tick time from 11.26 to 9.80 ms. Over-budget ticks fell from 178 to 100. The position and health digest matched. The table uses revised starts and spreads the first plan after a reset over nine ticks in matches above eight pilots, so its replay differs. Bot commands and physics still run at 60 Hz.

A Chromium smoke test showed 23 bots on the scoreboard. In a separate local server check, 24 SDK clients joined, voted ready and received live snapshots. Sustained online combat, bandwidth and hardware frame pacing at these sizes remain unmeasured.
