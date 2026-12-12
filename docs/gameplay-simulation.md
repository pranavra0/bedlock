# Gameplay simulation

Practice, local matches, authoritative rooms and client replay use the shared 60 Hz combat tick. Match rules prepare commands, supply drops, terrain changes and bot decisions around that tick. The client renders views of the simulated state.

The game this simulates is described in `BEDLOCK_SIDEARMS_CORE_SPEC.md`: two weapon slots with magazines, a blade, a gunbot that either fires the selected weapon or performs one ability, and a free-for-all scramble that ends in a final drawn from several (docs/match-flow-plan.md).

## Entities and components

`packages/shared/ecs/world.ts` owns entity membership and typed component columns. An entity ID is a string. A component token is a unique symbol with an associated TypeScript type. `query(transform, motion, body)` returns typed rows in ID order, even when factories run in a different order. A query captures membership at entry. Its values are mutable for that phase, and later queries see additions and removals.

Character factories register a tuned Rapier motor and separate look, life, weapon, melee, defense and loadout data. The `Pilot` handle exposes those same component values to AI, input and presentation. Pilot dash, sweeping strike, aimed pounce, grip and damage energy are separate actor capabilities. `installTitanActions` installs the Titan's Smash, Pounce and Roar meter on the transformed operator. Grip is a relationship: the holder carries `grip` and the target carries `held`, and `carryHeld` validates both sides every tick. A released target carries `thrown` until it settles. Practice targets have their own movement driver, with the shared physical and damage capabilities. Pickups, supply capsules and deliveries have their own IDs and components in the match's combat registry. Match pilots also carry the `armor` component (`packages/shared/combat/armor.ts`).

A projectile owns its transform, velocity, swept collision shape and any optional effects. Launch origin identifies the object in presentation. Damage credit changes when a blade bats the flight. Lifecycle ownership determines what is removed on disconnect or mode reset. Death clears a pilot's attached effects and placed surfaces, while launched flights can finish. Round transitions also remove flights and match pickups.

Rapier terrain, the game clock, rules and the event stream are world resources. Rapier shapes and character motor bindings stay in the simulation process. Rendering, audio and HUD read projections.

## Tick phases

`stepCombat` in `packages/shared/combat/world.ts`:

1. The match updates terrain and round state, prepares supplies and decodes each seat's input. On an elimination deadline it resolves the completed prior tick before accepting another action. Practice queues input directly, and prediction restores the acknowledged state before replay.
2. Sample live force fields against pre-motion poses. Prepare action commitments and move each actor using its motor. Record pre-motion actor positions for relative sweeps. The Titan runs through its local adapter in `movement/titan-motor.ts`: `stepThrownMotor` bounces a thrown pilot, and held pilots skip their own movement. After every actor has moved, `carryHeld` places held bodies in the Titan's hands. A Pounce aims along `titanView`, the shared mirror of the Titan camera, so the server and the client agree on the landing point. The plunge motor (Meteor) records descent speed before resolving ground contact. Redirect surfaces can cancel charge or plunge before landing impacts are collected.
3. Collect ordinary melee, sweeping strikes, pounce grabs and thrown-body contacts from the completed movement pass before resolving any of them. Confirmed melee and ability hit events capture source and target positions at the damage boundary, before queued impulses are flushed, so clients can place impact effects at contact while the actors keep moving. Melee uses seat order rotated by the tick, and pounce and thrown contacts sort by swept contact time and entity ID. Prediction skips grabs and thrown damage; the server owns them. Parrying a sweeping strike cancels its future samples. The contacts already collected on that tick still resolve. Finish landing payloads after those contacts, then resolve weapons, gunbot commands, reloads and slot changes. Advance gunbots after every pilot has resolved.
4. Apply queued spatial impulses as one vector per body. Advance free bodies and swept flights, then flush any remaining queued impulses against the same per-tick response budget. Terrain limits flight travel and bounce or redirection ends the segment. Normal casts can launch a flight in the current tick. New fields enter the next force sample.
5. Clear expired entities and surface cooldowns. The match records pose history for hitscan rewind, collects field loot and resolves the round or boss outcome after the whole tick.

## Pilot weapons

Content lives in `packages/content/weapons/pilot.ts`. The roster is the pistol, SMG, shotgun, sniper and rocket launcher. Every bullet weapon fires bolts (`boltFlight`): sword-deflectable piercing flights with headshots and distance falloff. The launcher fires `launcherFlight`. On the server, a fresh flight immediately sweeps `policy.latency` ticks of catch-up against rewound pilot poses, so a lead that was correct on the shooter's screen lands. The catch-up is clamped to `MAX_REWIND_TICKS` and is zero for prediction and practice.

A pilot carries up to `weaponSlots` (2) weapons in `weaponControl.arsenal` (`packages/shared/combat/pilot.ts`). Each `WeaponSlot` holds its loaded `ammo`, spare `reserve` rounds and a running `reloadAt` tick. Content `reserve` counts spare magazines and `freshSlot` converts it to rounds. The pistol's reserve is unlimited: its slot keeps `reserve` at zero and `unlimitedReserve` reports it. Every pilot spawns with the pistol alone.

`resolvePilotCombat` in `weapons.ts` runs in this order each tick:

- A finished reload moves rounds from reserve into the magazine.
- Slot selection (`selectSlot`, keys 1 and 2) or cycling (`cycleWeapon`, X or the wheel) switches weapons and starts `weaponSwitchSeconds` of switch time.
- `dropWeapon` (G) drops the selected weapon through `policy.dropWeapon`, unless it is the last one carried.
- R reloads, and an empty magazine reloads on its own.
- Firing spends one round.

**Weapon forms** (docs/match-flow-plan.md §4). Drone patches grow the held gun: `formOf` gives Form 2 at 3 Drone and Form 3 at 6, and `weaponForms` overrides the weapon's stats and flight at each form (Twin and Ricochet pistol, Hose and Juggle SMG, Double-kick and Slug shotgun, Pin and Rail sniper, Cluster and Salvo launcher). `currentWeapon` and `formedWeapon` return the formed weapon, and a slot found a form ahead (`WeaponSlot.form`) keeps at least that form. A form's `pierce.effect` is applied on the server by `gunHit` (`combat/gun-hits.ts`): a hang on an airborne pilot, a launch like a heavy, or a headshot that plucks a patch; any gun hit on a hanging pilot refreshes the hang. Launches and plucks go through the `knocked` policy, so guns spill patches like the blade, and a rocket's direct hit knocks patches too. Each weapon's `mass` adds to the pilot's body mass while carried (`carriedMass`, read by `patchedMovement`), and `recoilThroughRig` lets Comet recharge its burst and Anchor bank the kick as stored speed. Picking up a weapon already carried refills it and adds `sameWeaponDrone` Drone.

A grounded slide (`movement.grounded && movement.sliding`) fires without spending rounds while the magazine holds any. It also cancels a running reload. Fire and reload are refused while the gunbot is not docked (`canShoot`).

Whether a pilot may fire, dash or thrust is decided by `actionPolicy` in `packages/shared/combat/action-policy.ts`, one place for every blade, parry and launch interaction. Firing is blocked during a parry, a heavy's preparation or commitment, and a live heavy swing. Light swings, lunges and ADS leave the gun free. The shotgun fires a fixed pattern: a center pellet with alternating inner and outer rings, turned by the seeded spread. It holds two shells; each pellet shoves its target along the shot, tilted up by `pushLift`, and a weapon's `kick` shoves the shooter back along the aim. `muzzleObstruction` tells the HUD when cover sits between the shoulder gunbot and the crosshair.

The launcher rocket flies at 52 u/s. Its blast (radius 8.5) scales impulse up for a direct hit (`directImpulse`) and down for the shooter's own rocket jump (`selfImpulse`). The `area` event flags `direct` hits and `airshot`s, which are direct hits on an airborne pilot.

## Gunbot

Every pilot owns one gunbot, created in `spawnPilot` by `installDrone` (`packages/shared/combat/drone.ts`). The pilot holds its `droneControl` state, and a separate registry entity (`droneId(pilot)`) carries the transform, body, vitals and sword response. Tuning lives in `packages/content/drone/gunbot.ts`.

Docked on the shoulder, the gunbot fires the selected weapon. E (`deployPressed`) sends it to perform the equipped ability (`abilities.equipped`). Every ability becomes its form on the press, with no travel phase. A second press recalls it early, pops a Wild Goose, and is ignored during a Boombox blast. With no ability equipped the press is refused and recorded as a rejection. The phases are `docked`, `deployed`, `recalling` and `rebooting`. The pilot can't fire or reload in any phase but `docked`. A deployed gunbot has 45 health and mass 0.6. Blades, blasts and fields push it, unless it is part of a form (inside a ball, rolling as a wheel, or blasting). At zero health it reboots on the dock for 6 s. The equipped ability survives the reboot. Death resets the gunbot.

Abilities are copy abilities with charges (docs/city-trial-spec.md §5). `abilities.charges` counts the casts left. A cast spends one when it starts, and the last cast unequips the ability while the gunbot is still out performing it. `equipAbility` sets the ability and its charges together. Practice sets `endless`, which refills a spent charge.

The six abilities live in `packages/content/abilities/pilot.ts`. Each is selected by its `kind`, so a new ID with an existing kind needs no new code:

| Ability | Kind | Charges | What the gunbot does |
| --- | --- | --- | --- |
| Dodgeball | `projectile` | 2 | Rides a bouncing ball placed by a clearance search. The ball launches enemies on contact. |
| Meteor | `plunge` | 3 | Stays where it was cast while the pilot dives to the camera's aim point and lands a slam and forward wave. |
| Twister | `vortex` | 2 | Thrown like a boomerang. It decelerates over `out`, then homes back to the chest. It carries a `radialForce` with a `vortex`, a funnel that swirls, lifts and carries anything with a body (pilots, gunbots, props) along its own velocity. Its thrower and the thrower's gunbot are spared. It grinds damage every `rehit` and bats loose loot. |
| Big Wheel | `roll` | 1 | The pilot rides the gunbot as a wheel for `duration`. `stepMovement` gets the `roll` option: forward-only steering, slope gravity, S brakes, no crouch or boost, and walls bounce while ramps don't. `wheel.ts` sweeps the wheel's travel against bodies and rams them, with damage growing with speed. E bails out. |
| Wild Goose | `guided` | 1 | The pilot's body stands idle while the goose cruises forward and steers toward the camera aim. Hold W to accelerate and release it to return to cruise for tighter turns. It pops into a `blast` on terrain, near a hostile in clear sight, out of bounds, on timeout or on E. |
| Boombox | `shout` | 3 | A cone `spatialImpulse` in front of the pilot that damages and launches. Each spent charge in the set is louder by `crescendo`. |

Placed forms (ball, vortex) are server-side spatial entities keyed `'drone'` and replicate through the entity stream. Snapshots carry `ArenaState.drone`, so prediction replays the throw, roll, flight and recall. Rams, Twister grinding, Goose blasts and Boombox damage are server-only.

Abilities enter a round in two ways. `placeStartingAbilities` stands `startingAbilities` different abilities at supply sites when the round starts. After that, capsules roll for them (`supplyEquipmentChance`, `supplyAbilityShare`). A drop carries its remaining charges. Picking up the ability you carry tops up its charges. Picking up a different one swaps it in only while the gunbot is docked, and the old one drops with its charges.

## Blade

The blade has a light tap, a heavy hold and a parry. `swordTuning`, `swordLungeTuning` and `swordMomentum` hold the values.

- **Blade volume.** `swordVolume` authors the hit volume in front of the chest: reach, edge radius, half width and half height (taller in the air). `collectMelee` samples the relative motion of attacker and target between their start and end poses, so a fast pass cannot skip through. Cover must be clear from the chest to the contact. Flights are tested along their next step.
- **Lunge.** A light tap never lunges when an enemy will be inside reach by the time the light lands. Otherwise the closest-aligned enemy chest in a 22° camera cone within 8 units (plus 4 while moving forward) is the target, and ties go to the lower ID. The lunge ignites in place, then travels at 27 u/s toward a led target point, turning toward it for its guided portion, and stops 1.6 units short. The motor clips it against cover. A lunge that connects with nothing locks the blade and dash for 0.35 s.
- **Heavy.** Holding the blade prepares a heavy. It telegraphs at `heavyCue` (attack `heavy`), commits at `heavyCommit` (attack `commit`) and can strike at `heavyWindup`. Holding past that point spends thrust fuel every tick and adds forward travel to the swing in proportion to the fuel spent. Release the blade to strike, or keep holding until fuel runs out and the swing fires automatically. Before the commit, a dash feints: it cancels the heavy, spends the dash and locks the blade for `feintLock`, telegraphing `feint`. After the commit the heavy is locked in and dash and parry are refused. A light hit cancels a heavy still in preparation. A confirmed heavy hit plants the attacker immediately and removes the remaining swing travel; contacts already collected on that tick still resolve. A heavy launches along the aim, clamped to a cone around the horizontal. A heavy aimed more than `pilotSpike.pitch` below horizontal at an airborne pilot is a spike (see Air melee).
- **Parry.** A 45-tick melee guard can return a deflectable projectile in its opening 12 ticks, including a bolt that arrived through hitscan catch-up. A press waits up to `parryTuning.buffer` for a brief cooldown or action lock to clear. Success sharply slows the attacker, returns its closing speed as a shove and gives the defender that speed to spend on a heavy, lunge or dash. The attacker is locked out and exposed to a guaranteed punish for 2.75 s; the defender can strike after 3 ticks. A miss has a 5 s cooldown from press and 60 ticks of exposure after the guard, during which a light can launch.
- **Whiff.** A heavy or lunge that strikes nothing telegraphs `whiff` and starts the whiff carry (see Air duel).

### Air duel

`packages/shared/combat/air-duel.ts` holds the state in `Defense` (`stored`, `carryUntil`), so snapshots and replay carry it. Tuning is `heavyCharge`, `whiffCarry` and `parryTuning` in `packages/content/combat/pilot.ts`.

- **Heavy charge.** The airborne tell retains 75% of planar entry speed. Letting go early carries that arc through the heavy. Holding through the tell progressively brakes, banks the planar speed it sheds and settles vertical motion into a brief float. A full charge adds a short leap even from a slow entry. The release sends that banked speed down the chosen line. Holding past the active threshold spends fuel for extra travel.
- **Stored speed.** A parry or Anchor hover brake holds speed for the next dash, lunge or heavy. A heavy or its dash feint spends the larger of that hold and its own charge. The action counts existing forward carry toward the held speed. An ordinary light leaves the hold available.
- **Whiff carry.** A missed heavy or lunge carries speed through the return. The turn multiplier is 1.8× for 0.4 s. The existing dash and blade recovery still apply.
- **Look-back camera.** Presentation only (`apps/client/look-back.ts`): when the local pilot at speed passes within a few units of an opponent, the view yaws partway toward it for 0.6 s. The aim does not move.

### Air melee

`packages/shared/combat/air-melee.ts` holds the state, all of it in `Defense` so snapshots and replay carry it. Tuning is `pilotHang`, `pilotSpike` and `pilotKnockdown`.

- **Light reaction.** A light on an airborne pilot starts or refreshes a hang for 0.55 s, capped at 1.7 s per exchange. Each hit lifts both airborne pilots to at least 1.8 u/s, brakes horizontal speed toward a 2.5 u/s drift, and settles vertical speed with gravity off. Controls stay live. After the cap, a new exchange needs 0.6 s of rest or a landing.
- **Air combat fuel.** Each hang refresh gives 6% of fuel capacity to each pilot who enters the hang. Other confirmed blade hits, melee parries and returns of hostile projectiles give the airborne pilot who made the play 6% of its base tank, at most once every 1.1 s. Pellet returns and neutral flights give no fuel.
- **Spike and knockdown.** A spike drives the victim along the aim at `pilotSpike.push` and marks `spikeUntil` (telegraph `spike`). Landing inside it knocks the pilot down (telegraph `knockdown`): no blade, jets, parry or fire, and no movement. After `getUp` a dash stands it early along WASD at the normal fuel cost. Hits don't extend a knockdown. A dash before landing (the tech) clears the spike.
- **Tech.** A launched pilot telegraphs `tech` on the tick the launch dash opens (`pilotLaunch.dashAfter`). The opening tick is set with the reaction and survives snapshots and changes in mass. Tech clears the steering restriction and preserves repeat-launch resistance.

At the first active tick, the sword samples velocity along its locked lunge direction. The sample maps 4 to 24 units/s of approach to a bonus fraction from zero to one. At full bonus, light gains 25% lunge displacement and 35% outgoing impulse, and heavy gains 40% displacement and 50% impulse. Snapshots carry the fraction in the swing after activation.

The sword sweeps terrain, combat hurtboxes and bodies with the `swordResponse` component. Body membership and geometry are captured before any melee resolves. If two pilots hit the same body that tick, the first in the rotating melee initiative supplies the response. The rocket and Dodgeball install the flight response in their content. A deflection heads toward the point under the batter's crosshair, gains 10% speed and keeps the remaining range, lifetime, payload, creator and lifecycle owner, while damage credit moves to the striker. A flight can be redirected at most twice.

## Pilot movement inputs

With no dedicated dash bind, tap Shift to dash, or hold it for 180 ms (`shiftHoldThresholdMs` in `apps/client/input.ts`) to engage sustained jet thrust. Releasing after thrust engages does not dash. With a dash bind assigned in Input settings, Shift engages thrust immediately and never dashes, and the bound key dashes. The bind is unbound by default. WASD supplies the camera-relative dash heading. Grounded headings follow the terrain tangent.

Dash content is in `packages/content/combat/pilot.ts`: a 19 units/s burst for 16% of base fuel capacity, rearming after nine ticks, retaining 25% of opposing speed. A press buffers briefly through a short action lock or rearm edge and keeps the heading chosen when pressed. Dashing out of the second half of a launch recovery costs 1.25× fuel. Light swings allow jet, slides and dash. Heavies and parries scale jet thrust and lateral control through `pilotAttackMovement` rather than blocking it.

Flight (`pilotMovement.rocket`) is continuous thrust that turns sharply at low speed and slowly near top speed (`airTurnRate`, `fastTurnRate`, `fastLateral`). Thrust against the current velocity brakes harder (`brake`). Powered altitude uses a bounded climb-rate response with a level-aim dead zone. Holding the jet with no direction brakes horizontally while using the same climb-rate control. Ordinary airborne movement has horizontal air resistance; authored launch carry and active glides use their own policies. See `movement-feel.md` for the force budget and traversal compensation. Fuel waits `refuelDelay` before refilling, faster on the ground. The Titan overrides these for its heavier feel.

A runner just below slide entry speed keeps accelerating if the player crouches early while steering along their line. The slide carves tighter on banks, brakes when steered against its travel, and adds a little lift when the player jumps off an uphill bank. A glancing wall kick keeps along-wall speed and takes a flatter exit. A slow wall kick gives more height.

## Rigs

A rig is a flight capability installed on the pilot (docs/city-trial-spec.md, C2). Content is in `packages/content/rigs/pilot.ts`. The state is `Pilot.rig` (`packages/shared/combat/rig.ts`), carried by `ArenaState.rig` for prediction and by `PilotViewState.rig` and `tether` for remote views. Pilots without a rig use standard flight.

- **Tuning.** `rigMovement(rig, base)` merges the rig's `rocket` and `ground` (running and sliding) overrides into the motor profile and returns the same object every call. `applyRoleProfile` installs it, and `setMovementProfile` keeps the motor's state when only tuning changes (same body). `dashTuning` merges the rig's `dash` overrides into `pilotDash`. A grounded dash adds `groundSpeed` and costs `groundFuel` of the usual fuel. The motor reads three new flight fields: `hover` (off: boost with no direction pushes along the facing), `hoverBias` (climb at level pitch) and `hoverFuel` (hover fuel share).
- **Kite.** No hover and weaker jets. Off the jets at `glide.minimumSpeed` or more, the motor glides (`glideInAir`): WASD turns the velocity without bleeding it, gravity is light and falling speed turns into forward speed. Pitching below `divePitch` dives at full gravity. A light reaction and glide can be active together.
- **Anchor.** Hover holds altitude through a pitch deadzone (`hoverDeadzone`), stops dead and burns no fuel. Braking into it holds a share of the speed it removes (`hoverHold`) for the next dash, heavy or lunge. Heavy preparation keeps that hold alive to its release. Fuel refills only off the jets, so the tank is a budget of short, quick darts, a hard brake and a low top speed (which also caps how far a launch throws it).
- **Comet.** The dash is a burst from `burst.minimumSpeed` to `maximumSpeed` by `burstCharge`, which refills over `burst.charge` seconds. Wide turns and a high top speed.
- **Tether.** Press and hold grapple (V by default) to hook a visible terrain point. The HUD and the grapple use the same terrain query. Direct aim wins, followed by the smallest assisted angle. The motor reels with bounded acceleration and preserves sideways velocity. Let go to add a capped kick based on swing speed. Obstruction, arrival, timeout or an interrupted action drops the line. Dash still works while hooked. The line and grapple rearm tick travel in the rig snapshot.
- **Keel.** Lives on the ground: a fast run, low slide friction, slides that start downhill sooner, and a ground dash that is faster and cheaper than its air dash. Its jets are weak with a small tank that refills fast on the ground, and ramps push harder than its jets, so it climbs by ramps and wall kicks. Its mechanic is `skate`: grounded and standing, faster than `runSpeed` with WASD along the run, the motor keeps the speed less `skate.bleed` per second and turns it toward WASD at `skate.turnRate` instead of braking back to a run (`accelerateOnGround`). A ground dash or a landing carries on as a skate; letting go of WASD stops it. Bots with a skating rig ground-dash toward a target on their level.

In a match, one of each rig stands at the map's supply sites when the round starts (`placeStartingRigs`), and each capsule rolls `supplyRigChance` for one. Rig pickups last `rigLifetime`. Collecting a rig drops the carried one (held from its owner like a weapon swap), and death drops it. Bots value a rig only while they have none. Practice has a rig picker, and each map's `practice.rigs` stands every rig where it has something to fly at (`placeRigStands`). A stand never runs out: a pilot within `rigStandRadius` of one for another rig takes it (`touchRigStands`).

## Traversal infrastructure

An `ArenaMap` may carry a `traversal` network (`packages/content/traversal/network.ts`): grind rails, boost pads, launch pads, boost rings, cannons and air streams (updrafts and wind tunnels). It is plain map data, like the solids, so the server, prediction and bots all read the same thing. Rails are dense polylines from `railPath` (Catmull-Rom, arithmetic only), with distances and bounds precomputed by `railLine`. The motor's state for all of it is `MovementState.traversal` (`packages/shared/movement/traversal.ts`), so snapshots and replay carry it.

- **Rails are a motor state.** `movePilot` calls `stepRail` before the motor. While a pilot rides, it replaces `stepMovement`: slope adds or takes speed, the rail pulls toward its kind's `cruise`, jets push toward `top` at the jets' fuel rate, and S brakes and turns the rider around at a standstill. The rider counts as grounded (grounded heavies and dashes, ground refuelling, no air reactions) and takes the slide pose. Jump hops off with the rail's speed plus a hop and sideways WASD. A dash, a field or impulse, a Tether line, a Big Wheel, a plunge or a knockdown lets go. Any velocity change between ticks larger than `traversalRules.rail.knock` also knocks the rider off. An open rail's end throws the rider on at rail speed. After the motor step, `catchRail` catches the nearest rail within `catchRadius` of the feet when the feet are at or above it and not climbing away. The rail just left can't catch for `recatch`.
- **Gadgets** fire in `touchGadgets` after movement. Pads and cannons fire once per visit (`inside` remembers last tick's). A boost pad raises the speed along its direction to at least `speed`. A launch pad sets the velocity. A cannon sets a ballistic velocity that lands on its target after `flight` seconds (`cannonVelocity`, with the motor's gravity). A ring fires on a swept crossing of its plane along its axis, raising the speed along the axis and damping the rest. A stream eases the velocity along its axis toward `speed`. A ring or boost pad met on a rail speeds the ride, and a launch or cannon takes the rider off it.
- **Overspeed.** Infrastructure can push a pilot past its jets' `maxSpeed`. `traversal.overspeed` raises the motor's speed cap and the air steering's momentum limit to the speed the pilot was given, then drains by `overspeed.decay` per second and never exceeds the current speed. `carry` holds a Kite glide off until a launch's apex or a cannon's landing, so throws land where they're aimed.
- Every catch, hop, leave and firing emits a `traverse` event for audio.
- **Fall death is per stage.** `stageTemplate(solids, { fallDeath })` records a level for every world it makes, and `fallDeathOf(world)` reads it everywhere a fall is judged (the motor, thrown bodies, plunge previews, drones). Without one it is `fallDeathY`. Paradiso sets −72, below its underground and the windows in its underside.

## Impulses, launch and recovery

Instantaneous impulses carry a vector, a physical strength flag and either an actor source or an environmental cause. Each flush delivers contributions in submission order and visits bodies in entity ID order. Free bodies add the summed vector divided by mass. Continuous forces, redirects, damage and structural stress each use their separate paths.

An eligible hostile impulse against a living pilot scales by `1 + 0.6 × (1 − health / maxHealth)`. The motor adapter sums the prepared vectors, applies the strong-batch resistance and caps total response at 24 velocity units per tick. An accepted launch cuts steering and propulsion to 18%, and interrupts dash, plunge and sword movement. Steering recovers after 16 ticks at pilot mass and repeated-launch resistance lasts 22 ticks. Walls stop a launched pilot's velocity into them and nothing else: there is no wall pin, wall tech or launch rebound. The motor's ordinary wall jump still works near walls.

A confirmed light sword hit interrupts a surviving pilot's telegraphed heavy windup. The press must be released before another heavy windup.

## Damage, armor and patches

`applyDamage` in `packages/shared/combat/damage.ts` is the single damage boundary. Plating absorbs `share` (half) of each accepted hit until it runs out (`absorbHit`), and the rest goes to health. `damage.unarmored` skips it, and environment damage such as falls is always unarmored. Plating is capped at `ffaRules.armor.cap`, comes from pickups and is lost on death. A destroyed or reset pilot also resets its gunbot.

Patches (docs/city-trial-spec.md, C3) are stackable flight stats that pull against each other. Content is `packages/content/patches/pilot.ts`; the counts are `Pilot.patches` (`packages/shared/combat/patches.ts`), so `ArenaState` carries them for prediction and `OperatorState.patches` shows them to everyone.

- **Lift, Thrust and Turn** read through the rig (docs/city-trial-spec.md §4b): how much of its trick, how hard it pushes, how well it steers. `movementPatches` holds one patch's effect for each mechanic, picked by mechanic rather than rig ID. A rig with none of these mechanics, or no rig, reads them as `standard`: a bigger jet tank, jet acceleration with soft and top speed, and `airTurnRate` and `fastTurnRate`. A glide starts at a lower speed and loses gravity (Lift), gains dive gain and top speed (Thrust), and turns faster with less drag (Turn). A hover hold lasts longer with cheaper darts (Lift), holds more speed with faster darts (Thrust), and rearms the dart sooner (Turn). A burst recharges faster (Lift), peaks higher (Thrust), and adds fast turn (Turn). A tether reaches further and holds longer (Lift), reels faster and slingshots harder (Thrust), and acquires terrain farther and off-axis (Turn). A skate slides and skates with less friction (Lift), runs and ground-dashes faster (Thrust), and steers its slides and skates harder (Turn). A rig's Thrust and Turn don't touch the standard jets.
Lift, Turn and Stride give their largest increase on the first positive stack. `patchEffects` holds Edge, Weight, Stride and Drone:

- **Edge**: blade reach, and the close range that turns a lunge press into a light.
- **Stride**: on every rig, run speed, ground acceleration, less slide friction, grounded dash speed and a cheaper grounded dash. `patchedRig` applies it after the rig's mechanic, and the caps keep the air rigs low on it.
- **Drone**: fire rate (`fireRateScale`) and magazine size (`magazineSize`) up to the weapon's growth limit. The fire interval is a fraction of a tick, so held fire chains from the last shot's due tick; with no Drone it stays a whole number of ticks.
- **Weight**: body mass, outgoing melee push (`impactScale`), and a share of acceleration and turning lost. Heavier pilots recover from launches sooner (recovery divides by the square root of mass). `launchCapScale` bends the per-tick launch cap by the hitter's `impactScale` over the target's mass ratio, so a heavy hitter's launch, or a light pilot, can pass 24 and a heavy pilot stays under it. With no Weight on either side it is 1.

Each rig has its own cap per kind (`patchCaps`, with `standard` for no rig). `effectivePatches` clamps the counts to the current rig's caps; collection stops at the cap; and swapping rigs in a match pops out whatever is over the new caps (`shedOverflow`). `patchedRig(rig, counts, base)` applies Lift, Thrust and Turn to the rig's mechanic, dash and jets; `rigTuning` and `dashTuning` read it, and `patchedMovement(base, rig, counts)` adds Weight to its jets for the motor profile. Both return the same object for the same counts, so `setMovementProfile` keeps the motor's state. Red down-patches (`down: true` loot) take one away and may push a kind to `-downFloor`, so a negative Weight is a lighter pilot. The Titan ignores patches but keeps them for the ranking.

Fights move patches, all in the live FFA only, and a pilot with nothing to spill draws no random number:

- **Trickle.** `spillOnHit` (the match's `damaged` policy) adds hostile damage from another operator to `progress.spill`, and every `patchSpill.damage` points pop one patch out. A heavy is left to its launch. Loaded pilots leak: past `leak.carried` patches the damage per patch shrinks in proportion (`leakDamage`).
- **Launch and spike.** `resolveMelee` calls the policy's `knocked` hook after a launching hit (heavy or punish) on a surviving pilot. `knockPatches` throws `launch.count` patches along the launch line, or `spike.count` along the spike, which drives them at the ground under the victim, plus one for every `leak.knockPer` the victim carries.
- **Parry.** `deflectMelee` calls the policy's `parried` hook. `stealPatch` moves one patch from the attacker straight into the parrier (a `steal` progress event), or throws it at a parrier at its cap. `pullPatches` sends eligible nearby loose patches toward the parrier along clear terrain for a catch.
- **Batting.** A loose patch carries `swordResponse` and `bladeBat` (`batPatch`). The blade sweep collects `bladeBat` entities like other blade objects, and `resolveMelee` hands the batted object a velocity: a light toward the crosshair at `bat.light` plus `bat.lift`, a heavy along the swing at `bat.heavy`. The patch clears its drop hold and only the batter (`battedBy`) can collect it until `batUntil`. Any entity with a transform, `swordResponse` and `bladeBat` bats the same way.
- **Death** spills `ceil(carried × deathShare)` (half), or `bountyShare` from a pilot on a bounty streak, resets `spill` and clears the down-patches.

Spilled patches are drawn at random weighted by the positive counts (down-patches never spill), leave the victim's chest with a velocity and are held from the victim like a dropped weapon. `flyLoot` flies loose loot under `patchSpill.gravity` and `drag` until it lands on walkable ground; a wall or ceiling stops the motion into it, and it can't leave the map sideways. Loot in flight is caught around the chest. Catching checks the closest approach over the pilot and loot paths with terrain clearance and the usual rotating claim order. Each patch lost sends the victim a `spill` progress event.

## FFA and finals

A match moves through `lobby`, `countdown`, `live`, `final` and `finished`. `packages/content/match/ffa.ts` holds `ffaRules`. Standard pilots start at 185 HP in FFA and Practice.

- **Live.** Pilots fight over loot until the clock runs out or fewer than two remain. Supply capsules arrive on a ship, descend, and break into `supplyPatchesMin`–`Max` patches of random kinds (each a down-patch at `supplyDownChance`) and rolled drops: equipment (a field weapon with a full load, or an ability), health, armor and ammo. Unopened dropped capsules expire after `supplyLifetime` so they cannot permanently fill `supplyLimit` and stop the planes (the `supplyDrop` scramble event); map crates have their own population rules. Weapons only enter the field from supply capsules (and from pilots who drop or die carrying them). Abilities also stand at supply sites from the start of the round (`startingAbilities`).
- **Map loot and field events.** A map can author a `loot` layout (`LootLayout`: trails, rig stands, ability sites, crate sites); `field-loot.ts` runs it with `ffaRules.fieldLoot` (docs/patch-and-loot-plan.md). Trail patches restock some seconds after leaving their spot and lean toward each trail's favored kinds; each rig starts at one stand that suits it, chosen per round, and a stand restocks one of its rigs once no rig lies on it; abilities stand at a few sites and a taken one returns at another site; loose scatter patches and crates are kept topped up in proportion to the pilots, away from them. A crate is a `supply` with `crate` set: damage breaks it like a capsule, and a pilot passing through it faster than `smashSpeed × impactScale` bursts it (`smashCrates`, before movement). Its loot flies out carrying part of the smasher's velocity and nobody can collect it for `burstLoose`. Crates don't count against `supplyLimit`. Without a layout, rigs and abilities start at supply sites as before. Paradiso derives its layout from its roads, tunnels and cavern bridges (`paradiso/loot.ts`).
- **Scramble events** (`content/match/events.ts`, `shared/match/field-events.ts`, docs/match-flow-plan.md §5). Supply drops, the Prism, Dodgeball Run, caches, the meteor shower and the Supply Convoy are content entries in `ffaRules.fieldEvents`: a name, whether the HUD announces it, a warning lead, a start window (fractions of the scramble) or `first` seconds, a draw weight (`'always'` or a number), a duration, an optional `every` repeat, a site pool the map authors (`ArenaMap.eventSites`), and effects built from existing mechanics (`drop`, `patches`, `ball`, `meteor`, `prism`). `scheduleFieldEvents` plans the round from its own seeded stream as it begins: every `'always'` entry plus `eventDraws` weighted draws without repeats among the entries the map can host, each with a seeded start and site. `advanceFieldEvents` warns, starts, holds and ends each run independently, so any number run at once; a run whose effect isn't ready (a limited drop at `supplyLimit`) slips, and a repeating entry queues its next run `every` seconds after one ends. The scheduler runs between capsule descent and dropship release, where the supply planes always ran. `triggerFieldEvent` puts one up outside the draw (the practice meteor button, tests). A new event using existing effects is one catalog entry, plus a site pool on the maps that host it.
- **Collection.** `collectLoot` gives loot to the first eligible pilot inside `pickupRadius` with a clear path. A new weapon needs a free slot, and a carried weapon takes the rounds into its reserve. To swap at capacity, drop the selected weapon while standing on the new one. An ability the pilot already carries tops up its charges. A different ability is collected only by a docked gunbot and replaces the equipped one, which drops with its remaining charges. A pilot's own drop stays out of its reach for `dropLockout` and then until it steps away, so a swap never trades back on its own. A patch is collected only below its kind's cap for the pilot's rig, a down-patch only above `-downFloor`, and health and armor stop at full.
- **Death.** A pilot drops its field weapons that still hold rounds, its ability (with its remaining charges) and its rig, then respawns with the pistol alone. It loses its plating, spills half its patches and sheds its down-patches. Reaching `bountyThreshold` kills in a streak announces a bounty, and a bounty pilot's death spills more. There is no store and no credits.
- **Finals** (`packages/content/match/finals.ts`, `packages/shared/match/final.ts`, docs/match-flow-plan.md §2). `drawFinal` picks the round's final as the round begins, from its own seeded stream, weighted by `ffaRules.finalWeights`, never the room's previous final while another is available, and only among finals the map has a venue for (`ArenaMap.rumble` for the Colosseum, `ArenaMap.finals` for courses). Snapshots name it from `revealAt` (T−60). When the scramble ends, `beginFinal` clears loot, abilities and events, tops up ammo and respawns everyone at the final's seats; pilots keep rigs and patches. `stepFinal` scores after each tick, and the final's placement is the match result (ties on scramble patches).
  - **Sumo** (§2a) runs on its own floating stage (`maps/courses/sumo-stage.ts`): one platform, two side ledges and a box of blast zones. `beginFinal` installs the percent damage model (`combat/percent.ts`, a `damagePercent` component) on every pilot, and the final's end removes it. Under it, `applyDamage` adds `scale` × damage to percent instead of taking health or armor, and only `lethal` damage (ring-outs, falls, splats) ends a life. `prepareCharacterImpulse` and the per-tick launch cap in `receiveImpulses` scale by `1 + percent × growth`, on top of Weight. A respawn resets percent to 0. Leaving the blast box is a ring-out: it scores for `lastHitter` if that pilot hit or pushed the victim within `credit` seconds, and otherwise costs the victim a point as a self-destruct. Ties break on fewer self-destructs, then percent dealt. `ArenaState.percent` carries the model for prediction, and `OperatorState.percent` drives the HUD number and the rivals' overhead tags. Bots fight near the middle, prefer rivals near an edge or at high percent, throw more heavies at high-percent rivals, and fly back to the middle when off the platform.
  - **Course maps** (`packages/content/maps/courses`): Long Drop, Gate Run and Sumo run on their own small maps, built into every map's world far past the draw distance by `withCourses` (stage colliders, traversal gadgets, `contains`, practice excursions). A final only moves the pilots. Below a course's `floor` a pilot has fallen off.
  - **Long Drop** (the Dropper): a closed shaft of red hazard plates. A capped updraft (an `AirStream` with negative speed only brakes a fall) holds the fall speed. Each plate layer fallen past scores one and the pool one more; ties go to whoever got there first (`reachedAt`). Touching a plate (`touchesPlate`, a box test against the layer's plates) splats the pilot back to the last checkpoint it reached. Walls are safe.
  - **Gate Run** (the Sky Loop): each gate in order scores, the course loops, and a pilot rejoins on the track past the last gate it passed. Bots follow the track's centerline between gates.
  - **Gunbot Gallery**: volleys of `galleryTarget` props are thrown across the Colosseum; the pilot whose hit breaks one scores it (gold scores more).

## Bots

`packages/shared/match/bot.ts` drives bots through the same commands as players. Each seat gets a style: duelist, skirmisher, aerial or rocketeer. With bot melee off, every bot is a skirmisher. Aim turns at a bounded rate and leads moving targets, and rockets aim at the feet of grounded targets. Bots react only to what a player could see, a heavy's preparation or an incoming lunge, after a seeded delay, by parrying or dashing away. They take openings on stagger, open and knocked-down pilots and attack locks. Each hang, launch and knockdown gets one seeded reflex with a reaction delay: dash out or keep swinging, tech or not, get up early or not.

## Maps

An `ArenaMap` in `packages/content/maps/` bundles everything a match reads about its arena: the stage solids and their template, bounds and `contains`, seats, mech and assault spawns, supply sites, the bot patrol, practice starts and targets, optional failures and salvage, and `routes(world)`. `createCombatWorld(map)` keeps it as `world.map`, and match, bot, loot, fracture and salvage code read it there. `routes` must return the same array while the topology holds, because bots replan when its identity changes. Sluice chooses among route variants by fracture and salvage state. Dunes has one graph.

`arenaMaps` lists the maps and `defaultMapId` names the default, which is Dunes. A room takes `{ map }` as a create option and the matchmaker filters on it. The server tells each client its map before the first snapshot, and a client on the wrong map reloads onto the right one. Locally, `?map=sluice` picks Sluice. `createMatch` defaults to Sluice, so the parity trace and the fracture tests keep their arena.

Three solids join boxes, hulls and roads:

- `StageHeightfield` is a Rapier heightfield. Heights are column-major, rows along z, and the field is centered on `center`. `sampleHeightfield` matches the collider's triangle split, so content and navigation can read the ground without physics. Rapier misses vertical rays that land exactly on a column line, so stage rays on heightfield worlds nudge such a ray's origin by `columnClearance`.
- `StageSweep` sweeps a road, half-pipe or quarter-pipe section along a path, with optional banking and open ends. A straight `StageRoad` uses the same section builder and keeps its old bytes.
- Fixtures in `fixtures.ts` (`slab`, `shed`, `bunker`, `tower`, `overpass`, `damFace`) return solids, flat pads for the terrain, ground footprints that keep navigation out, and authored navigation links.

Terrain is built from stamps in `landforms.ts`: noise dunes, mounds, craters, trenches, ridges, berms, ceilings that hold headroom under decks, and shelves behind dam faces. Pads flatten the ground under fixtures last, and `relaxSlopes` caps every grid gradient at 40° except where a face hides a cliff. Building code uses only arithmetic, square roots and a 1/64-turn yaw table, so every engine produces identical bytes. `buildDunes(recipe)` turns a `DunesRecipe` into a map. The recipe exposes the dune swell, arena size, ring height, width and gaps, and slab pitch.

`terrain-navigation.ts` samples a 6 u grid from the heightfield. It drops nodes on ground steeper than 40° or under a fixture, peels dead ends, keeps the largest connected part, and adds each fixture's authored links. Maps with `slopedShortcuts` let a bot's straight shortcut climb up to 35°. Sluice keeps the flat rule. `npm run map:metrics -- <map>` prints slope, height-band and sightline distributions and the route fairness between seats.



`combat-snapshot.ts` stores local character component values and movement state, including the arsenal and gunbot. `entity-snapshot.ts` stores one stream of physical entity rows, including remote fields, pads, ballistic state, contact cooldowns, timers and attribution. Match snapshots carry that stream alongside operator poses with patches and armor, progression, terrain state and ordered events. Pickup and supply views are match projections.

On receipt, the client restores terrain, the local character and the physical entity stream, then replays unacknowledged commands for the current life revision. A remote field can pull the local motor, and a remote pad can redirect compatible movement during replay. Remote projectile damage, character launches, terrain damage, patches, score and round outcomes come from the server. The server keeps pose history for hitscan rewind.

## Author an ability or physical entity

Start with Twister and Dodgeball in `packages/content/abilities/pilot.ts`. A new entry with `kind: 'vortex'` uses the same throw, funnel and force system: a slow, wide, harmless funnel is a crowd mover, a fast, tight one is a sweeper. A bouncing ball can use this definition in the same catalog:

```ts
springOrb: {
  name: 'Spring Orb', symbol: '●', description: 'The gunbot rides a small bouncing orb', color: 0xffaa66, charges: 2,
  kind: 'projectile', placement: 'clearance', radius: 0.5, speed: 20, gravity: 18, duration: 5,
  bounce: { restitution: 0.8, minimumLift: 3 },
}
```

Set `launch` to add a contact impulse, `pierce` for direct damage or `blast` for an explosion. `spawnFlight` also accepts the bundle directly for traps and fixtures. `detonateOnExpiry` gives a fused flight that explodes when its lifetime ends. No shipped weapon uses it, and `pilot.test.ts` covers it with a test-only flight.

For a free-moving prop, create an ID and call `addBody(world, id, { position }, { velocity }, { mass: 2 })`. It can receive fields, impulses and redirect surfaces. Add `contactSphere` to give it geometry for body contacts such as Dodgeball's launch. Add `swordResponse` to let a sword push it. Use `addPropHurtbox` independently for health and damage geometry.

For a new mechanic, add the smallest component that describes its data, install it from the factory or activation plan, and consume it in the appropriate phase. Keep event cues and asset selection at the presentation boundary.

## Testing behavior

- `composition.test.ts` and `drone.test.ts` show test-only bodies, test-only abilities built from existing kinds, cross-owner interactions and snapshot replay.
- `abilities.test.ts` covers each ability (including charges and the Boombox crescendo), the blade, dash and recovery.
- `pilot.test.ts` covers magazines, reloads, slots, slide fire and the gunbot fire lock.
- `movement/terrain.test.ts` and `movement/sweep.test.ts` cover walking, sliding and riding on heightfields and sweeps.
- `movement/traversal.test.ts` catches, rides, replays and hops off a synthetic express loop, and steps on a launch pad.
- `rig.test.ts` swings past an unfamiliar body, tests independent dash and replays the grapple release from a snapshot.
- `ground.test.ts` checks the Keel skate against a standard run, the cheaper ground dash, Lift, Thrust and Turn read through the skate, Stride capped by the rig and restored from a snapshot, and Drone's fire rate and magazine.
- `patches.test.ts` checks that Edge lands a heavy that misses without it, that a heavy reports its launch and that Weight changes how hard it hits and how far it throws, that Lift follows the rig's mechanic and its cap, and that the patched profile survives a snapshot restore over a rig.
- `apps/server/ffa.test.ts` covers supplies, patches, rig caps and down-patches, trickle, launch, spike and parry spills, flying loot caught in the air, rig-swap overflow, armor, equipment, the weapon and ability swap rules, bounties, selection and the Titan showdown.

`apps/server/parity.test.ts` hashes the shared tick state and ordered events in the practice yard and through a seeded FFA into Titan selection. The FFA trace runs on Sluice.

`packages/content/maps/` tests cover each map's seats, Dunes' recipe reproducibility, slopes, pads and Titan clearance, and the navigation graph. `terrain-navigation.test.ts` also runs a seeded bot match on Dunes.

### Traversal trace comparison

The traversal pass changed every checkpoint in both traces only by the new `traversal` key in the movement state. With that key left out of the hash, both traces matched the previous checkpoints exactly. Neither the yard nor Sluice has a network, so nothing else moves.

### Titan rework trace comparison

The Titan rework changed only the last two FFA checkpoints. A tick-by-tick dump against the previous build matched byte for byte through tick 599. The first difference is at tick 600, the selection tick. There the candidate transforms in place (new health, kit and spawn protection), pilots keep their state and live flights instead of resetting, and supplies keep arriving. The practice trace is unchanged.

### Sidearms trace comparison

The sidearms pass changed every checkpoint on purpose: modules, charge, plating, the Lift, grapple and rebound are gone, and weapons have magazines. The practice script then equipped the SMG and Skyhook, and reset to the launcher and Courtesy Launch at tick 301 (both abilities were cut in the copy ability pass; see below). The match runs a 10 s FFA, then expects the `transition` status and a candidate at tick 720.

Before recording, two consecutive runs produced identical checkpoints. An event probe of the practice script confirmed what the trace exercises:

- 14 SMG shots and 1 launcher shot with its blast.
- Two Skyhook deploys, with recall and dock.
- One Courtesy Launch deploy, with recall and dock.
- Melee, telegraphs from the training target, and the range reset.

The match checkpoints were recorded again after two loot fixes: equipment reserve is converted to rounds, and own drops are held until the pilot steps away. Environment damage also became unarmored in the same pass.

### Patch rework trace comparison

The patch rework (Lift, Thrust, Turn, Edge and Weight, rig caps, down-patches, verb spills and flying loot) changed every checkpoint in both traces. There was no committed copy of the previous build to dump tick by tick, so the run was checked against the old checkpoints with the new patch keys mapped back to the old ones (`lift`→`health`, `thrust`→`fuel`, `turn`→`turning`, `edge`→`reach`, `weight`→`armor`, in the same order), the old supply count (2–4) and `supplyDownChance: 0`. The down-patch roll draws a random number only when the chance is above zero. With that mapping, practice matched all four old checkpoints, so it changes only by the key names. The match matched the first three (through tick 360). The fourth window holds the first capsule break at tick 461, where the old trace also first diverged in C3: its patches have different effects, and they fly instead of landing in place. Two consecutive runs produced identical checkpoints before recording.

### Patch trace comparison

The C3 pass changed every checkpoint in both traces. Practice changes only by the new `patches` key: with it left out of the pilot snapshot, a per-tick dump matched the previous build exactly. In the match, a per-tick dump of the local snapshot (pilot without `patches`, operator poses, events, progression, pickups and supplies) matched through tick 460. At tick 461 the first capsule breaks: its two patches land where the chips did, and the rolls after them differ because each patch draws its kind and credits no longer roll. Everything after that follows from the different loot. Two consecutive runs produced identical checkpoints before recording.

### Rig trace comparison

The C2 rig pass changed every checkpoint in both traces. With rigs disabled (`startingRigs: false`, `supplyRigChance: 0`) and the new `rig` key left out of the hash, both traces matched the previous checkpoints exactly. Practice changes only by that key. The match changes because starting rigs are placed and collected by bots, and each capsule rolls for a rig. Two consecutive runs produced identical checkpoints before recording.

### Air duel trace comparison

The C1 pass (docs/city-trial-spec.md) changed the last three practice checkpoints and every FFA checkpoint. A per-tick dump against the previous build first differs at tick 146 in practice, where the scripted heavy whiffs and sets `carryUntil`. Practice events stay identical until tick 480, where the post-reset heavy is charging in the air, so the pilot has not landed yet. The match first differs at tick 110, the local pilot's heavy cue: the charge stops its fall. Later, bots' empty parries telegraph `open` 14 ticks earlier, which is the window shrinking from 0.38 s to 0.15 s. Two consecutive runs produced identical checkpoints before recording.

### Air melee trace comparison

The air melee pass left the practice trace unchanged and changed the last four FFA checkpoints. An event probe matched the previous build through tick 303. At tick 304 a bot's parry catches nothing and telegraphs `open`. At 337 another bot's light on it launches as a punish and hangs the punisher, and the launched bot techs after its glint. Two consecutive runs produced identical checkpoints before recording.

### Copy ability trace comparison

The copy ability pass (Twister, Big Wheel, Wild Goose, Boombox, charges; Skyhook, Courtesy Launch and Wrong Way cut) changed every checkpoint in both traces. The practice script now equips the SMG and Twister, and resets to the launcher and Big Wheel at tick 301. Before recording, both traces were compared tick by tick with a detached worktree of the previous commit:

- Practice, with both builds scripted to Dodgeball and then Meteor (the abilities both builds share): ticks 1–480 matched exactly, including event order, apart from the new `charges` and `endless` keys and the gunbot's `castAt` replacing `destination` and `normal`.
- Match, with the old supply rates (`supplyEquipmentChance: 0.75`, `supplyAbilityShare: 0.4`), `startingAbilities: 0`, and only the ability `charges` and `endless` keys left out of the hash: all six checkpoints matched. The new hashes come from the starting abilities (which draw from the round's random stream) and the new supply rates.

Two consecutive runs produced identical checkpoints before recording.

### Meteor shower

The `meteorShower` scramble event starts a map-wide meteor sequence over the map's `meteorSites` (drawn, by default in 45–62% of the scramble). `content/match/meteor.ts` tunes the warning, six staggered small flights, giant descent, blasts and positive patch rewards; Paradiso authors the destinations. `match/meteor-event.ts` chooses and snapshots the complete timeline once. Meteors are neutral, terrain-only flights with no sword or hurtbox capability. A terrain contact creates an impact receipt; the match consumes receipts after flight resolution and awards flying loot once with a collection lockout. Damage and impulse use the ordinary blast path, without terrain stress or kill credit. Phase changes clear pending flights and sequence state. Clients reconstruct the warning, descent and impact visuals from the snapshot timeline, while sky tint, smoke and scorch caches stay in presentation. The practice menu can start a local scramble with the sequence immediately.

### Sumo and event scheduler trace comparison

Sumo replaced the Rumble as the trace's forced final. A tick-by-tick dump against the previous build matched byte for byte through tick 599, except for the final's ID (`rumble` → `sumo`) in the snapshot from the reveal at tick 480. The first difference is the final's start at tick 600: pilots respawn on the Sumo stage at 0%. The event scheduler pass left both traces unchanged: Sluice's supply drops keep their dispatch tick, release tick and random draws. Two consecutive runs produced identical checkpoints before recording.

### Movement weight trace comparison

The yos movement pass changes gravity, jet altitude response, horizontal resistance and ramp propulsion (see `movement-feel.md`). Before updating parity hashes, both traces were captured tick by tick with ordered events and compared against the previous build. Practice matches through tick 21; tick 22 is the first jump, whose vertical speed changes from 6.8 to 9.687 while preserving the authored jump height. Its first event difference is the shot origin at tick 26 following that higher initial trajectory. The match first differs at tick 1 in the tiny ground-contact settling of bots spawned above the surface under stronger gravity; its first event difference is a bot's boost position at tick 10. Two successive runs of the complete changed state and event traces match exactly. The follow-up that establishes powered takeoff leaves practice unchanged and first differs from the prior candidate at match tick 11: bot-5 continues building launch lift instead of immediately settling to level flight. Two further complete traces match exactly before recording those checkpoints. No combat event resolver or ordering was changed.


### Combat, movement and build trace comparison

The stock-combat pass changes both traces at tick 1 with the 185 HP pilot baseline. The first Practice event delta is the heavy tell at tick 110, which now carries a direction. The sequence of Practice event types and cues is unchanged. In Sluice the first event delta is bot-6's shot origin at tick 105 after steering, followed by a landing and footstep at tick 112. The charged-heavy follow-up first changes Sluice state at the heavy tell on tick 110 and first moves the landing and footstep positions on tick 112. The shared light reaction adds the attacker’s hang cue after the hit and the defender’s cue at tick 337. Two complete final runs matched byte for byte after comparing tick state and ordered events against the prior build.
