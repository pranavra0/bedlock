# Bedlock performance

The reference gameplay revision is `3173ace`. The benchmark build uses Vite production bundling with a dedicated `benchmark` mode. Ordinary production builds omit the benchmark interface. The original deterministic practice and match traces remain in `apps/server/parity.test.ts`.

## Reproduce the measurements

```sh
npm run bench:perf -- --trials=3 --frames=180 --warmup=30 --artifacts=/tmp/bedlock-profile --profile --out=/tmp/bedlock-results.json
npx tsx scripts/performance/compare.ts PERF_BASELINE.json /tmp/bedlock-results.json
npx tsx scripts/performance/cloud-startup.ts
node --import tsx scripts/performance/stage-template.ts
BEDLOCK_PLAYTEST_GPU=hardware npm run test:browser
```

- The default benchmark uses headed Chromium on the machine's accelerated GPU. It records the WebGL renderer string and refuses to treat a software fallback as a hardware run. Use `--software`, `--headless`, or `--cpu=4` for supplementary comparisons. The browser correctness playtest retains its existing default.
- The workstation is an Intel Core i5-6300U with Intel HD Graphics 520, Mesa 25.0.7, 8 GiB system RAM, and a 60 Hz X11 display. The reference uses Playwright Chromium 159 at 960 × 540, device scale 1, medium quality, and no CPU throttle. The machine was on battery and running a desktop session. Compare distributions across trials, particularly for presentation times and long-tail outliers.
- Each trial opens a fresh browser context and measures page readiness and resource requests. A reload measures the warm browser resource path. OS file caches can persist across trials.
- The replay suite drives fixed input frames at 60 simulated frames per second with seeded matches and presentation randomness. Chromium schedules one draw per animation callback. Simulation trajectories stay reproducible when the display misses frames. The reported FPS describes replay wall time. Live eight-player multiplayer uses the normal game loop with seven real protocol clients and a seeded downlink schedule of 60 ms plus variation from −12 to +17 ms. The TCP stream preserves order.
- `--scenes=dense-combat,visibility` limits runs to named replays. Keep the full scenario order for comparisons of screenshot references because the client retains shared renderer resources during each trial. `--frames=5400 --scenes=rematches --no-network` repeats local match setup over a longer session.
- The short reference samples up to the first rematch. For a retained-heap check use `--frames=1080 --scenes=rematches --no-network --retained-heap`. The runner warms the arena and runs a collection before and after the timed segment.
- Add `--trace-state` with `--artifacts` to retain compressed per-tick actor, fracture, and event records for locating a trace divergence.
- `--artifacts` saves final-frame screenshots for visual comparisons outside the timed interval. `--profile` makes a separate first-trial replay pass per scenario and stores Chromium CPU, sampled heap allocation, and V8 GC trace data. The main timing samples use asynchronous GPU timers and avoid synchronous GPU readbacks.
- Replay fixtures trigger destruction and simultaneous deaths through the existing damage APIs. Results contain whole-replay hashes of actor snapshots, fracture state, and ordered captured events. The server parity tests cover full deterministic tick state and combat events independently of renderer instrumentation.

## Metric interpretation

- Frame percentiles use the nearest rank of measured inter-frame intervals. CPU frame time is main-thread time inside the draw path and can include driver stalls. GPU time is from disjoint timer queries when supported. The GPU sample count may be smaller than the frame count.
- CDP main-thread utilization covers the replay segment, including its warmup. Heap values are before and after that segment. Profiled allocations are sampled bytes, including sampled objects that died during the interval. Minor and major GC timings are trace samples from the profiling pass.
- Geometry and texture memory estimates summarize scene buffers and material textures at the end of a segment. Framebuffer bytes assume four color and four depth/stencil bytes per sample. Driver allocations, allocator overhead, and transient resources are outside these estimates.
- Physics query and tick metrics cover instrumented Rapier world, shape, and character-controller calls within client ticks. Snapshot handling includes reconciliation and is also broken out into normal prediction and replay command timings. Network bandwidth counts WebSocket payload bytes in the live window.
- Input latency is the time from the browser key event to completion of the next draw submission. Measuring the physical input and display pipeline calls for external instrumentation. Server tick duration covers the actual room callback and includes snapshot generation and sending on snapshot ticks. The saturated server fixture runs eight seats with input decoding and snapshot construction. Its CPU throughput excludes transport traffic.
- Treat P99.9 for fewer than 1,000 samples as the observed maximum. Obtain longer trials for tail-latency acceptance. A single consistent short run can establish coverage and catch major regressions.

## Reference results

`PERF_BASELINE.json` contains three trials for thirteen deterministic replays and three live multiplayer trials. The intervals below span the three trial results.

| Scenario | Average FPS | P95 frame interval | Mean CPU frame | Mean GPU frame |
| --- | ---: | ---: | ---: | ---: |
| Menu | 59.4–60.3 | 18.3–19.9 ms | 6.25–8.73 ms | 5.65–5.75 ms |
| Practice | 58.1–58.7 | 19.2–23.5 ms | 7.48–7.79 ms | 5.02–6.61 ms |
| Dense combat | 53.8–58.1 | 22.0–29.2 ms | 13.17–14.85 ms | 6.31–7.25 ms |
| Destruction | 59.0–60.0 | 17.9–20.2 ms | 11.98–12.40 ms | 6.50–7.47 ms |
| Simultaneous deaths | 59.0–60.0 | 17.7–20.2 ms | 11.28–11.55 ms | 6.22–7.23 ms |
| Wide visibility | 59.7–60.0 | 18.1–18.7 ms | 6.61–7.06 ms | 4.81–5.13 ms |

Cold readiness took 1.85–2.39 seconds for the uncached 11.0 MB transfer. The live client averaged 53.0–59.6 FPS and received 109.8–111.6 kB/s of payload. The eight-seat server maintained approximately 60 ticks/s with a 3.26–4.57 ms average room callback. Its saturated fixture achieved 1,083–1,739 CPU ticks/s across the three in-process trials.

The reference output was already present from benchmark setup when the final reference run started. The dirty marker reflects that generated output. Benchmark code is recorded at `04a8f31`.

## Practical lower bounds

| Subsystem | Required work | First measurable comparison |
| --- | --- | --- |
| Rendering | Visible fragments, actor deformation, required opaque and ordered transparent submissions. Whole offscreen meshes require no draws. | Compare submitted triangles over the fixed camera path and time the GPU independently of submission. Measure already-batched architecture before trading geometry culling for extra draw calls. |
| Animation | Sample active clips and update the transforms consumed by skinning, IK, attachments, and trails. | Count scene and pre-render hierarchy traversals and test whether one full traversal plus attachment-specific updates produces identical pixels. |
| Physics | Perform the collision queries needed for actor, projectile, and moving terrain contacts at the unchanged 60 Hz tick. | Measure world calls per tick and isolate work done by the separate ragdoll world when it has no bodies. Compare enabled and disabled terrain paths on the same commands. |
| Networking | Convey each authoritative state change and ordered event within the current snapshot schedule, plus input and acknowledgement information. | Compare the encoded wire payload with the changed fields between adjacent snapshots. Model the per-client divergent fields separately from common actors, terrain, and events. |
| Startup | Fetch the assets required for the first interactive state, decode them, and upload the visible resources. | Time resource load, compilation, application readiness, and procedural geometry construction independently. Check whether invariant contour calculations produce identical GPU buffers when shared. |
| Memory | Retain the live game state, fixed history windows, and assets needed by the renderer and audio. | Compare process counts and JS heap across repeated rematches after GC. Measure transient allocations separately from retained objects. |

These are bounds on required work. The hardware-adjusted distance to each bound is still being measured. See `PERF_EXPERIMENTS.md` for results and `PERF_BACKLOG.md` for the next experiments.
