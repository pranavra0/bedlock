# BEDLOCK — Combat, Flight & Weapon Feel

**Implementation specification · Combat overhaul**  
**Audience:** Claude Code / gameplay engineering  
**Scope:** Pilot movement, swordplay, gunbot weapons, projectile interactions, bots, and combat presentation.  
**Repository:** https://github.com/pranavra0/bedlock

## 0. Implementation mandate

Implement a substantial, coherent combat overhaul in the existing game. This is a design specification, not a request for a proposal, a list of experiments, or a collection of isolated tuning changes. The objective is a playable realization of the vision below. Make the necessary changes across simulation, input, animation, audio, VFX, and presentation together.

Use judgment where the spec leaves details open. Prefer a compelling playable result to rigid adherence to provisional numbers. Do not wait for approval of every parameter or turn this into a succession of tiny experiments. Preserve the established architecture where it serves the design, but refactor mechanics that obstruct it. Remove superseded rules rather than layering new rules over old ones.

Read `AGENTS.md`, `docs/gameplay-simulation.md`, and `ART_BIBLE.md` before implementation. The repository is the source of truth for current behavior; this document describes the desired behavior. If the repository has changed since this document was written, reconcile the intent with the current implementation.

### Engineering and testing philosophy

- Prioritize making the game feel good. Spend the majority of effort on the actual mechanics, animations, sound, and effects players experience.
- Do not write an elaborate framework, generic state machine library, configuration UI, exhaustive validation layer, or speculative abstraction for this overhaul. Use existing ECS capabilities and straightforward code.
- Avoid overly defensive implementation: no redundant guards for impossible internal states, duplicated invariants, silent fallbacks, catch-all exception handling, or elaborate test scaffolding merely to make the patch look robust. Preserve legitimate boundary validation, collision safety, and multiplayer authority.
- Do not create a large matrix of tests pinning every balance constant, intermediate tick, visual effect, or implementation detail. Use a small number of meaningful interaction/regression tests for mechanically important behavior, especially prediction parity, collision, action transitions, and damage ownership.
- Update existing tests to match intentional design changes. Investigate real parity failures rather than blindly refreshing hashes. Follow the repository's prescribed `npm test`, `npm run build`, and `npm run test:browser` checks; if environmental limitations prevent a check, report it accurately. Do not spend disproportionate effort on unrelated legacy failures.
- Actually launch the game and play or exercise representative fights where the environment allows. Visual and audio behavior cannot be validated by unit tests alone. Do not claim subjective playtesting or audio verification if it was not possible.
- Deliver a cohesive implemented pass, with a concise summary of gameplay changes, key tuning decisions, verification performed, and remaining limitations. Do not deliver only a design document.

## 1. The vision

Bedlock is a physics-driven third-person anime combat shooter. It should combine the fluid traversal and momentum of a movement shooter, readable melee mind games, and the expressive physical interactions of TF2's Soldier. GunZ, Deadlock, Titanfall, Devil May Cry, and arena fighters are inspirations for their design principles, not mechanics or assets to copy literally.

The player should feel like an agile anime action protagonist: they boost across an arena, fire a shoulder-mounted gunbot, intercept an enemy with a sword, deflect a rocket, launch an opponent upward, and follow through with gunfire or pursuit. The result should be coherent competitive combat, not a scripted combo spectacle.

**Fast traversal. Deliberate combat. Continuous flight. Explosive physical interactions.**

The game has four pillars:

| Pillar | Purpose | Skill expression | Limiting factor |
|---|---|---|---|
| Movement | Establish, pursue, or escape position | Trajectory, momentum, braking, fuel | Inertia and fuel |
| Sword | Create openings and displace enemies | Spacing, attack selection, timing | Reach and commitment |
| Gunbot | Apply pressure and exploit openings | Aim, prediction, weapon choice | Accuracy, ammo, commitment |
| Defense | Reverse predictable offense | Anticipation, spacing, resource choices | Timing and recovery |

Execution should be forgiving; decisions should be demanding. Complexity must come from interactions among a small set of verbs, not from multiplying controls, meters, special cases, or cooldowns.

### Non-negotiable design constraints

- **Keep persistent jetpack thrust.** Do not replace flight with a dash-only or burst-only system. Continuous controlled flight is fundamental to the future of the game.
- Keep manual aiming and camera control. No permanent hard lock-on or automatic camera tracking.
- Keep physical projectiles and meaningful sword deflection. Do not default to hitscan for the core roster.
- Preserve the independently mounted gunbot and its existing deploy/recall mechanics. Do not convert the pilot into a conventional gun-versus-sword weapon-switcher.
- Do not introduce a separate stamina meter, universal damage-induced slow, arbitrary proximity-based combat speed cap, invulnerability dash, or extensive new ability kit.
- Keep multiplayer simulation authoritative and deterministic. Presentation may exaggerate the feel of contact but may not freeze simulation, input, or mouse aim.
- Do not undertake map redesign, progression redesign, major roster expansion, or a Titan overhaul. Maintain their compatibility with shared mechanics. Combat is the focus.

## 2. Continuous flight: speed with commitment

### Desired behavior

Bedlock should support both precise, low-speed aerial fighting and high-speed traversal. The difference should emerge from physical movement, not an explicit mode toggle. A pilot moving quickly should have a meaningful trajectory, not the ability to instantly change direction at full speed. A pilot slowing down should regain fine control.

Separate the properties of movement: maximum speed, acceleration, lateral turning authority, braking, and endurance. Do not simply reduce all movement values.

### Implement

- Retain continuous thrust while boost is held, including aimed flight and existing fuel consumption. Make sustained flight powerful but not indefinitely available.
- Make turning authority diminish smoothly with speed. At low speed the pilot can adjust precisely; at high speed changing the velocity direction requires time, braking, or a dash. Preserve momentum through release, jumps, wall kicks, slides, and ordinary transitions.
- Provide effective intentional braking through opposing movement/thrust input, without snapping velocity to zero or requiring a new key. Distinguish braking from rapid lateral redirection.
- Preserve useful vertical control. The pilot must be able to hover briefly or adjust elevation within fuel limits, intercept an aerial opponent, and land intentionally. Avoid making low-speed flight feel unresponsive.
- Retain directional dashes as discrete, fuel-consuming trajectory corrections. Dashes are not the replacement for thrust and do not grant invulnerability. Make their directional effect immediate and readable.
- Make fuel a shared movement economy. Boost and dash compete for the same resource. Favor ground refueling over airborne refueling and maintain a clear delay after expenditure. Do not prevent ordinary sword attacks, parries, or gunfire at zero fuel.
- Preserve existing plunge, sliding, wall-jump, and landing behavior unless changes are needed for consistency with the new flight model.

### Action commitments

Normal flight and hip-fire should allow full movement freedom. ADS may modestly reduce lateral thrust redirection to trade precision for maneuverability; avoid a blunt speed cap. Light strikes should retain momentum. Lunges commit to an approach. Heavy attacks and parries should temporarily limit acceleration, sharp redirection, and dash access, but retain existing velocity and useful aerial control. Air melee hang (see `docs/air-melee-spec.md`) slows both pilots after an airborne hit but never takes control away.

Use a single clear set of action constraints shared by movement and combat. Avoid independent competing locks. A player should know whether a dash or boost is unavailable from their action state.

### Tuning direction (not fixed requirements)

The reviewed code used run speed 8, dash 18, jetpack soft speed 35, max speed 55, thrust acceleration 42, fuel capacity 100, consumption 31/s, ground regeneration 41/s, air regeneration 13/s. Keep ground movement snappy. A reasonable first integrated pass is soft flight speed around 26–30, maximum around 40–48, slightly lower thrust acceleration, and a smooth speed-dependent turn curve. Preserve faster momentum from launches, ramps, dives, or other legitimate forces within the shared safety limits. Consider consumption around 35–38/s, lower air regeneration, and a longer refuel delay. Tune by feel, not by treating these values as acceptance thresholds.

## 3. Swordplay: reliable contact, meaningful choices

### Core vocabulary

Keep the existing inputs: tap for light/lunge, hold for heavy, separate parry, plus movement and gunfire. No additional mandatory sword mode or combo buttons.

| Action | Purpose | Counterplay |
|---|---|---|
| Light slash | Reliable close-range attack; interrupts exposed heavy preparation | Spacing, evasive movement, counterattack |
| Lunge | Close distance and intercept moving opponents | Readable parry, timely dodge, cover |
| Heavy slash | Powerful, directional displacement and follow-up opportunity | Parry, interrupt before commitment, evade |
| Parry | Punish committed melee | Light attack, gunfire, delay |
| Deflect | Redirect incoming physical projectiles using an active blade | Timing, angle, limited active time |

### 3.1 Make ordinary sword contact reliable

Replace or improve the current narrowly oriented multi-ray collision approach as needed to represent a generous three-dimensional frontal sword volume. The precise implementation is open; the important property is reliable contact matching the apparent strike.

- Give light attacks wide horizontal coverage with reasonable vertical tolerance. Give heavy attacks a distinct, substantial vertical/forward volume. Aerial attacks should naturally reach opponents above and below the pilot within a sensible cone.
- Account for relative motion of both participants across the active interval. A sword crossing an enemy between ticks should register rather than require endpoint coincidence. Reuse the relative-motion sampling approach in `sweeping-strike.ts` where applicable.
- Favor the actual nearby target when their position is plausibly inside the strike. Close opponents should be forgiving to hit even when the camera is slightly offset. Do not hit behind the player or through cover.
- Keep one damage application per target per swing. Allow intended multi-target hits within the volume, but do not allow accidental repeated damage from contact samples.
- Preserve simultaneous contact collection before hit resolution; don't make a mutual strike depend on arbitrary iteration order.
- Align blade animation, visible arc, and authoritative volume. Effects may exaggerate motion but may not imply a significantly different reach.

A useful starting point from the reviewed 3.4/3.8 reach and 0.34 sweep radius: light reach near 3.8–4, heavy near 4.3–4.5, radius near 0.5, light active time near 0.15–0.17s. Adjust for actual scale and animation.

### 3.2 Contextual lunge and soft targeting

The sword should help the player execute a plausible attack, not choose the fight for them. No camera snapping or persistent lock-on.

When tapping melee:

1. If a plausible opponent is already within ordinary strike range, prefer a light attack.
2. Otherwise, acquire a valid opponent near the crosshair and within lunge range. Score alignment, distance, and clear path, with a deterministic tie-break.
3. Predict a short distance ahead using target velocity; limit the prediction to a credible interception point.
4. Commit to a bounded approach with limited early guidance toward the acquired target. Account for inherited velocity instead of adding uncontrolled extra displacement.
5. Lock trajectory and strike direction before contact. The last portion of the attack is committed and can be evaded or parried.
6. Activate the blade late in the approach and sweep relative motion during contact. Stop at a sensible offset from the opponent or upon terrain collision. Do not pull through walls, teleport, or chase targets indefinitely.

An acquired target can dodge, move out of the feasible intercept envelope, or use terrain. Do not continually reselect targets mid-lunge. If the target disappears, continue the last reasonable committed direction or end the approach cleanly; do not invent a new attack.

The lunge should not become a parryable attack invisibly. Distinguish it from a plain light slash with a clear startup sound, body pose, and forward motion. Give the target time to read an incoming lunge at longer ranges; do not make the entire sequence a 130 ms reaction test. Close-range lunge acquisition should not accidentally turn ordinary lights into committed lunges.

Start with an acquisition half-angle around 20–24 degrees and a base range around 8 units, extending with approach momentum within a bounded maximum. Scale assistance down at longer distances. Tune guidance and timing together with parry readability.

### 3.3 Heavy attacks, momentum and cancels

Heavy strikes are the main committed offensive tool. They should have a clear anticipation phase, an irreversible commitment point, active contact, and meaningful recovery. Hold the existing melee input to charge. Releasing early produces the ordinary light/lunge behavior; after the visible commitment threshold, the heavy resolves. If supporting feints, allow a deliberate dash cancel before commitment, costing existing fuel. Do not allow cancels after commitment, free repeated feints, or a new dedicated input.

Make the heavy warning occur early enough to be recognized during fast fights, using both animation and sound. A total windup around 0.45–0.50s with a warning beginning around 0.08–0.12s is an initial direction. The early preparation and irreversible commitment cues must remain distinguishable. A light hit may interrupt a vulnerable windup; once committed, a heavy should not be invalidated by arbitrary light damage unless the existing combat rule explicitly intends it. Choose one consistent rule and make it legible.

Heavy attacks should launch opponents in an aim-influenced direction using the existing directional launch mechanics. Upward launches enable air pursuit and lateral launches establish space. A heavy aimed steeply down at an airborne opponent is a spike (see `docs/air-melee-spec.md`). Use momentum to enhance displacement, visual weight, or reach more than raw damage. Do not create a runaway damage multiplier for already-fast players.

Allow successful contacts to flow into follow-up gunfire and controlled pursuit sooner than a missed heavy. A whiff should create a tangible opening, not an unnecessarily long immobilization. No unrestricted animation-cancel meta.

## 4. Parry: anticipation rather than frame-perfect reflexes

Retain the simple default rule: **parry counters committed heavy attacks and lunges; ordinary lights and gunfire beat parry.** Do not add a block stance or separate perfect-parry input. This retains a low-risk close-range attack and an important reason to alternate between sword and gun.

A parry has three readable stages:

- **Active:** a visible defensive stance/arc and recognizable onset cue. The defender can intercept a committed melee attack; gunfire is suspended during this state. No generic invulnerability or automatic bullet reflection.
- **Success:** interrupt the committed attacker, briefly constrain their actions, and provide the defender an immediate meaningful punish opportunity. Clear the defender's own recovery promptly. Use existing punish targeting assistance so a legitimate counterattack is reliable without manual pixel-perfect aim.
- **Whiff:** a short, clear recovery and blade lock plus cooldown. Normal movement and gunfire should return promptly after the active phase. The missed parry is punishable without leaving the defender helpless for an entire fight.

Make the window generous enough for humans to use under real match conditions. Current reviewed timing was a 250 ms active window, 1.2s cooldown, 500 ms whiff blade lock, and 600 ms stagger. A 0.35–0.45s active window, longer cooldown around 1.6–2s, and brief stagger/punish window are useful starting points. Adjust against real telegraph durations, not independently. The defender should be able to recognize the attack, choose parry, and catch its committed contact; a poorly timed parry should still miss.

Keep the existing broad spatial parry behavior unless a clearly readable facing rule is necessary. Avoid introducing precise directional guarding. Successful parries must remain legible in multi-actor fights, and should not cancel unrelated attackers or grant indefinite recovery immunity.

## 5. Gunplay: immediate ballistic feel, physical ordnance

Keep the existing weapon roster. Improve all five weapons instead of adding more. Separate two projectile philosophies while using the same underlying flight architecture:

- **Ballistic bolts (pistol, SMG, shotgun, sniper):** quick enough that aiming feels largely immediate at intended distances, with some meaningful prediction during very fast flight. Preserve physical flight and deflectability.
- **Physical ordnance (rocket launcher, future slow projectiles):** visibly occupies space and rewards prediction, avoidance, interception, and intentional reflection.

Increase ordinary bolt speed where needed, especially pistol and SMG, without making every weapon identical. Reduce excessive random spread; prefer accurate hip-fire at intended ranges and readable, predictable recoil. ADS gives precision but is not a prerequisite for close combat. Avoid hidden aim magnetism for mouse gunplay as a baseline. Preserve falloff, ammo, reloading, weapon selection, and the gunbot lifecycle.

Reconcile the camera crosshair with the actual shoulder drone muzzle. Retain camera-ray targeting and muzzle clearance checks. If a nearby obstruction prevents the projectile from reaching the aimed point, communicate it unobtrusively; do not shoot through it or leave a misleading crosshair. Show immediate local shot feedback and clear authoritative hit confirmation without doubled effects.

| Weapon | Desired behavior |
|---|---|
| Pistol | Dependable, accurate, crisp rhythm; usable throughout movement and sword exchanges |
| SMG | Aggressive pursuit and tracking pressure; controllable recoil rather than large random misses |
| Shotgun | Devastating close-range burst, excellent for exploiting sword openings; coherent pellet presentation |
| Sniper | Precise interception of committed flight paths; clear release and high-confidence hit feedback |
| Rocket launcher | Spatial prediction, splash, displacement, aerial interception, self-propulsion; signature weapon |

### 5.1 Gunbot and sword concurrency

The pilot does not hold the gun; use that fact. Adopt selective concurrency with simple action-based restrictions:

| Pilot state | Gunbot firing |
|---|---|
| Running, sliding, boosting, ordinary recovery | Allowed, subject to normal weapon readiness |
| Light slash | Allowed |
| Lunge approach / contact | Allowed, subject to normal aim and readiness |
| Committed heavy windup and active strike | Suspended |
| Heavy connects | Permit a prompt follow-up once contact resolves; normal ammo/rate limits still apply |
| Heavy misses | Briefly suspended through whiff recovery |
| Active parry | Suspended |
| Parry succeeds | Prompt follow-up permitted after short success recovery |
| Parry whiffs | Resume after active parry; the pilot is open (blade and dash locked) |
| Staggered | Temporarily suspended by the existing attack lock |
| Drone deployed / unavailable | Existing drone availability rules still apply |

Implement this through shared action policy, not a collection of unrelated boolean checks. Preserve the existing buffered input semantics and avoid granting bonus shots or bypassing rate/reload on a successful sword contact.

Gunfire should apply pressure; sword attacks should establish position and openings; gunfire should then exploit them. The combination must not make holding fire during sword attacks an automatic win. Tune damage and repeat intervals together. Existing nominal base damage (light 26, heavy 44, shotgun 49, rocket 55 against 100 health) already allows substantial burst. Do not indiscriminately buff both weapon and sword damage. Avoid unavoidable full-health kills from a single routine confirmed opener.

## 6. Rocket launcher: the signature weapon

Move the launcher away from slow artillery and toward TF2 Soldier-style direct combat. It should be effective in open aerial encounters without becoming a near-hitscan explosive.

### Mechanics

- Substantially increase projectile speed from the reviewed 28 u/s. Start near 48–55 u/s, preserving enough flight time to predict and deflect. A modest collision radius increase is acceptable if direct hits otherwise feel unreliable.
- Favor stronger direct contact and near-center splash over an enormous uniform damage radius. The reviewed radius of 10 units is already large relative to the pilot. A radius around 8–9, with clear falloff and terrain occlusion, is a starting point. Preserve the difference between a direct hit and edge splash.
- Make explosive displacement satisfying and directional. Direct airshots should be mechanically and audiovisually distinct, without requiring a large arbitrary airborne damage multiplier. Stronger contact impulse or an especially clear airshot cue can provide the reward.
- Support rocket jumping through ordinary physics. Shoot a nearby surface beneath or behind the pilot to receive a meaningful self-impulse at the cost of ammo and moderate self-damage. Do not add a separate rocket-jump key or special movement mode. Allow persistent thrust to carry and redirect the resulting trajectory.
- Ensure self-propulsion is actually useful: self-blast should not unnecessarily lock the pilot in involuntary enemy-launch recovery. Keep self-damage, blast contact, and impulse behavior independent. Balance self-impulse against fuel and existing displacement limits; do not invent a free movement exploit.
- Increase rate, magazine, damage, or impulse only insofar as they support the resulting weapon identity. A reasonable starting set is 4 rounds, roughly 1.0–1.1 shots/s, 2.2s reload, damage near 55–65, stronger centered impulse, and self-damage scale near 0.30–0.40. These are provisional, not cumulative mandates.

### Reflection

Keep the sword's ability to reflect physical projectiles. Fast ballistic bolts can be deflected opportunistically as a short defensive slice during a swing. Rockets are individually readable threats that can be deliberately redirected. Do not introduce an indefinite shield or a new input.

Use a consistent contact ordering for blade/projectile interactions, accounting for fast movement and preventing an already-resolved impact from being retroactively reflected. A valid deflection transfers damage attribution to the reflecting pilot, preserves an appropriate flight speed, redirects the projectile toward the blade aim, and retains projectile identity/lifecycle semantics. Respect the existing bounded reflection count. A reflected rocket must still feel like a fast rocket; review the existing reflection speed cap with the new projectile speeds.

### Visual effect: illustrated missile wake

Replace the current small cone/exhaust-only appearance with a strong anime projectile silhouette. This is part of the deliverable, not a future polish task.

- Bright, compact, white-hot rocket core with graphic edges; short, tapered warm exhaust.
- Directional elongated speed streaks, thin enough not to obscure the projectile itself.
- Persistent, world-space smoke wake, emitted by distance traveled rather than per render frame. Irregular, stretched illustrated cloud clusters with bright surfaces, cool blue-gray shadows, shear and turbulent breakup. Avoid generic translucent circles.
- Use the existing stylized art palette and rendering conventions. Reuse pooled particles/meshes or efficient batched rendering; bound lifetimes and counts. Trails remain behind the projectile and fade naturally after impact; no stale trail across ID reuse or match reset.
- Reflection creates a sharp star-like contact flash, a kink in the trail and a clear ownership/color change. Leave the prior trail in the world instead of recoloring its entire history.
- On impact, an immediate orange-white flash and pressure ring give way to chunky illustrated expanding smoke and debris. Preserve the existing explosion system and improve its launcher preset as appropriate. Keep smoke from masking opponents or actual danger radius.

## 7. Momentum, displacement and recovery

Treat movement forces consistently across sword, rockets, dashes and other abilities. Distinguish voluntary propulsion, committed attack movement, and involuntary displacement. They should cooperate rather than repeatedly overwrite each other.

- Preserve existing velocity unless a clearly defined action redirects it. Do not replace momentum with scripted stationary poses.
- Heavy sword and rocket impacts should create an advantage by changing trajectory, not by imposing long periods of total input loss.
- After a meaningful launch, restore control quickly enough that the defender can influence the resulting trajectory. Consider fuel-consuming dash recovery once the initial hit reaction has elapsed; this should be a deliberate tradeoff, not an instant unconditional cancel of every launch.
- Build on existing launch resistance, impulse budget, and reduced repeated impulses. Repeated launches within a short period should have diminishing disruptive effects, while legitimate damage can still apply. No infinite stagger loops. Air exchanges are bounded by the hang cap, and a launched pilot can always tech.
- Preserve self-impulse use cases and existing ability/Titan interactions. Do not globally alter every body or projectile to solve a pilot-specific problem.

The goal is an advantage that can be exploited, not a guaranteed combo: heavy launch → shotgun or rocket follow-up → defender redirects, dashes, or lands. A skilled defender should sometimes convert their trajectory into a counterattack.

## 8. Presentation: make the mechanics readable and satisfying

Presentation is gameplay. Implement it alongside the mechanical changes. Read `ART_BIBLE.md`; maintain Bedlock's industrial anime style, selective outlines, motion-driven effects, and clear silhouettes. Do not substitute screen shake and excessive bloom for meaningful contact.

### Animation, effects and timing

Each significant action has anticipation, commitment, release, contact, consequence, and recovery. Light slashes may compress these stages; heavy attacks and lunges must communicate their timing distinctly.

- Light sword: fast readable sweep, compact contact flash, minimal follow-through.
- Lunge: forward lean, unmistakable ignition/start cue, committed trajectory, stretched motion streaks, clear blade release.
- Heavy: visible windup, distinct commitment cue, substantial follow-through and directional victim reaction. Keep the active arc consistent with collision.
- Parry: recognizable defensive silhouette and brief arc, distinct start/success/failure cues; success has a sharp impact flash and metallic clash.
- Gunbot: weapon-specific recoil, bracing, venting, reload and recovery animations. The rocket launcher should visibly kick the drone; shotgun and sniper need distinct physical responses.
- Flight: readable acceleration, braking, dash, and hostile launch effects. Distinguish voluntary thrust from involuntary displacement.

Reuse existing presentation hitstop and feedback rather than escalating all durations. The reviewed values already include about 105 ms light, 300 ms heavy and 165 ms parry presentation holds. Review whether they communicate contact without appearing to interrupt ongoing movement. Simulation, input, network ticks, and camera aim must continue.

### Sound design (core scope)

Do not treat audio as an optional final pass. The existing audio infrastructure already supports samples, synthesized cues, positional attenuation, stereo panning and hit confirmations. Build upon it. Give each important action a distinguishable sound identity rather than pitching the same boost or sword sample repeatedly.

| Event | Sound direction |
|---|---|
| Light slash | Crisp metallic air cut; tight contact separate from swing |
| Heavy preparation / commitment | Rising tension, then decisive metallic cue |
| Heavy contact | Layered bass crack, sharp transient and short resonant tail |
| Lunge | Short ignition rush and blade release, distinct from dash |
| Parry active / success / whiff | Brief guard ring; unmistakable resonant clash; collapsing miss cue |
| Deflection | Bright ricochet with directional/pitch motion |
| Pistol / SMG | Clean rhythmic shots; distinct automatic texture |
| Shotgun | Broad, heavy transient and mechanical tail |
| Sniper | Focused sharp crack, short powerful body |
| Rocket fire / flight / explosion | Deep launch thump; spatial rushing exhaust; violent impact and debris decay |
| Jetpack | Ignition, continuous textured sustain, cutoff and low-fuel behavior |

Use available licensed/project-owned audio assets or original synthesis/procedural layers as practical. Do not claim to have acquired or generated external samples that are not present. If suitable assets are absent, create a meaningful procedural improvement and document asset gaps.

Local shots and authoritative hit confirms should be immediate and distinct. Nearby enemy heavy/lunge warnings, parries and approaching rockets must remain audible over sustained jetpack noise. Mix and prioritize voices; avoid audio spam in FFA, uncontrolled clipping, or duplicate predicted/confirmed sounds. Continuous flight audio should have a clear lifecycle and stop on reset/death. Spatial cues should communicate direction without making important nearby warnings too quiet.

## 9. Bots: a useful opponent, not the balance target

Offline play should provide representative fights. Do not balance the entire combat system around the current gun-oriented bot behavior.

The reviewed bots sample opponents at regular intervals, calculate torso aim, apply relatively small angular errors, maintain a preferred range (roughly 19 units for most guns, 8 for shotgun), and schedule parries using internal heavy timing. Humans do not have this information or perfect angular response.

- Add human-like bounded angular tracking, persistent aim error/drift, reaction and reacquisition delays after sudden movement or loss of visibility. Difficulty should vary tracking quality, decision timing and aggression, not simply give bots implausible aim or privileged parry timing.
- Make bots recognize the same observable heavy/lunge cues as a player, then react with profile-dependent delay and imperfect decisions. Do not schedule an exactly timed parry from the opponent's private start tick. Existing seeded randomness should remain deterministic.
- Add a small set of distinct fighting tendencies using existing bot strategy/configuration, not a new AI framework: melee-oriented duelist, gun-oriented skirmisher, aggressive aerial hybrid, and rocket-oriented combat where the loadout permits. Give duelists reasons to close distance and remain engaged rather than every bot defaulting to the same medium-range strafe.
- Bots must obey the same movement, fuel, attack, weapon, and recovery rules. Avoid special bot-only buffs or hidden player nerfs.
- Preserve map navigation and match objectives. Adapt their choices to revised combat without a map overhaul.

## 10. Architectural integration

Bedlock uses a shared fixed 60 Hz simulation across practice, local matches, authoritative multiplayer and prediction. Preserve it. Prefer composition of existing capabilities rather than hard-coded weapon IDs throughout shared systems.

| Area | Existing locations to inspect and adapt |
|---|---|
| Pilot movement | `packages/shared/movement/pilot.ts`, `locomotion.ts`, `motor.ts`, `plunge.ts` |
| Sword and weapon content | `packages/content/weapons/pilot.ts`, `projectiles.ts`; `packages/content/combat/pilot.ts` |
| Combat action coordination | `packages/shared/combat/weapons.ts`, `motion.ts`, `recovery.ts`, `reaction.ts`, `combatant.ts`, `components.ts` |
| Swept contacts and displacement | `packages/shared/combat/sweeping-strike.ts`, `hitboxes.ts`, `spatial.ts`, `impacts.ts`, `projectiles.ts` |
| Gunbot / aim | `packages/shared/combat/drone.ts`, `pilot.ts`, `aim.ts` |
| Snapshots and events | `packages/shared/combat/combat-snapshot.ts`, `entity-snapshot.ts`, `presentation.ts`, `events.ts`; match protocol/snapshots |
| Bots | `packages/shared/match/bot.ts` |
| Client presentation | `apps/client/combat-view.ts`, `flight-view.ts`, `wake-view.ts`, `impact-feedback.ts`, `rendering.ts`, `camera.ts` |
| Audio / explosions | `apps/client/audio.ts`, `impact-audio.ts`, `explosion-view.ts`, `explosion-presets.ts`, `explosion-meshes.ts` |

These paths reflect the reviewed repository; inspect current files before editing. Centralize gameplay tuning in content where practical and preserve the existing movement-profile layout where migration is unnecessary. Use existing capability types for new behavior where they fit; add a small capability only when a genuinely reusable mechanic requires it.

### Prediction and authority

- Target-assisted movement is network-sensitive. Use deterministic target selection and bounded guidance from available snapshot poses, or a server-validated target choice with matching prediction state. Do not rely on client-only render interpolation for simulation. Store the minimum necessary lunge/commitment state in snapshots so rewind/replay reproduces action behavior. The server must validate target eligibility, range and line of sight; client-provided IDs cannot authorize damage.
- Preserve fixed tick phase ordering, deterministic ties, shared contact collection before resolution, and server authority for damage, projectile ownership, terrain and match state. Ensure late lunge guidance, muzzle clearance and reflection use simulation positions.
- Keep rendering caches, trails, sound voices, and camera embellishments client-side. Distinguish predicted presentation from authoritative confirmation, deduplicate events, and reconcile without visibly replaying major effects.
- Follow existing entity lifecycle/reset rules. If a change adds network-relevant state, update the existing snapshot and replay paths coherently; do not create parallel state representations or duplicate rules for offline versus multiplayer.

## 11. Completion criteria

The overhaul is complete when the following behaviors are actually implemented and demonstrable. These are experiential targets, not an instruction to automate every item.

| Scenario | Expected result |
|---|---|
| Continuous aerial traversal | Holding boost still provides sustained thrust; high-speed turning has readable inertia; braking enables precise combat |
| Close sword exchange | A plausible nearby frontal light slash connects reliably; a deliberate dodge or spacing mistake can cause a miss |
| Fast crossing / aerial pursuit | Sword collision handles relative motion; an assisted lunge can intercept a normally moving target without tracking through walls |
| Heavy versus parry | Both players can read commitment; a correctly timed parry reverses pressure; a wasted parry can be punished |
| Mixed combat | Light/gun overlap feels natural; heavy and parry enforce clear commitment; a successful contact opens a useful, non-guaranteed follow-up |
| Gun handling | Weapons have distinct recoil, timing, sound and feedback; basic bolts are responsive at their intended distance |
| Rocket combat | The rocket feels fast, weighty and threatening; direct hits, splash, rocket jumps and deflections are distinct and useful |
| Rocket presentation | Persistent illustrated streaky cloud wake, clear projectile silhouette, substantial impact and reflection cues |
| Recovery | A launched opponent regains agency; repeated launches cannot indefinitely deny control |
| Offline fights | Bots can miss, react imperfectly, pursue sword exchanges and demonstrate different combat styles |
| Multiplayer | Shared mechanics operate in local and authoritative matches; prediction and events remain coherent |

### Implementation sequence within the overhaul

Treat these as dependencies of one coherent delivery, not a request for staged approvals or micro-experiments:

1. Establish movement, fuel, action commitment, and recovery behavior together.
2. Integrate reliable sword volumes, lunge interception, heavy actions, parry timing, and gun concurrency.
3. Improve ballistic gun handling, rocket mechanics, self-propulsion and reflection.
4. Make animations, audio, rocket trails, combat cues, and presentation match the new behavior. Develop these alongside mechanics, not only at the end.
5. Adapt bot decisions and perform integrated verification. Adjust the entire system until the major interactions feel coherent.

Use a few focused regressions where valuable: relative-motion sword contact and terrain obstruction; lunge/commitment/parry transitions; gun concurrency; rocket reflection ownership and self-propulsion; shared prediction/replay. Existing tests may already cover much of this. Keep the checks behavioral and avoid overfitting exact tuning constants. Run the prescribed repository checks and exercise the browser game where possible.

## 12. Decision heuristic

When choosing between implementations, prefer the one that produces more interesting decisions with fewer rules. A change should increase the usefulness of at least one core action without removing meaningful counterplay from another. Do not preserve an awkward mechanic merely because it already exists, or add a system solely because another game has it.

A successful Bedlock fight should look like this: a pilot boosts toward a target while firing; the defender predicts the approach with a rocket; the attacker reflects it with a slash; the defender spends fuel to evade; a readable heavy threat creates a parry decision; the engagement changes elevation through a launch or rocket jump; one player pursues with continuous thrust and a sword intercept while the other regains control and fires back. The precise sequence is emergent, not scripted.

Make that fight possible, readable, and fun. Keep the controls simple. Make movement expressive, sword execution reliable, attacks consequential, gunfire visceral, and rockets spectacular.
