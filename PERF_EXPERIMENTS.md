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

## PERF-003 · Cloud submission by camera visibility

Every frame submitted all 56,544 cloud triangles. The candidate conservatively tests each bank against the four screen planes. It combines consecutive visible banks into draws on the original index buffer and retains the authored order for alpha blending. Padding covers the shader's full drift. The authored near and far depth behavior is unchanged. Associated commit `3c47590`.

- Three headed Intel HD 520 Chromium 159 trials at 960 × 540 medium, compared against PERF-002B. Wide visibility fell from 152,841 to 117,935 submitted triangles per frame (−22.8%) and rose from 35.8 to 38.8 draw calls. Dense combat fell from 241,395 to 204,835 triangles (−15.1%) and rose from 81.9 to 84.9 draws.
- Dense-combat P95 frame intervals improved from 24.8–30.1 ms to 21.7–25.5 ms. Mean GPU time ranged from 6.41–6.60 ms before and 6.26–6.52 ms after. Wide-camera GPU time remained within trial variance at 4.71–5.27 ms before and 4.85–4.94 ms after.
- The targeted replays retained identical state and event traces. The dense-combat screenshots matched pixel for pixel. Menu and wide-view final-frame mean absolute RGB differences stayed below 0.00003 out of 255 on the first two paired trials.
- The path exchanges a few submissions for substantially less geometry work. The results support the change on the test iGPU. Broader device coverage and a GPU-limited high-quality run remain open.
