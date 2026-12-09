# Titan plan

The Titan should feel like a god among men: a gorilla that bounds across the arena, reaches anyone, and deletes whoever it touches. Today it feels sluggish, it can't reach pilots, its hits don't kill, and its buttons don't explain themselves.

Constraints from the 2026-12-09 review:

- **Reach and sluggishness are the biggest problems.** Fix movement first.
- **No visual mech yet.** The Titan stays a scaled-up pilot until the artists deliver. Feel has to come from motion, camera, audio and impact.
- **No terrain wrecking.** The arena stays intact, and Titan actions stop stressing terrain.
- **Grab and throw is in.** Anything dynamic and bouncy is welcome.
- **The transformation happens in place.** Nobody is teleported when the showdown starts.
- **The showdown is a survival round.** The Titan has to outlast the clock while every other pilot tries to kill it. Pilots who die respawn, and the supply dropships keep coming.

## The showdown: survive the onslaught

It works like Saxton Hale: one monster against everyone. The Titan doesn't have to wipe the lobby. It has to stay alive until the clock runs out, against a stream of pilots who keep coming back.

| | Today (`bossMode: 'elimination'`) | Plan |
|---|---|---|
| Titan wins | Every pilot is dead, or the clock runs out in respawn mode | **The clock runs out** with the Titan alive |
| Pilots win | Titan dies, or survivors outlast the clock | **The Titan dies** |
| Pilot death | Out for the round | **Respawn** after a short delay, without the weapon and ability they died with |
| Supply drops | Stop at selection, and the field is cleared | **Keep falling** for the whole showdown |
| Survivor reveal | Pings the last pilots for the Titan | Removed (nobody is hiding) |

- **Make respawn the only mode.** `bossMode: 'respawn'` and its plumbing already exist (`canRespawn`, `bossRespawn`, `bossRespawnDuration`). Make it the rule and delete `elimination` and `survivorReveal`, rather than keep two modes.
- **The clock:** start from `bossRespawnDuration` (120 s). The HUD shows it to everyone as the Titan's survival timer.
- **Death costs the pilot something.** `died` already drops a pilot's weapons, ability and armor outside the FFA. Keep that. A Titan kill takes a pilot out for the respawn delay and sends them back with a pistol, so they have to re-arm from the dropships. Chips and the max health they give are kept.
- **Respawn delay:** `bossRespawn` is 3 s. Try 4 s to start. Too short and kills don't matter; too long and the round turns into waiting.
- **Respawn site:** today the showdown always respawns a pilot at their fixed `assaultSpawn`. Use the `respawnSite` scoring instead, which picks the seat farthest from danger, and treat the Titan as the only threat. Give 1.2 s of spawn protection, as now.
- **Dropships keep coming.** Don't call `clearPickupsAndSupplies` at selection, and keep `advanceSupplies` running in the showdown. Loot on the ground at selection stays. Re-arming at a capsule is the pilots' loop between deaths, and capsule drops become flashpoints the Titan can stake out. The Titan can't collect loot.
- **Titan health has to be re-tuned.** With endless respawns, pilots deal damage for the whole clock instead of dwindling, and kills no longer thin the attack. `bossHealthPerPilot` (450) and `bossHealthFloor` (600) are first guesses. Tune them in T0 so a Titan that plays well survives and one that stands still dies.
- **Scoring:** the results screen keeps `mechKills` and `bossDamage`. Titan kills are the Titan's score, and damage dealt to the Titan is the pilots'.

This changes what the kit is for. A kill doesn't move the Titan closer to winning. It buys time by removing one attacker for a few seconds and stripping their gear. So the Titan's verbs should reduce incoming damage: kill the biggest threat, ground the fliers, hold a pilot out of the fight, and break up groups. The kit below already does this. The objective makes Grab (a pilot held is a pilot not shooting) and Roar (every pilot in range grounded at once) worth more than before.

## In-place transformation

Today `select` turns the top pilot into the Titan and moves them to `mechSpawn`, and 5 s later `beginBoss` resets every pilot and moves each one to their `assaultSpawn`. Both moves go away. Everyone stays where they were when the FFA clock ran out.

- **The transformation:** the selected pilot grows into the Titan where they stand, over the 5 s `transition`. They are rooted and can't be damaged, and their scale, health bar and nameplate grow along with a rising audio and visual tell. That windup is the pilots' cue to scatter.
- **Pilots keep playing during the transition.** They keep their position, weapons, ability, armor and chips. Pilot-on-pilot damage stops as soon as the transition starts (`isOpponent` already turns on the Titan's team at `boss`, so extend it to `transition`). At the end of the transition each pilot is healed to full and has their ammo topped up, which replaces the full reset in `beginBoss`.
- **Clearance:** a Titan-sized body may not fit where the pilot stood (under an overhang, in a tunnel). Before the growth starts, check the Titan's capsule at that spot. If it doesn't fit, slide the Titan to the nearest spot that does, searched in rings around it, and fall back to `mechSpawn` only if nothing fits. This belongs in a local motor adapter, not in the shared motor.
- **Overlap:** pilots inside the Titan's final capsule are pushed out with an impulse when the growth ends, and take no damage. This uses the existing impulse queue.
- **Airborne selection:** if the pilot was in the air, they transform in the air and fall with Titan gravity. The landing is cosmetic (a shake and a dust ring, with no blast).
- **The end of the transition** gives a small shockwave that knocks back without damage, so the first second isn't a free hit for pilots who stayed close.

## Identity: own the ground, drag everything down to it

Pilots own the air with jets and dashes. Every Titan verb either closes distance or takes the air away: pounce into the sky after them, spike them down, cut their jets. Pilots win by staying spread out, mobile, and pouring damage in from a distance. The Titan survives by grounding them one at a time and keeping the attackers out of the fight for as long as possible.

## Today's kit and what happens to it

| Today | Problem | Plan |
|---|---|---|
| LMB sweeping strike, 125 damage, 0.85 s interval | 2–3 hits to kill a chip-stacked pilot who keeps dashing away | **Smash**: faster, kills, bats projectiles |
| Hidden 12 s "empowered" strike | Invisible timer | Remove |
| RMB directional charge, 4 s cooldown | Ground-only, slow cadence | Folded into **Pounce** |
| Space extra jump (one) | Not enough to reach fliers | Folded into **Pounce** |
| Ctrl slam (airborne, ≥2 m drop, ≥14 speed) | Fails silently when its conditions aren't met | Becomes Pounce's landing |
| R Overdrive, filled by damage taken | No prompt, an effect you don't feel | **Roar**: cuts pilots' jets |
| Terrain stress on charge and slam | Conflicts with "no wrecking" | Set to 0 |

## The kit

Four verbs, one input each, no hidden conditions.

| Input | Verb | What it does |
|---|---|---|
| LMB | **Smash** | A wide, fast sweep that kills most pilots outright, launches whoever survives, empties their jet fuel and bats projectiles back |
| RMB hold, release | **Pounce** | An aimed leap to the crosshair. Catching a pilot mid-air grabs them. Landing makes a shockwave |
| LMB while holding a pilot | **Throw** | Hurls the held pilot along your aim as a bouncing body that bowls over other pilots |
| Walk into a wall | **Climb** | Scale any wall with no key, then pounce off it |
| R (when the meter is full) | **Roar** | Every nearby pilot loses their jets and drops, and the Titan surges |

### Smash (LMB)

- **Damage that kills.** It does 200 and ignores armor. Pilots at base health or with a few chips die in one hit. Only a nearly maxed pilot (250 HP) survives, and the survivor is launched far and loses all jet fuel.
- **Cadence:** the interval drops from 0.85 s to about 0.55 s. Keep the 0.12 s windup as the pilot's tell.
- **Lunge as movement:** lunge rises from 2 to about 6, so swinging carries you forward. Chained swings become a way to travel, which is a big part of the bouncy feel.
- **Bats projectiles:** any `swordDeflectable` flight inside the arc goes back at its shooter (`deflectFlight`). Shooting into a Titan's swing is a mistake.
- **Parry still works.** A pilot who parries survives, gets thrown far, and the Titan is locked for `parryLock`. Parry stays a core verb.

### Pounce (RMB hold, release)

- **Hold:** an arc preview shows the landing point under the crosshair, and the Titan crouches.
- **Release:** a ballistic leap to that point, up to about 35 m flat or about 20 m up. Range grows with hold time up to about 0.5 s, and a tap gives a short hop.
- **Two charges,** each recharging in about 2.5 s. Two pounces chain into a chase.
- **Rebound:** pouncing within about 0.15 s of landing keeps your horizontal speed and adds a little. This is the movement tech and the source of the "bouncy" rhythm.
- **Landing:** the existing slam blast (radius, damage and lift scaled by fall speed), with `terrainStress: 0`.
- **Mid-air catch:** touching a pilot during the leap grabs them (see Grab and throw). Landing while holding a pilot **spikes** them into the ground for big damage plus the shockwave.
- **In the air:** you can pounce off a wall while climbing, and a pounce charge also works airborne. That replaces the extra jump.
- **Escape:** pounce is also how the Titan gets out when it's surrounded and taking fire. That matters more now that surviving is the goal.

### Grab and throw

- **Grab:** Pounce contact with a pilot. Smash doesn't grab, so the two stay distinct.
- **Holding:** the pilot is carried at the Titan's hands and can't act. The hold lasts at most about 2 s, then the pilot is thrown forward automatically.
- **Throw (LMB):** the pilot becomes a free body launched along your aim at high speed, bouncing off terrain. Hitting another pilot damages and launches both. Damage is credited to the Titan, as an entity relationship.
- **Rescue:** teammates break the hold by dealing about 150 damage to the Titan during it. That gives the team play a goal.
- **Spike:** land a pounce while holding someone.
- **Shield:** a held pilot is between the Titan and some of the incoming fire, but takes no damage from their teammates (pilots can't hurt pilots). The rescue threshold is what makes shooting the Titan during a hold pay off.

The user has been wary of impact-as-damage in general. Here it's a deliberate Titan attack, credited to the Titan, and not a general collision rule. Revisit if it plays like lancing.

### Climb (passive)

- Moving into a wall that's steeper than `maxSlope` while grounded or falling slowly makes the Titan climb at about 10 m/s. At the top it mantles over the lip.
- Jump while climbing kicks off the wall. Pounce while climbing aims anywhere, including away from the wall.
- This needs a local motor adapter for the Titan (AGENTS.md). Don't change pilot movement.

### Roar (R)

- The meter still fills from damage taken (`damageEnergy`). Make it loud: a HUD bar, a glow on screen when it's full, and an "R — ROAR" prompt. In a survival round the Titan takes damage all the time, so the meter will fill often. Tune the fill rate in T6 so Roar comes about once every 20–30 s under steady fire.
- **On use:** a 0.3 s windup with an audio and visual tell, then a pulse of radius about 16. Each pilot in range has its jets cut: fuel goes to 0, refueling is blocked for 2.5 s, and it gets a downward impulse. Airborne pilots drop.
- The Titan gets the existing Overdrive surge for about 5 s and refills its pounce charges.

### Movement tuning (`packages/content/mechs/titan.ts`)

Sluggishness is mostly numbers. First-pass targets:

| Value | Now | Target |
|---|---|---|
| `runSpeed` | 12 | 17 |
| `groundAcceleration` | 60 | 140 |
| `groundFriction` | 24 | 40 (stops on a dime) |
| `airAcceleration` | 22 | 40 |
| `gravity` | 12 | 22 (snappier arcs) |
| `jumpHeight` | 9 | 7 (Pounce carries the vertical game) |

Check whether the Titan can still use pilot jets today: `titanMovement` spreads `pilotMovement.rocket`. Proposal: the Titan has no jets. Pounce and Climb are its air game, which keeps the matchup's identity clean. Shift stays unbound for the Titan for now.

### Feel without a new model

- Camera: an FOV kick and a short pitch dip on pounce release, a heavy shake on landing that scales with fall speed, and a bigger punch-in on a Smash kill.
- Footstep thuds, and a ground dust ring on every landing.
- Hitstop already has a `titan` tier. Keep it, and add a longer hold on spikes and throws that connect.
- Victims launch hard and visibly. A kill should send the body flying.
- The transformation: the growth over the transition, a rising roar, and a heavy camera settle on the Titan's first frame of control.

## Clarity

- **Showdown HUD for everyone:** the survival clock, the Titan's health bar and the respawn countdown for dead pilots. Make it plain who wins on what: "Survive 2:00" for the Titan and "Kill the Titan" for pilots.
- **Titan HUD:** four icons (LMB, RMB, R and a climb glyph) with cooldowns and pounce pips. It replaces whatever `titan-combat-hud` shows now.
- **Pilot-facing tells:** the transformation windup, the Smash windup, the pounce arc preview drawn for the target as well, the Roar windup, and the Roar meter shown on the Titan's nameplate.

## Milestones

Each milestone ends in a playtest checkpoint for the user.

0. **T0: Survival showdown.** Make respawn the only mode, delete `elimination` and `survivorReveal`, keep supply drops and loot through the showdown, use `respawnSite` in the showdown, transform in place with the clearance check and the overlap push, stop pilot-on-pilot damage at the transition, and show the clock and objective on the HUD. Rough first tuning of Titan health. This works with today's kit, so it can be played before any kit work.
1. **T1: Feel pass, tuning only.** Movement numbers, Smash damage, cadence and lunge, armor bypass, Titan `terrainStress` to 0, and removal of the empowered timer. This is the cheapest test of "sluggish".
2. **T2: Smash upgrades.** Projectile batting, jet-fuel drain on hit and the parry launch.
3. **T3: Pounce.** Hold/release input (`pounceHeld` plus release edge), aimed arc, charges, rebound, landing shockwave and the HUD arc preview. Remove `directionalCharge`, `extraJump` and the Ctrl slam binding.
4. **T4: Climb.** Titan motor adapter, mantle at the top, wall kick and pounce from a wall.
5. **T5: Grab and throw.** Grip relationship, carry pose, throw body, bowling hits, spike and rescue threshold.
6. **T6: Roar.** Jet cut, refuel lock, downward impulse and surge. Meter prompt and fill rate.
7. **T7: Clarity pass.** HUD icons, transition cards and pilot-facing tells.

T0 and T1 can ship together, and with T2 they might fix half the problem. Play them before committing to T3–T6. Re-tune Titan health and the respawn delay after every kit milestone, since each one changes how fast the Titan removes attackers.

## Engineering notes (AGENTS.md)

- Tuning lives in `packages/content/mechs/titan.ts`, and the showdown rules (clock, respawn delay, Titan health) in `packages/content/match/ffa.ts`. Each verb is its own component, installed by `installTitanActions`: `aimedPounce`, `grip`, `climb`, and `damageEnergy` reused for Roar.
- **Showdown flow (`match/round.ts`, `match/boss.ts`, `match/world.ts`):** `select` stops calling `clearPickupsAndSupplies` and stops moving the Titan to `mechSpawn`. `deployMech` no longer calls `resetMovement` with a spawn. `beginBoss` no longer moves pilots, and only heals them and tops up their ammo. `prepareRoundTick` runs `advanceSupplies` and pilot bots' loot logic in the showdown too. `canRespawn` always allows it. `respawnSite` stops special-casing the showdown. `resolveBossResult` becomes: the Titan is dead, so pilots win; the clock is out, so the Titan wins; fewer than two players, so the Titan wins.
- **Transition:** the Titan's growth is a timed state on the Titan (scale and invulnerability), in the entity snapshot so clients can draw it. Pilots can act during `transition`, so `canPlay` and `isOpponent` treat it like `boss` for pilots, while the Titan stays rooted. The clearance search runs once, at `select`, through the Titan's motor adapter. The overlap push is queued as impulses and applied at the phase boundary.
- The grip is an entity relationship (holder and held). The held pilot's motor is constrained by a local adapter, not by special cases in the motor. Throw reuses `addBody`/`contactSphere` and the existing impulse queue. A held pilot who is killed, or whose Titan dies, is released before respawn.
- Grab and throw contacts are collected in phase 3 alongside the other melee contacts. A throw launches at the phase boundary.
- New state (transformation timer, pounce charges and hold, grip, climb state, jet lock) goes in `combat-snapshot.ts` and `entity-snapshot.ts`, and in prediction replay. Damage, grabs, throws and respawns stay server-authoritative.
- Update `driveBossBots` in `match/boss.ts` at each milestone, since it currently presses charge and slam. In T0, pilot bots in the showdown should go for supply drops after respawning, then go back to attacking the Titan from range.
- Tests: extend `titan.test.ts` and `apps/server/ffa.test.ts`. T0 needs tests for: positions unchanged across `select` and `beginBoss`; the clearance fallback when the Titan is selected under a low ceiling; a pilot overlapping the Titan pushed out unharmed; a pilot killed by the Titan respawning without their gear; supply drops arriving during the showdown; and the Titan winning on the clock. Add interaction tests with unfamiliar entities: a practice target grabbed and thrown, a thrown body hitting a deflectable flight, a Roar against a pilot under a Skyhook field. Expected parity hashes will change, so compare tick state and event order before re-recording them.
