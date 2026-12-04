# Bedlock performance experiments

The original game revision is `3173ace`. Recorded replay and network results include the exact measured revision and device. Test hashes remain under their original acceptance assertions.

## Reference measurements

The original unit suite passed 125 tests and the production build succeeded. The default SwiftShader playtest passed its offline gameplay coverage and exercised the eight-pilot room, then timed out waiting for the multiplayer boost fuel gauge. The measured eight-pilot median frame interval on that software path was 1,550 ms. The accelerated hardware run is tracked separately.

## PERF-001 · Pilot hierarchy traversal

**Rejected and reverted.** Three.js updates each pilot hierarchy before submission. The presentation path also eagerly traversed the hierarchy before trails and nozzles read individual attachments. The hypothesis was that refreshing only each attachment's ancestor chain would preserve transforms and remove the extra traversal.

- Implementation `9083c25`. Removed the eager traversal and shared the matrix update for both sword-trail points. Revert `fc6f682`.
- Intel HD 520, Chromium 159, medium, 960 × 540. Three trials of 180 measured frames. The dense-combat profile attributed 81.4 ms to presentation-side matrix traversal across 210 frames including warmup. The candidate used 4.4 ms. Renderer-side traversal was 218.7 and 215.0 ms respectively.
- Dense-combat P95 intervals were 22.0–29.2 ms before and 21.0–33.0 ms after. Median trial average FPS was 57.5 before and 54.3 after. Wide visibility average CPU frame time fell from a median 6.86 to 5.13 ms. Destruction and max-bot CPU timings moved in the opposite direction.
- All thirteen replay traces matched. The first-trial screenshots of dense combat and destruction matched pixel for pixel. Small screenshot differences in the menu, wide view, and ragdoll fixture were within repeated-reference variation.
- The profile confirms that this removes specific work. The end-to-end dense-combat tails and other scenario regressions could not be ruled out from the noisy trial data. The change was reverted. An interleaved trial on controlled power is a better basis for reconsideration.

## PERF-002A · Shorter cloud distance arithmetic

**Rejected prototype.** The startup cloud generator samples six elliptical lobes for much of the grid. A temporary variant used a square root of a bounded sum of squares in place of `Math.hypot`. Original and variant indices and all vertex attributes matched byte for byte for all 56,544 triangles. On the reference CPU under Node 24.0.1, 30 interleaved trials produced median 155.6 → 124.8 ms and P95 180.2 → 187.8 ms. The candidate kept the repeated silhouette work and had a higher P95. No source change was committed.

## PERF-002B · Shared cloud silhouettes

The same four base silhouettes are sampled for 26 banks. Their grid shape is invariant, while their fray and rim are specific to each bank. The experiment stores the base samples in four local Float64 arrays and retains the same rasterizable vertices, pigments, and indices. Associated commit `cbceb7e`. The arrays are temporary startup data. Byte-equivalence and time are reproducible with `npx tsx scripts/performance/cloud-startup.ts`.

**Accepted.** The final 30-trial interleaved comparison on the i5-6300U under Node 24.0.1 measured median 101.5 → 66.8 ms and P95 119.3 → 84.1 ms, with sample standard deviation 7.6 → 6.4 ms. The indices and every vertex attribute matched all 56,544 original triangles. In three headed Intel HD 520 Chromium 159 trials, cold readiness was 1.72–1.75 seconds and warm readiness was 1.07–1.09 seconds. Reference ranges were 1.85–2.39 and 1.13–1.26 seconds respectively. Menu, dense combat, and visibility gameplay traces matched.

## PERF-003A · Multiple draws for visible cloud banks

Every frame submitted all 56,544 cloud triangles. The candidate conservatively tests each bank against the four screen planes. It combines consecutive visible banks into draws on the original index buffer and retains the authored order for alpha blending. Padding covers the shader's full drift. The authored near and far depth behavior is unchanged. Associated commit `3c47590`.

- Three headed Intel HD 520 Chromium 159 trials at 960 × 540 medium, compared against PERF-002B. Wide visibility fell from 152,841 to 117,935 submitted triangles per frame (−22.8%) and rose from 35.8 to 38.8 draw calls. Dense combat fell from 241,395 to 204,835 triangles (−15.1%) and rose from 81.9 to 84.9 draws.
- Dense-combat P95 frame intervals improved from 24.8–30.1 ms to 21.7–25.5 ms. Mean GPU time ranged from 6.41–6.60 ms before and 6.26–6.52 ms after. Wide-camera GPU time remained within trial variance at 4.71–5.27 ms before and 4.85–4.94 ms after.
- The targeted replays retained identical state and event traces. The dense-combat screenshots matched pixel for pixel. Menu and wide-view final-frame mean absolute RGB differences stayed below 0.00003 out of 255 on the first two paired trials.
- The full comparison exposed a max-speed regression. Median P95 interval rose from 18.0 to 22.9 ms over three trials, even though the scenario submitted fewer triangles. The multiple-draw path was superseded by PERF-003B. A sibling snapshot of the measured output was kept with the experiment artifacts.

## PERF-004 · Static shadow caster lifetime

The sunlight bake uses a duplicate positions-only mesh. Its geometry remained live after the depth texture had been generated. Commit `3be3071` releases the caster mesh, its geometry, and its material after the bake. The depth texture remains available to the same shaders.

- Intel HD 520, Chromium 159, medium. The menu retained exactly one fewer uploaded geometry across trials and 273,888 fewer bytes of scene vertex data. The scene geometry estimate decreased from 11,844,398 to 11,570,510 bytes. The released CPU-side attribute contains 22,824 positions. The uploaded GPU buffer used the same attribute size.
- The shadow map continues to use the same inputs, resolution, and sampling. The destruction, ragdoll, traversal, and dense-combat screenshots from the first combined run match the original reference pixel for pixel. Their state and event traces also match.
- The retained buffer reduction is exact, independent of frame-time variance. The rig and terrain visual paths are unchanged.

## PERF-005 · Entity registry row lookups

The registry tested every participating column for membership, then looked up and copied each component again to build typed query rows. Commit `1fbbc26` uses one value lookup per present component, checks membership explicitly for undefined values, and retains ordered snapshot rows.

- Twelve interleaved 600-tick trials per variant on the i5-6300U under Node 24.0.1 used the same eight-seat saturated match, input decode, and snapshot construction path. Median CPU throughput was 2,056 → 2,160 ticks/s (+5.1%). Sample ranges were 1,439–2,256 and 1,557–2,384 ticks/s. The candidate was faster in eleven of twelve adjacent comparisons.
- Ordered membership and absent versus explicitly undefined values were compared on sparse columns. A unit regression covers explicit undefined members and checks that replacing a component preserves previously captured rows.
- The tight loop also reduces temporary row arrays for matching queries. A failed match can allocate a partially assembled row. Compare sparse populations if future gameplay adds many small intersections. Reproduce the throughput comparison with `npx tsx scripts/performance/registry-query.ts`.

The measurements below record the source campaign at the revisions cited. This branch builds with Rapier’s bundled Wasm and retains its existing WebSocket transport settings.

## PERF-013 · Restore initialized Sluice collision worlds

Compile the arena's terrain shapes and broad phase once per process. Subsequent practice, match, prediction, and ragdoll worlds deserialize that initialized state, then own their collider instances and topology changes. Commit `c7ddfc9`. The shared template retains 862,022 bytes plus 75 collider handles. The first world still builds terrain and captures the template.

- The Cloud Node 24.22.3 probe restored a world in 0.38–0.44 ms after warmup versus 4.62–6.99 ms for rebuilding. The checked-in benchmark interleaves twelve pairs of 40 world creations and frees, including collider lookup. Reproduce with `node --import tsx scripts/performance/stage-template.ts`.
- Six uncapped SwiftShader replays at 384 × 216 medium matched the `c01aff0` actor, fracture, and ordered event hashes. Final RGB pixels matched in all six cases. The fixtures included a collapse and eight simultaneous deaths. The isolated collider test removes terrain from a restored instance and checks the original and a later restore.

## PERF-014 · Build-time Brotli for static assets

The build emits Brotli sidecars for compressible JavaScript, stylesheets, Wasm and GLBs. The bundled Express server negotiates the representation and serves ordinary files for identity and range requests. Wasm retains the MIME type required for streaming compilation. Commit `6b68bbb`.

- Three Chromium 156 benchmark cold loads transferred 3,416,287 resource bytes each, down from 10,006,674 at `c01aff0` (65.9% fewer, 2.93× smaller). The measured Wasm response was 3,082,103 → 1,016,718 bytes and the pilot GLB was 1,935,972 → 737,074 bytes. The probe compared the decoded responses byte for byte and checked HEAD, 304, range, identity and missing-file behavior.
- Compression is done during build. The original assets remain in the output for compatible static hosting and clients that request identity. Startup timing on this local software-rendered run varied with host load.
- Chromium at 640 × 400 low plus seven Colyseus peers passed the full playtest at 120 ms simulated RTT on `6b68bbb`, including both mech roles, shop, respawn and rematch.

## Active-physics and network probes

- In the eight-seat capacity fixture on `c01aff0`, the CPU profile attributed 609 ms of 2,279 ms in `stepMatch` to the character-controller call and 636 ms to shape sweeps. Startup stage construction and snapshot capture were sampled separately.
- The room fixture showed 20,136 provable camera misses in 23,604 sweeps. Querying the Rapier broad phase as an extra test per sweep did not consistently raise capacity. A temporary 4 × 1 × 4 m cell cache bypassed 16,863 of 29,211 ball and capsule casts and 9,432 of 20,616 controller calls across three 900-tick matches plus warmups. The aggregate swept-box probe checked every bypass against Rapier. The warmed paired capacity median rose about 10%, with the prototype invalidating after world steps and using a separate wrapper for the solver. The experiment leaves the production controller unchanged.
- Sharing pre-encoded MessagePack fields reproduced the existing Colyseus bytes in an eight-recipient fixture. Concatenating per-recipient envelopes did not show a repeatable CPU gain. The live campaign keeps the negotiated level-1 WebSocket deflate path.

## PERF-015 · Give prediction ownership of decoded entity state

Prediction installs the incoming entity rows directly. Presentation retains detached projections indexed by ID and original owner, and reuses those indexes during interpolation. Other callers can still restore an independently owned snapshot. Commit `be24f9d`.

- Twelve interleaved batches on Node 24.22.3 measured clone-and-install versus project-and-install at 237 → 72 µs for 32 flights and 990 → 296 µs for 128 flights (3.3× in both cases). The 128-flight projection serialized to 30,531 bytes versus 59,715 bytes for the full rows. These are serialized history sizes before index and JS object overhead.
- A focused regression covers detached flight, field, pad and mirror data, stable draw order and reflection discontinuity. The complete Chromium playtest with seven peers passed at 120 ms RTT. Reproduce the isolated timing with `node --import tsx scripts/performance/entity-receive.ts`.

## PERF-016 · Serialize authoritative snapshots while the tick owns its state

The authoritative room serializes read views synchronously. Retained snapshots still copy mutable state for local play and tests. Commit `8b47646`.

- With 128 flights and eight recipients, median capture fell from 0.927 to 0.228 ms (4.1×) in twelve paired batches. At ordinary eight-seat saturation, capture and Colyseus encoding together took 0.297 → 0.287 ms per snapshot tick. Overall room CPU capacity during encoding was within trial variance.
- Hashes of full Colyseus message bytes matched across three 900-tick rooms plus warmups, and the dense frames matched separately. Reproduce with `node --import tsx scripts/performance/snapshot-transport.ts`.

## PERF-017 · Reuse Rapier's terrain query inputs

Terrain rays and upright ball and capsule sweeps borrow vectors, rotation and cached shape data across synchronous queries. Contacts still come from the same Rapier pipeline. The cache is bounded and result objects retain independent data. The Chromium benchmark includes calls through the new binding. Commits `04bbdec` and `29ea98a`.

- The audit compared 37,827 shape casts, 7,233 ray casts and nine casts with normals with the public Rapier wrappers. It compared hits, misses, colliders, times of impact, witnesses and normals. All matched.
- Across 30 interleaved 900-tick samples per variant, the existing eight-seat fixture rose from 8,199 to 9,592 CPU ticks/s (+17.0%). It includes input decoding and snapshots and excludes browser rendering and transport. Reproduce with `node --import tsx scripts/performance/stage-sweeps.ts`.

## PERF-018 · Reuse the propagated pilot pose at draw time

The runner still propagates its complete living pose before sampling trails and attachments. Scene submission reuses those matrices until the pose or parent changes. Ragdolls and changed parents use regular propagation. Commits `2f86823` and `dc36525`.

- Across twelve batches of 1,800 frames with eight authored pilot hierarchies, median propagation time was 128.9 → 72.5 ms (1.78×). Matrices matched across 120 poses and after moving and resetting the parent. Reproduce with `node --import tsx scripts/performance/pilot-matrices.ts`.
- Menu, dense combat, destruction and simultaneous-death replays matched the state hashes and final pixels in the isolated experiment. Draw and triangle counts also matched.

## Further experiments

- **Rapier SIMD.** Both original parity hashes passed. Five interleaved pairs of the eight-seat fixture measured 6,011 → 5,736 median ticks/s, with overlapping ranges. The browser and server retain the standard Rapier build.
- **Empty terrain cells.** An indexed broad phase can safely screen many queries before entering Wasm. The shared static cache in `perf/terrain-empty` passed targeted parity and measured 8,227 → 8,826 median ticks/s (+7.3%). It falls back after a terrain step. Native input reuse delivered a larger gain and avoids maintaining a second broad phase.
- **Shared animation timelines.** `perf/animation-kernel` matched 159,959 authored samples, including endpoint and reverse samples. Ten quiet interleaved trials over eight blended rigs reduced mixer work from 116.0 to 93.6 ms and mixer plus palette work from 186.3 to 171.4 ms. Each trial sampled 1,200 frames. The campaign keeps the existing mixer.
- **Instanced pilot skinning.** `perf/pilot-skin-atlas` uses a shared bone texture and instanced submissions. Dense combat dropped from 88.4 to 81.5 draws per frame and destruction from 171.2 to 150.5. All four tested gameplay hashes matched. Menu and dense final pixels matched. Destruction and ragdoll pixels differed in local regions, including after preserving opaque material order. The atlas remains experimental.
- **GPU availability.** Chromium 156 on the current Cloud host reported ANGLE SwiftShader. These uncapped software runs exercise compatibility and deterministic presentation. Accelerated throughput and tail latency remain unverified.

The integrated revision `dc36525` passed 135 unit tests, the production build, and the full Chromium playtest with seven Colyseus peers at 120 ms simulated RTT.

The six matching uncapped 384 × 216 medium replays from `c01aff0` and `ad18682` had identical state and event hashes and pixel-identical final frames. Cold resource transfer measured 10,006,674 → 3,417,322 bytes in that comparison.

- **Slot-indexed entity storage.** `perf/ecs-slots` retains the ordered query snapshots while reading component values from slot-indexed arrays. The checked-in parity hashes and 16,000 differential registry operations matched. Across 24 interleaved 1,200-tick samples per variant, median room capacity fell from 8,042 to 7,534 ticks/s.
- **Shared MessagePack blocks.** `perf/snapshot-blocks` combines shared and recipient-specific map entries in the existing Colyseus messages. Both dense fixture bytes and the seeded match wire hash matched. Packing all eight recipients took 698 → 396 µs with 128 launched flights and 31 → 32 µs with zero flights. The branch remains experimental. Reproduce with `node --import tsx scripts/performance/snapshot-blocks.ts` there.

## PERF-019 · Index exact architecture vertices at construction

The arena and setting batches construct each flat triangle normal once, then index vertices by their exact positions, normals, paint, and finish. The index keeps the original triangle order. The vertex buffers use sequential attribute IDs so resource allocation leaves the seeded particle sequence intact. Commits `e6ec85e` and `bbdc5b0`.

- Expansion matched every original attribute byte across both Sluice batches. The batches use 1,188,956 bytes instead of 1,681,152, a 29.3% reduction including the new index buffers. Unique vertex records fell from 38,208 to 25,285. The browser menu's full scene geometry estimate fell by 584,588 bytes.
- Thirty interleaved Node 24.22.3 trials measured median architecture assembly at 35.2 → 30.3 ms. The fixture includes the authored spillgate and procedural geometry. Reproduce with `node --import tsx scripts/performance/architecture-geometry.ts`.
- All six uncapped SwiftShader replays matched `c01aff0` state hashes, ordered event hashes and final pixels. Draw counts and submitted triangles matched. The indexed vertex records reduce buffer writes and storage. Accelerated vertex and frame timings remain open.

## Repeated rematch check

A separate pair at 256 × 144 low used 381 measured frames with rematches at frames 180 and 360 and collection before and after measurement. Compared with `c01aff0`, revision `8eecb2e` matched the trace hash and final pixels. Post-collection V8 heap was 18,885,048 bytes at baseline and 18,964,320 bytes on the campaign. The single pair provides a repeatability check for two rematches. Longer process and GPU memory soaks remain open.

Revision `bbdc5b0` passed all 135 unit tests, the production build, and the full Chromium playtest with seven peers and 120 ms simulated RTT.

## Atlas fidelity and active CPU attribution

In a follow-up at 256 × 144 low, two unminified builds gave Three.js UUID generation its own seeded random stream. The stock and atlas final frames then matched in both destruction and simultaneous deaths, along with state hashes and triangle counts. Draws averaged 171.0 → 150.5 and 161.4 → 140.8. The isolated fidelity check uses `--split-resource-random` on `perf/pilot-skin-atlas` (`dc7de1c`). Use the same flag and revision of the benchmark runner for the stock build. Stack inspection in this diagnostic changes its timing. The atlas is ready for an accelerated comparison once an accelerated renderer is available.

A Node profile of the current campaign attributed 2,138 ms of 8,187 ms sampled within the eight-seat capacity fixture to the Rapier character controller. Taking that call to zero would cap its contribution to a fixture-wide speedup at about 1.35× with other work held fixed. The measured free-space cache recovers part of that cost. Larger room gains require removing work across the simulation and snapshot pipeline.
