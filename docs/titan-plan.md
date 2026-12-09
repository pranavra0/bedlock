# Titan plan

The Titan should feel like a god among men: a gorilla that bounds across the arena, reaches anyone, and deletes whoever it touches. Today it feels sluggish, it can't reach pilots, its hits don't kill, and its buttons don't explain themselves.

Constraints from the 2026-12-09 review:

- **Reach and sluggishness are the biggest problems.** Fix movement first.
- **No visual mech yet.** The Titan stays a scaled-up pilot until the artists deliver. Feel has to come from motion, camera, audio and impact.
- **No terrain wrecking.** The arena stays intact, and Titan actions stop stressing terrain.
- **Grab and throw is in.** Anything dynamic and bouncy is welcome.

## Identity: own the ground, drag everything down to it

Pilots own the air with jets and dashes. Every Titan verb either closes distance or takes the air away: pounce into the sky after them, spike them down, cut their jets. Pilots win by staying spread out and mobile. The Titan wins by grounding them one at a time.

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

### Grab and throw

- **Grab:** Pounce contact with a pilot. Smash doesn't grab, so the two stay distinct.
- **Holding:** the pilot is carried at the Titan's hands and can't act. The hold lasts at most about 2 s, then the pilot is thrown forward automatically.
- **Throw (LMB):** the pilot becomes a free body launched along your aim at high speed, bouncing off terrain. Hitting another pilot damages and launches both. Damage is credited to the Titan, as an entity relationship.
- **Rescue:** teammates break the hold by dealing about 150 damage to the Titan during it. That gives the team play a goal.
- **Spike:** land a pounce while holding someone.

The user has been wary of impact-as-damage in general. Here it's a deliberate Titan attack, credited to the Titan, and not a general collision rule. Revisit if it plays like lancing.

### Climb (passive)

- Moving into a wall that's steeper than `maxSlope` while grounded or falling slowly makes the Titan climb at about 10 m/s. At the top it mantles over the lip.
- Jump while climbing kicks off the wall. Pounce while climbing aims anywhere, including away from the wall.
- This needs a local motor adapter for the Titan (AGENTS.md). Don't change pilot movement.

### Roar (R)

- The meter still fills from damage taken (`damageEnergy`). Make it loud: a HUD bar, a glow on screen when it's full, and an "R — ROAR" prompt.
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

## Clarity

- **Titan HUD:** four icons (LMB, RMB, R and a climb glyph) with cooldowns and pounce pips. It replaces whatever `titan-combat-hud` shows now.
- **Transition card:** during the 5 s transition, the new Titan sees the four verbs, and pilots see a "how to fight the Titan" card: spread out, parry the Smash, shoot it to free a grabbed teammate, stay off the ground when its roar is charged.
- **Pilot-facing tells:** the Smash windup, the pounce arc preview drawn for the target as well, the Roar windup, and the Roar meter shown on the Titan's nameplate.

## Milestones

Each milestone ends in a playtest checkpoint for the user.

1. **T1: Feel pass, tuning only.** Movement numbers, Smash damage, cadence and lunge, armor bypass, Titan `terrainStress` to 0, and removal of the empowered timer. This is the cheapest test of "sluggish".
2. **T2: Smash upgrades.** Projectile batting, jet-fuel drain on hit and the parry launch.
3. **T3: Pounce.** Hold/release input (`pounceHeld` plus release edge), aimed arc, charges, rebound, landing shockwave and the HUD arc preview. Remove `directionalCharge`, `extraJump` and the Ctrl slam binding.
4. **T4: Climb.** Titan motor adapter, mantle at the top, wall kick and pounce from a wall.
5. **T5: Grab and throw.** Grip relationship, carry pose, throw body, bowling hits, spike and rescue threshold.
6. **T6: Roar.** Jet cut, refuel lock, downward impulse and surge. Meter prompt.
7. **T7: Clarity pass.** HUD icons, transition cards and pilot-facing tells.

T1 and T2 might already fix half the problem. Play them before committing to T3–T6.

## Engineering notes (AGENTS.md)

- Tuning lives in `packages/content/mechs/titan.ts`. Each verb is its own component, installed by `installTitanActions`: `aimedPounce`, `grip`, `climb`, and `damageEnergy` reused for Roar.
- The grip is an entity relationship (holder and held). The held pilot's motor is constrained by a local adapter, not by special cases in the motor. Throw reuses `addBody`/`contactSphere` and the existing impulse queue.
- Grab and throw contacts are collected in phase 3 alongside the other melee contacts. A throw launches at the phase boundary.
- New state (pounce charges and hold, grip, climb state, jet lock) goes in `combat-snapshot.ts` and `entity-snapshot.ts`, and in prediction replay. Damage, grabs and throws stay server-authoritative.
- Update `driveBossBots` in `match/boss.ts` at each milestone, since it currently presses charge and slam.
- Tests: extend `titan.test.ts` and `apps/server/ffa.test.ts`. Add interaction tests with unfamiliar entities: a practice target grabbed and thrown, a thrown body hitting a deflectable flight, a Roar against a pilot under a Skyhook field. Expected parity hashes will change, so compare tick state and event order before re-recording them.

## Open questions

1. Smash at 200 ignoring armor: is a one-hit kill on most pilots too much once pounce makes the Titan reach them? Titan health (`bossHealthPerPilot`) may need to come down.
2. Should a grabbed pilot be able to escape on their own (mash or parry timing), or only with a teammate's rescue?
3. Should Shift give the Titan anything (a short ground burst), or stay unbound?
