# Movement feel on yos

The ordinary pilot uses gravity 25 u/s² and jet acceleration 54 u/s². Jump height stays at 49/24 units: launch speed is derived from gravity, giving roughly 0.8 seconds of airtime instead of 1.17 seconds. Wall kicks retain their authored height too. Fuel, controls, combat commitments, hangs, heavy charge, rigs and patch caps are unchanged.

## What caused the float

The old level-flight vector supplied about 11.25 u/s² of upward acceleration against gravity 12. Small camera pitch changes therefore accumulated into climbing or falling velocity. Releasing directional input changed to a different altitude model, whose level-pitch bias climbed at 2.6 u/s. Unpowered horizontal momentum had no aerodynamic resistance. Raising gravity alone would have made level jet flight sink and broken traversal routes.

## Propulsion and resistance

Powered flight now asks for a climb rate. A 0.12-radian dead zone around level aim means an ordinary aiming correction holds altitude. Beyond it, pitch smoothly requests up to 18 u/s of climb or descent. The response is 3.5 per second; it applies bounded acceleration, never a velocity assignment. Arresting a steep fall takes time and distance. Releasing directional input uses the same climb model while braking horizontally. A grounded ignition uses the existing Launch state to establish lift before settling to level flight; releasing power cancels that launch. Its state already travels in movement snapshots. Jumps still provide the more forceful takeoff. Ordinary pilot flight has no absolute world-height climb taper: the former 49–73 unit taper prevented normal ascent on elevated Paradiso routes. The same control response applies above every map.

Jets spend their acceleration budget countering gravity and changing vertical speed. The remaining vector budget drives horizontal movement. A falling or heavy pilot has less forward authority while catching itself. Thrust improves that recovery and acceleration. Weight keeps its mass, launch resistance and propulsion/turn penalties. Lift extends powered airtime and Turn improves steering through the existing rig-specific patch pipeline; Stride retains its running, sliding and ground-dash advantages.

Ordinary airborne horizontal velocity has quadratic drag (coefficient 0.008); vertical motion remains ballistic under gravity. Air steering acceleration falls from 15 to 10. Powered braking and the existing slow/fast steering distinction remain. New dash and external impulses are applied after resistance, preserving their immediate release. Kite uses its own glide resistance while gliding. Authored launch carry excludes ordinary drag and speed clipping so cannon trajectories still reach their destinations under the new gravity. Ramp thrust and speed compensate for stronger gravity (48 acceleration / 34 planar speed; Keel 60 / 38). Thrust patches also scale standard ramp speed.

Kite still glides without hovering, Anchor still hovers for free with stronger braking and stores speed, Comet still bursts with wide turns, Tether still swings, and Keel still favors ground speed and ramps. Their absolute jet accelerations were compensated individually. The Titan explicitly retains its prior jet model, gravity and resistance.

## Presentation

Body banking and pitch read changing velocity, so turns lean into the applied acceleration and reversals brace against braking. Exhaust length and the local jet roar read propulsion load, including the work of countering gravity. Landing compression is stronger and scales with descent speed. These are presentation caches; no new replicated state is needed.

## Experiments and validation

Run `npx tsx scripts/movement-feel.ts` for reproducible stock and upgraded probes at gravity 22, 25 and 28 with compensated jet acceleration (gravity + 29). They exercise level flight, climbing, power cut and reversal without opponents. With gravity 25, after one second stock speed is about 27.4 u/s and four Lift/Thrust/Turn patches reach 32.4 u/s, with zero level drift. The upgraded build reverses sooner and retains more of its tank. The 22–28 candidates maintain powered traversal; 25 gives a sharper ballistic arc without choosing the fastest fall of the range. Run `npx tsx scripts/movement-playtest.ts` for rendered stock/upgraded passes through climbing, turning, reversal and a power-off landing at all three gravities. Add `all` after the output directory to render stock and upgraded pilots at the selected gravity 25 on Sluice, Dunes, Movement Lab and Paradiso (for example, `npx tsx scripts/movement-playtest.ts /tmp/bedlock-all-maps all`). It saves screenshots and actor readings to `/tmp/bedlock-movement-passes` by default. These are scripted physical measurements and visual checks, not a substitute for human assessment of tactile feel.

`movement/feel.test.ts` covers level aim tolerance, ballistic fall and drag, finite fall arrest and snapshot replay, an unfamiliar motor profile, rig hover differences, and physical patch advantages. Existing terrain tests cover ramp launches, Sluice crossings and every Paradiso island cannon destination. Combat burst tests still require full instantaneous dash velocity; lunge tests account for resistance on carried velocity.

Validation: the unit suite and production build pass. The browser smoke run exercised local traversal and online combat/respawn, then failed its existing draw-count assertion (435 versus a limit of 330); the unchanged branch head reproduced the same 435-call failure. The limit was not loosened.

`movement/maps.test.ts` uses every registered map to check powered takeoff from its actual practice spawn, climbing at world height 120 with every rig, upgraded propulsion and tank capacity, and matching practice, authoritative match and prediction replay. All modes use the same content profile; practice sliders remain explicit tuning overrides.
