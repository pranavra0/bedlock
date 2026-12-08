# Gameplay simulation

Practice, local matches, authoritative rooms, and client replay use the shared 60 Hz combat tick. Match rules prepare commands, supply drops, terrain changes, and bot decisions around that tick. The client renders views of the simulated state.

## Entities and components

`packages/shared/ecs/world.ts` owns entity membership and typed component columns. An entity ID is a string. A component token is a unique symbol with an associated TypeScript type. `query(transform, motion, body)` returns typed rows in ID order, even when factories run in a different order. A query captures membership at entry. Its values are mutable for that phase, and later queries see additions and removals.

Character factories register a tuned Rapier motor and separate look, life, weapon, melee, defense, and loadout data. The `Pilot` handle exposes those same component values to AI, input, and presentation. Grapple, pilot dash, marks, directional charge, extra jump, sweeping strike, landing attack and damage energy are separate actor capabilities. The Titan factory installs the last five on the transformed operator. Practice targets have their own movement driver, with the shared physical and damage capabilities. Pickups, supply capsules, and deliveries have their own IDs and components in the match's combat registry.

A projectile owns its transform, velocity, swept collision shape, and any optional effects. Launch origin identifies the object in presentation. Damage credit changes on reflection. Lifecycle ownership determines what is removed on disconnect or mode reset. Reflection keeps the entity ID and does not move it into another player's storage. Death clears a pilot's attached effects and placed surfaces, while launched flights can finish. Round transitions also remove flights and match pickups.

Rapier terrain, the game clock, rules, and the event stream are world resources. Rapier shapes and character motor bindings stay in the simulation process. Rendering, audio, and HUD read projections.

## Tick phases

1. The match updates terrain and round state, prepares supplies and decodes each seat's input. On an elimination deadline, resolve the completed prior tick before accepting another action. Practice queues input directly, and prediction restores the acknowledged state before replay.
2. Sample live force fields against pre-motion poses. Prepare action commitments and move each actor using its motor. Record pre-motion actor positions for relative sweeps. A fresh Grapple press can attach before tether force is sampled. A directional charge locks aim at the end of windup and sweeps the motor capsule against terrain. The plunge motor records descent speed before resolving ground contact. Redirect surfaces can cancel charge or plunge before landing impacts are collected.
3. Collect ordinary melee, sweeping strikes and charge contacts from the completed movement pass before resolving any of them. Ordinary melee captures both damage and sword-responsive body contacts. Confirmed melee and ability hit events capture source and target positions at the damage boundary, before queued impulses are flushed, so client hitstop can hold both characters at the touch pose. Melee uses seat order rotated by the tick, and charge sorts by swept contact time and entity ID. Parrying a sweeping strike cancels its future samples. The contacts already collected on that tick still resolve. Finish the physical landing and Overdrive payloads after those contacts, then resolve marks, queued card actions and weapons.
4. Apply queued spatial impulses as one vector per body. Advance free bodies and swept flights, then flush any remaining queued impulses against the same per-tick response budget. Terrain limits flight travel, a reflector wins an exact tie with a redirect surface, and bounce, reflection or redirection ends the segment. Normal casts can launch a flight in the current tick. New fields enter the next force sample.
5. Clear expired attachments, entities and surface cooldowns. The match records pose history for hitscan rewind, collects field loot and resolves the boss outcome after the whole tick. Mobility cooldowns spend two half-ticks per normal tick or three during Overdrive, sampled at tick entry. Movement and outgoing impulse modifiers take effect on the activation tick. Accepted hostile damage fills energy once at the shared damage boundary.

## Author an ability or physical entity

Start with Skyhook and Dodgeball in `packages/content/abilities/pilot.ts`. A new entry with `kind: 'field'` uses the same placement, lifetime, and force system. A bouncing throwable can use this definition in the same catalog:

```ts
springOrb: {
  name: 'Spring Orb', symbol: '●', description: 'Lobs a bouncing orb',
  color: 0xffaa66,
  kind: 'projectile', placement: 'clearance', windup: 0, lockTime: 0,
  radius: 0.5, speed: 20, gravity: 18, duration: 5,
  bounce: { restitution: 0.8, minimumLift: 3 },
}
```

Set `launch` to add a contact impulse, `pierce` for direct damage, or `blast` for an explosion. See `launcherFlight` in `packages/content/weapons/pilot.ts` for a weapon using the same flight bundle. `spawnFlight` also accepts the bundle directly for traps and fixtures. Use `fixedTrajectory` for a flight whose path ignores spatial forces, and `reflectable: false` when a particular collider should ignore reflectors.

For a free-moving prop, create an ID and call `addBody(world, id, { position }, { velocity }, { mass: 2 })`. It can receive fields, impulse volumes, and redirect surfaces. Add `contactSphere` to give it geometry for body contacts such as Dodgeball's launch. Add `swordResponse` to let a sword impart an impulse to it. Use `addPropHurtbox` independently for health and damage geometry. Ordinary projectile spheres sweep terrain and their configured contact targets. Shot-to-shot collision requires an explicit body-contact capability.

For a new mechanic, add the smallest component that describes its data, install it from the factory or activation plan, and consume it in the appropriate phase. Use one reusable effect with configuration for cover, eligibility, strength, timing, and collision. Keep event cues and asset selection at the presentation boundary.

## Pilot weapons

Fresh pilots and respawned pilots receive a full Pistol magazine through `freshArsenal()`. The permanent primary deals 7 base damage, fires every 15 ticks, holds 12 rounds and reloads in 84 ticks with unlimited reserves. Hitscan retains muzzle clearance, deterministic spread, headshots, distance falloff and server rewind. A grounded slide preserves loaded rounds and cancels a tactical reload. An empty magazine must finish reloading before it can fire again.

The pistol provisionally uses the former starting rifle's 100-unit range, 35-unit falloff start, 0.013 base spread and 0.008 recoil. The client uses a compact version of the rifle model and the existing rifle shot cue. The practice drone still fires its rifle. Weapon cards and the practice picker use SMG, Shotgun, Precision rifle and Rocket launcher. Titan continues to omit the pilot weapon-control component.

## Permanent pilot grapple

Hold T while aiming at terrain to attach, and release T to carry the current velocity into flight. Grapple has its own HUD indicator and is available on every living pilot. Titan has no grapple control component. Bots continue to navigate without issuing Grapple inputs.

The HUD preview and pre-motion attachment both call `solveGrapple`. It checks capability, action restrictions, readiness, range, minimum distance and cable clearance. An invalid press spends no fuel or cooldown. A successful press starts the existing spring-damper and reel step on the same tick, with tuning in `packages/content/abilities/pilot.ts`. The tether checks clearance and the captured terrain surface each tick. Release, obstruction and fracture remove it without altering velocity. Sword and parry allow a latch and a held tether through their movement commitments. An accepted hostile launch still detaches it.

Readiness is an absolute tick. A successful attachment on tick N is ready again on N + 87 (1.45 s). The practice Grapple cooldown toggle clears its current timer when turned off. Pilot snapshots store readiness with the control capability and store the active cable in the existing attached effects. The client predicts a terrain latch and release and replays the corresponding input edges. Packet-gap hold preserves the hold bit for the normal command window and suppresses both edges. Death, phase resets and role conversion clear the attachment and timer.

### Grapple trace comparison

Compared every tick of the 480-tick practice trace and 720-tick seeded match trace with `387703c`. Both traces leave Grapple unused. Their only differences were the empty fourth starter slot and the new readiness field. Combat state, entities, progression and ordered events matched through the Titan round. The separate Grapple test replays a press from before attachment and a release from an active tether snapshot. It also verifies that the attachment tick applies spring force.

The Chromium suite verified the dedicated Grapple HUD, attachment and release with seven Colyseus peers at 120 ms simulated RTT. The observing peer received the tether and release cue. Swing feel and cooldown tuning remain for hands-on playtesting.

## Impulse attribution

Instantaneous impulses carry a vector, a physical strength flag and either an actor source or an environmental cause. Flights use their current damage credit. A reflected flight uses the reflector's credit, and a flight without credit supplies an environmental cause. Melee, parry and ordinary flight impact impulses still apply immediately. Volume impulses and Titan action blasts retain their queued timing.

Each flush delivers contributions in submission order and visits bodies in entity ID order. Free bodies add the summed vector divided by mass. The character adapter uses target identity, spawn protection and influence eligibility to classify contributions at submission. If a mode has no influence policy, the adapter uses its damage eligibility policy. Continuous forces, grapple tension, redirects, damage and structural stress each use their separate paths.

The impulse batches are transient. Snapshots store the resulting velocity and recovery state. The attribution refactor matched all 480 practice ticks and 720 seeded match ticks at `8408281` byte for byte, including ordered events.

## Pilot launch and recovery

An eligible hostile instantaneous impulse against a living pilot scales by `1 + 0.6 × (1 − clamp(health / maxHealth, 0, 1))`. The adapter samples each contribution when it is submitted, after its attack applies damage. Full, three-quarter, half and quarter health produce 1.00×, 1.15×, 1.30× and 1.45× response. Self and environmental impulses, Titan, continuous forces and free bodies keep their original scaling.

The motor adapter sums the prepared vectors, divides by mass, applies the existing strong-batch resistance and caps total response at 24 velocity units per tick across immediate delivery and both flushes. The resultant must exceed the physical cutoff after the cap. For pilots, the summed eligible hostile strong vectors must also contribute meaningfully along that resultant. A cancelling or opposing self impulse can prevent recovery even when the net push moves the pilot. Weak contributions can change velocity but never supply strong-launch eligibility.

An accepted launch adds to current velocity, cuts pilot steering and propulsion to 18%, and interrupts tether, dash, plunge and sword movement. It also clears pursuit and pending dash input. Steering recovery, repeated-launch resistance, the per-tick impulse budget and rebound permission have distinct state. Each deadline is exclusive. At pilot mass, steering returns after 16 ticks. Resistance lasts 22 ticks and the independent rebound window lasts 39 ticks. Titan retains its own launch steering and duration. Resisted strong batches use 32% response and leave the original deadlines intact. Knockdown still uses its own forced-descent effect, durations and Titan handling. Its downward impulse can scale against a pilot, and the forced descent grants no rebound.

A confirmed light sword hit interrupts a surviving pilot's telegraphed heavy windup. The interrupted sword press must be released before it can start another heavy windup. Gunfire, ordinary locomotion and attack cooldowns retain their existing rules. The interrupt leaves active swings and Titan commitments alone. Contacts captured earlier in the tick still resolve after an interruption.

Compared with `c40dda3`, all 480 practice ticks matched. The 720-tick match trace differed only in the local recovery snapshot on ticks 277–419. Kickback at tick 277 affected a full-health pilot, preserving its 16-unit impulse and ordered launch event while replacing `canRebound: true` with `reboundUntil: 299`. The match state and ordered events matched throughout, after normalizing that field. Focused fixtures exercise damaged pilots, mixed vectors, replay and reset, reflected flights, and simultaneous sword contacts.

The eight-pilot browser fixture checks the server response to a parry at 120 ms simulated RTT. The scripted attacker starts at 75% health and receives a 1.15× impulse with an independent rebound deadline in its snapshot.

## Pilot sword momentum

At the first active tick, the sword samples velocity along its locked lunge direction before ordinary locomotion, the pilot dash burst, and tether or field force. The sample uses the horizontal heading for light swings and grounded heavy swings. An airborne heavy uses the full locked direction within its existing pitch limit. Contact aim assist can adjust the sweep without changing the sample.

The provisional profile in `packages/content/weapons/pilot.ts` maps 4 to 24 units/s of forward approach to a bonus fraction from zero to one. At full bonus, light gains 25% lunge displacement and 35% outgoing impulse. Heavy gains 40% displacement and 50% impulse. The motor clips the extra displacement against terrain. The follow-up tuning pass raised the heavy base push from 14 to 18. Damage, sweep reach, timing and weak/strong impulse flags retain their existing values. The character adapter applies the defender's post-damage health multiplier to the resulting impulse.

Snapshots carry the fraction in the swing after activation. Replay uses the captured value for all later lunges and contacts. A legacy snapshot restored after activation defaults to zero for that swing. Titan Strike uses its own profile.

Compared 480 practice ticks and 720 seeded match ticks with `af05334`. With bonuses disabled and the new field removed from the comparison, every state and ordered event matched. With tuning active, the two practice swings sampled zero and only the snapshot field differed. The seeded match first diverged at tick 311. The local heavy captured 0.5202 and added roughly 0.094 units of intended lunge that tick. The new position changed terrain contact and subsequent footsteps, landings and bot movement. Damage, launch and death events, ranking, candidate selection, the Titan outcome, terrain fractures and the physical entity stream matched.

## Pilot dash, pursuit and recovery inputs

Tap Shift to dash, or hold it for 180 ms to engage sustained jet thrust. Releasing after thrust engages does not dash. The threshold is configured by `shiftHoldThresholdMs` in `apps/client/input.ts`. An optional dedicated dash bind can be assigned in Input settings and is unbound by default. Existing custom parry and ability-cancel bindings keep their keys. WASD supplies the camera-relative dash heading. Forward and backward lean with pitch in flight, strafe stays lateral, and diagonals normalize. A press from rest follows camera aim. Grounded headings follow the terrain tangent.

The living pilot spends dash fuel before the jet checks its own per-tick cost. The motor applies the burst after ordinary acceleration and steering, then applies tether and field forces, gravity, the speed cap and terrain collision. The burst retains lateral velocity and reduces velocity aimed against the dash. An active Wrong Way blocks the pilot dash, and a pilot burst takes priority if both are requested on the same tick. Pilot dash readiness is independent of the practice equipment cooldown toggle.

Light swings keep their timing, lunge and attack restrictions while allowing jet, slides, Grapple and dash. Heavy commits movement from its telegraph through the active swing and recovery. Heavy whiff and failed parry still restrict jet and dash. Grapple keeps its regular anchor and action rules during combat. An empowered dash ends the originating heavy or parry movement commitment and any remaining swing from that action. Attack, gun and reload deadlines continue.

An accepted heavy sword hit on an opposing combatant or practice target and a successful parry grant one pursuit. Contact on tick N first allows use on N + 1. The grant lasts 24 eligible ticks and can outlast movement recovery. A press up to seven ticks before confirmation can be spent on the next legal movement tick. An unsuccessful request leaves the grant available for another press. Whiff, interruption, a new heavy or guard commitment, hostile launch, and life or phase resets clear the relevant pending input. A new heavy or guard, being parried or launched, and life or phase changes clear any older grant.

The provisional values are in `packages/content/combat/pilot.ts`. Normal dash adds 18 units/s for 15% of base fuel capacity. Pursuit adds 32 units/s for 7% and can bypass the nine-tick normal rearm once. Both retain 25% of opposing speed and use the existing 55-unit/s momentum cap. The profile also contains the seven-tick press buffer and 24-tick pursuit window.

During hostile steering recovery, a fresh directional Shift press spends 8% of base fuel and restores steering that tick. Once the hold threshold is reached, the jet can apply thrust. Emergency recovery leaves launch resistance, attack lock and rebound permission intact. Forced descent, plunge, mantle, Wrong Way and heavy or parry movement commitments still prevent this spend.

During the pilot launch window, a fresh Space press arms the next nine movement steps, including the press tick. The press is routed to rebound and its hold cannot turn into a mantle after expiration or consumption. A wall qualifies at `abs(normal.y) < 0.25` with inward speed strictly above 11. The motor carries 80% of tangential velocity and returns 82% of inward velocity outward, capped at 16. One qualifying collision consumes the launch right and emits the rebound cue.

The server owns pursuit grants. Snapshots carry dash readiness, the originating heavy or guard commitment, grant expiry and pending input. Replay restores these before processing unacknowledged input. A command gap suppresses fresh dash presses. Accepted dash cues carry the simulated direction, life revision and press sequence, so an authoritative confirmation can match an already played local cue. Remote players receive the cue with the regular event stream.

The comparison with `3f7c45e` first changes snapshot fields at tick 1. Practice first drops an obsolete sword commitment at tick 122. The seeded match first records a guard commitment in the dash capability at tick 146, preserving its tick-206 deadline. After normalizing those action fields and the obsolete sword brake flag, the 480 practice and 720 seeded match ticks match in state and ordered events, including the Titan round.

## Shared sword contacts

The pilot sword sweeps terrain, combat hurtboxes and bodies with the sword response component. Body membership and geometry are captured before any melee resolves. Contacts use stable entity IDs within each swing. If two pilots hit the same body that tick, the first in the existing rotating melee initiative supplies the response, and both swings record contact. Free bodies receive a bounded impulse. Health and the sword response are independent capabilities.

The rocket launcher, Dodgeball and Arc Shot install the flight response in their content definitions. A deflection follows the swing's locked direction, disengages scripted guidance, and clears active flight contact history. It retains the remaining range, lifetime, payload, original creator and lifecycle owner. Damage and launch credit follow the striker. Mirror uses its existing interception window and shares the two-redirection limit. Skyhook, Kickback and Courtesy Launch still select physical capabilities for fields, impulses and redirect surfaces.

## Equipment cards and death store

Pilots in FFA start with a limited-ammo SMG card and have permanent access to the pistol. The inventory holds cards in acquisition order and accepts duplicate types. Pickups append without changing the active weapon. Press E or scroll to cycle all held cards. Use 1–9 to select a card directly and 0 to select the pistol. Hold and release G to aim and sacrifice the selected card. The input settings also offer instant and toggle casting. The practice picker uses the same catalog and refills its two chosen presets on demand.

Each card contains one gun profile, finite loaded and reserve ammunition, and one sacrifice. Reloads transfer rounds from reserve, and a grounded slide preserves a loaded round. Spending the final round without reserve or committing a sacrifice consumes the card. Selection advances to the next surviving card in acquisition order, wraps at the end, and returns to the pistol when the inventory is empty. Card selection preserves the shared fire deadline. A card command identifies the selected instance, so delayed fire, reload, or sacrifice input cannot act on a different card. Rail uses its own charge state after its card has been consumed.

The death store opens from a confirmed local pilot death in live FFA. The match schedules an automatic respawn after eight seconds and the client releases pointer lock. The store opens on Armory and focuses the first affordable card for keyboard purchases and focuses Resume when the next life begins. The server validates each order against the current life revision, phase, deadline and credit balance before charging. If the round ends before the next respawn, the store shows the time to Titan selection and disables purchases. Confirmed purchases append to the next-life inventory and spawn in purchase order with full ammo. The first purchased card is selected on spawn. A pilot with no purchases receives a free starter. A card earned in the field or bought in the store drops on death with its exact ammo and instance ID. Free starter cards expire on death.

Sluice's seeded pickup routes and supplies draw from `packages/content/combat/equipment.ts`. The catalog holds the sacrifices, magazine counts, prices and field eligibility. Gun tuning lives in `packages/content/weapons/pilot.ts`. The revolver uses hitscan and the pipe launcher uses the existing ballistic sweep, bounce and explosion capabilities. Its opt-in fuse uses the flight lifetime, survives redirects, and detonates at most once. Local and remote views render the pipe shell with its own silhouette. Prediction advances the shell and waits for confirmed pipe damage and explosion events.

The Hardware and Firmware tabs use the same confirmed death-store orders. A mod order names the socket, its current contents and the quoted price. Hardware duplicates upgrade in place, and replacing a full socket requires choosing it and confirming. Installed mods survive death and apply to ordinary pilots in the finale. The practice range's Developer settings can edit all four sockets and refill HP and fuel.

Live FFA keeps the credit payouts and chip-based Titan ranking. Pilot max health is 100 with up to 20 additional HP from Reinforced Chassis. Supply units can drop equipment, credits, health and chips. At Titan deployment, surviving pilots keep their entire inventory and empty inventories receive a starter. The finale retains its existing objectives, Titan health formula and respawn duration.

### Equipment and economy trace comparison

The 480-tick practice and 720-tick seeded match traces were compared against the incoming two-card implementation before updating checkpoints. The incoming practice script opened with the pistol. The new script fired its selected Kickback shotgun on tick 1. Practice movement first changed at tick 106 after the changed weapon sequence. The match opened with the starter SMG and first changed local movement at tick 36 after the added card cast. Both match traces selected `bot-3` on tick 420, deployed Titan on tick 450 and awarded the pilots the win on tick 660.

## Snapshots and replay

`combat-snapshot.ts` stores local character component values and movement state. `entity-snapshot.ts` stores a single stream of physical entity rows, including remote fields, pads, reflective surfaces, ballistic state, contact cooldowns, timers, and attribution. Match snapshots carry that stream alongside operator poses, progression, terrain state, and ordered events. Pickup and supply views are match projections.

On receipt, the client restores terrain, the local character, and the physical entity stream, then replays unacknowledged commands for the current life revision. A remote field can pull the local motor, and a remote pad or reflector can redirect compatible movement during replay. Replica flights can push props during replay. Remote projectile damage and actor-attributed character launches, Titan contact damage and impulses, damage energy gains, terrain damage, score and round outcomes come from the server. Local Titan replay restores the five capability states including jump count, windups, locked direction, contacted entity IDs, plunge commitment, integer cooldowns and energy expiry. Charge, strike and slam start cues use life revision and input sequence to reconcile prediction with confirmation. Snapshots omit capability state when the entity lacks it. Surviving-pilot position pulses are frozen at sampling time and sent only in Titan's elimination snapshot. Eliminated players follow a living operator and can cycle targets with the bracket keys. Remote rendering interpolates entity positions by stable ID and steps across a change of reflection credit. The server retains pose history for hitscan rewind.

## Testing behavior

Use `composition.test.ts` for examples of test-only bodies, cross-owner interactions, stable collision ties, and snapshot replay. `abilities.test.ts` covers tuned movement and combat behavior. `apps/server/parity.test.ts` hashes the shared tick state and ordered events in the practice yard and through a seeded Titan round.

The pre-migration branch at `83d245f` already failed both checked-in hashes. The migration was compared with a fresh recording from that commit. Across 480 practice ticks and 720 match ticks, the compared movement, health, ordered events, ranking, supplies, progression, and fracture state matched. The revised hashes cover the grouped character state and physical entity stream. Separate scenarios cover the new emergent interactions. The same-face wall jump test now exercises both the current repeat-enabled profile and a profile that blocks repeated jumps. The Rift regression checks that a grounded tangent sweep clears the floor skin and still stops at cover.


## Starting pistol trace comparison

Compared 480 practice ticks and 720 seeded match ticks with `9cfe760`. As a control, restoring rifle stats and normalizing the pistol ID to `rifle` reproduced every recorded state and ordered event byte for byte. With pistol tuning active, the first practice hit dropped from 9 damage to 7, and the pilot's opening shots moved from ticks 1, 9 and 17 to ticks 1, 16 and 31. The four practice drone rifle shots stayed at their original ticks. Fewer pistol shots advanced the shared spread sequence fewer times before switching, so the first rocket still fired at tick 84 and detonated at tick 105 instead of 106. That shifted the rocket's self-impulse and subsequent movement.

The seeded match recorded 84 pistol shots in place of 159 rifle shots. The FFA ranking first differed at tick 415 and the candidate changed from `bot-2` to `bot-3`. Selection, Titan activation and the end of elimination still occurred at ticks 420, 450 and 660. Fracture state and the physical entity stream matched throughout the match.

## Titan trace comparison

The 480-tick practice checkpoints stayed identical. We compared all 720 match ticks with the previous revision. After dropping the four obsolete HUD fields from the earlier recording, movement, health, progression, ranking, entities and ordered events matched through all 419 live FFA ticks. Both traces selected the same candidate at tick 420 with the same ranking. The redesigned boss phase starts at tick 450, uses leap and charge cues in place of the cannon and volley events, and resolves at tick 660. The new elimination deadline awards the win to the pilots with survivors. Match checkpoints include the updated wire projection, so the removal of the HUD fields also changes the FFA checkpoints.

## Titan tuning and presentation

The authored values live in `packages/content/mechs/titan.ts`. Simulation rounds action times to 60 Hz ticks.

| Capability | Starting values |
| --- | --- |
| Motor and Leap | 6.4 standing height, 5.9 crouched height, 1.18 radius and mass 7. Run and air speed 12, ground acceleration 60, friction 24, air acceleration 22, gravity 12 and momentum cap 60. A ground leap targets 9 units of height. One extra jump per landing gives at least 14 vertical speed and adds up to 7 horizontal speed. |
| Strike | 125 damage, 5.5 reach, 50° half-angle, 0.7 sweep radius and 2 units of lunge. Windup and active phase are each 0.12 s within a 0.85 s attack cycle. Launch impulse is 16 and a parry opens a 0.25 s attack lock. |
| Rocket Charge | 0.18 s windup, 55 speed for 0.48 s, 4 s cooldown, 65 damage, 20 launch impulse and 120 terrain stress on obstruction. The movement exit carries 60% velocity and a blocked exit has 0.25 s recovery. |
| Cataclysm | 2 units minimum planned drop, 3 s cooldown and 0.22 s recovery. Descent accelerates from 14 toward 48 at 64 units/s², with horizontal speed capped at 10. Impact speed scales radius from 7 to 11, damage from 50 to 110, terrain stress from 100 to 220 and launch impulse from 12 to 20. The preview shows the minimum-radius footprint. |
| Seismic Strike | One empowered swing every 12 s. Direct damage is 160 and the first valid un-parried contact adds a radius-5 blast with center damage 45 and launch impulse 8. Each victim takes at most one damage payload from the swing. |
| Overdrive | Hostile damage totaling 30% of max health fills the meter. Six active seconds grant 1.25× movement acceleration, 1.2× outgoing launch impulse, 0.5× eligible incoming strong impulse and 1.5× mobility cooldown progress. Activation produces a radius-7 impulse wave with center impulse 10. |

Titan uses the same pilot rig with a 6.4 / 1.72 uniform scale at the feet. Its torso and head use cached humanoid colliders. Head contacts deal ×1 damage. The crouching torso follows the shorter motor instead of scaling the pilot's full crouch. Foot planting, sword attachments and cosmetic ragdoll shapes follow the rig scale. The third-person camera uses an 11.5-unit collision-clamped boom and the same yaw and pitch as Rocket Charge. The existing pilot weapons, drone, movement animation and death effects remain available to ordinary pilots.

## Titan playtest checks

The browser suite exercised the solo FFA transition, pilot-side practice and the four-opponent Titan practice. The Colyseus check used one Chromium player and seven scripted peers at 120 ms simulated RTT. The browser player became Titan, activated Rocket Charge and rematched. A separate three-seat check at the same latency confirmed that an eliminated browser player followed a living operator and could cycle targets. A deterministic combat test drives both roles' strikes into each other on the same tick and checks the draw. The bridge test lands Cataclysm on the west leaf and checks the warning and authoritative collapse.

A seeded bot-only run used Normal difficulty and seed 17. Chase time counts ticks when every living pilot was more than seven units from Titan. Strike damage includes empowered melee. Mobility damage combines charge and slam.

| Mode | Pilots | Duration | Winner | Pilots eliminated | Chase time | Strike / mobility damage | Charges / slams |
| --- | ---: | ---: | --- | ---: | ---: | --- | --- |
| Elimination | 1 | 9.1 s | Titan | 1 | 7.0 s | 72.5 / 27.5 | 2 / 1 |
| Elimination | 4 | 16.2 s | Pilots | 1 | 15.1 s | 77.6 / 22.4 | 4 / 1 |
| Respawn | 1 | 25.4 s | Pilots | 2 | 21.9 s | 172.5 / 27.5 | 6 / 1 |
| Respawn | 4 | 16.2 s | Pilots | 1 | 15.1 s | 77.6 / 22.4 | 4 / 1 |

These runs cover a single seed. Human balance and a win-rate sample remain unverified. The four-pilot fixture spent most of the round outside strike range.

### Performance sample

The same machine ran one 30-frame trial per scenario at 768 × 432, low quality, with headless Chromium and SwiftShader and a 10-frame warmup. The comparison used revision `735c9fc` and the Titan implementation. Each value below is the baseline followed by the Titan build. The Titan redeploy fixture restarts the match twice while reusing the renderer.

| Scenario | FPS | Median CPU frame | Median simulation | Median draw calls |
| --- | --- | --- | --- | --- |
| Practice | 1.69 → 1.62 | 14.1 → 16.3 ms | 0.5 → 0.8 ms | 77 → 77 |
| Dense combat | 0.73 → 0.89 | 59.3 → 36.5 ms | 16.1 → 9.6 ms | 119 → 119 |
| Rematch scene | 0.94 → 0.97 | 30.2 → 30.9 ms | 8.6 → 6.5 ms | 115 → 115 |
| Titan redeploys | 2.26 → 2.11 | 15.9 → 13.3 ms | 3.7 → 2.5 ms | 33 → 31 |

In the redeploy scene the shared rig increased the measured geometry count from 43 to 55, while estimated geometry bytes fell from 9.14 MB to 8.76 MB and estimated texture bytes were 18.55 MB in both runs. Startup transferred one fewer asset and about 197 KB less. The short software-rendered sample shows the resource footprint after two redeploys. It does not establish hardware frame rates or long-run retention.
