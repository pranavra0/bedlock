# Bedlock — Fundamental Design Review (December 2026)

Status: research and design only. No gameplay code was changed. Everything here is a proposal to validate, not a decision.

## 0. Evidence and its limits

**Read:** `packages/content/**` (weapons, abilities, equipment, modifications, pilot combat tuning, Titan, Sluice), `packages/shared/movement/{locomotion,pilot}.ts`, `packages/shared/combat/{weapons,recovery,reaction,casting,modifications,pilot,rules}.ts`, `packages/shared/match/{ffa,round,boss,loot,bot}.ts`, `apps/client/input.ts`, `docs/gameplay-simulation.md`, the names of every interaction test, and recent commit history.

**Measured:** a throwaway headless script (not committed) ran seeded all-bot FFA rounds through `createMatch`/`stepMatch`. It ran 12 rounds of 6 Hard bots and 6 rounds of 8 Normal bots, all with melee set to `mixed`.

| Metric (6 Hard bots, 12 rounds × 240 s) | Value |
| --- | --- |
| Pilot-time spent dead (8 s respawn + death store) | **33%** |
| Weapon damage from hitscan guns | **99.5%** (pipe launcher 60 of ~11,500) |
| Kills by SMG / rifle / revolver | 60 / 26 / 15 of 104 |
| Card abilities cast vs shots fired | 64 vs 6,051 |
| Average cards held while alive | 3.1 (hoarded) |
| Average unspent credits per pilot at round end | ~1,120 (prices are 100–200) |
| Damage dealt to supply capsules vs players | ~15% of all damage |

| Seed (8 Normal bots) | Chips at Titan selection (ranked) | Kill leader's chip rank |
| --- | --- | --- |
| 1 | 13,5,4,2,2,0,0,0 | 4th |
| 2 | 8,3,3,3,2,2,1,1 | 2nd (tied) |
| 3 | 8,7,7,4,4,3,3,1 | 4th |
| 4 | 15,5,3,2,2,2,1,0 | 4th |
| 5 | 14,6,5,3,2,2,0,0 | 2nd (tied) |
| 6 | 5,4,4,3,3,2,1,0 | 2nd (tied) |

**Caveats.** Bots never grapple, rarely melee (5 swings in 12 rounds), spend 73% of their time running on the ground, and never shop. The numbers describe the *incentive structure and economy*, not human feel. They are still useful. The economy totals, the time spent dead and the chip–kill decorrelation follow from the rules, and humans would sharpen them rather than reverse them.

**Not verified:** anything visual or tactile. The browser suite failed to launch because Chromium is missing `libgbm.so.1` in this WSL environment (`sudo npx playwright install-deps chromium` would fix it). Everything I say about "feel" is inferred from tuning values and code paths, and is labeled as such. Section 12 lists what only human playtesting can answer.

---

## 1. What Bedlock currently is

A third-person, 60 Hz deterministic, server-authoritative **jetpack arena game** on one large map (Sluice, ~124 × 120 units, 8 seats).

- **Movement.** The core of the game. Run speed is 8. Held Shift engages **aimed jet flight**: camera pitch sets climb, cruise drive goes up to 35 and the hard cap is 55. That is a 7× speed range. 100 fuel at 31/s gives ~3.2 s of thrust, refilling 41/s on the ground and 13/s in the air after 0.5 s. There are also momentum-preserving slides, repeatable wall jumps, a permanent grapple (1.45 s cooldown, release carries velocity) and a tap-Shift dash.
- **Combat.**
  - Guns: a weak permanent pistol (7 dmg, 4/s), plus **weapon cards**, which are finite-ammo guns found in the field or bought.
  - Each card has one **sacrifice ability** that destroys the card.
  - A sword: light tap or held heavy, plus a separate parry key.
  - Knockback scales up as health drops, Smash-style.
  - Launch recovery is layered with a timed wall rebound, an emergency dash recovery and a post-hit pursuit dash.
- **Economy.** Two currencies.
  - **Credits** come from kills, streaks, bounties, deaths and capsules. They are spent only while dead, in the death store, on cards, **hardware** (stat upgrades) and **firmware** (conditional perks).
  - **Chips** come from capsules and from a third of a victim's stack. They rank players.
- **Match.** 240 s FFA. The chip leader becomes the **Titan**, a giant with its own six-action moveset. Then 180 s of everyone-vs-Titan elimination. The pilots or the Titan win as a side.

Control surface for a pilot: WASD, Space (jump / wall jump / rebound), Shift tap-vs-hold (dash vs jet, 180 ms threshold), Ctrl (crouch/slide), LMB, RMB (ADS), R, Q tap/hold, F (parry), T hold (grapple), G hold-release (cast), X (cancel cast), E/scroll/1–9/0 (card select). That is **about 16 distinct actions**. The Titan adds a different set.

## 2. Strongest existing qualities

1. **The locomotion.** Aimed flight plus slide plus grapple release gives a huge, *continuous* speed range controlled by the camera. Few games let you go from 8 to 55 u/s with skill-dependent lines. This is the thing to protect above all else.
2. **A real physics language underneath.** The impulse architecture is excellent, unusually so for a game this young. Composable flights (`bounce`, `pierce`, `blast`, `launch`), universal bodies (`addBody`, `contactSphere`, `swordResponse`), fields, redirect surfaces and stable tie-breaking already produce true emergence. The test names read like a design document: *"bats a rocket into its original shooter"*, *"redirects a falling Dodgeball with Courtesy Launch"*, *"Kickback redirects Dodgeball and launches a prop that has no health"*. Nothing in the reference games has this foundation in this form.
3. **Sword-as-bat.** A melee swing that deflects projectiles and pushes bodies is the single most "Bedlock" mechanic in the codebase. It is offense, defense and manipulation in one verb.
4. **Health-scaled knockback.** It is the right instinct: damage should change how you fly.
5. **Physical, stealable chips** dropped by victims and by breakable capsules. This is the seed of a great objective.
6. **Engineering that makes experiments cheap.** The 60 Hz determinism, parity traces, headless match stepping, seeded bots and prediction are what make the roadmap in section 11 feasible in days rather than weeks.

## 3. Fundamental causes of incoherence

I separate **conceptual incoherence** (the game's parts don't add up) from **mechanical clunk** (the parts are awkward to operate). Most of the clunk is a *symptom* of the incoherence.

### 3.1 Conceptual incoherence

**(1) Movement never converts into outcome.** The game's best activity, going fast, buys almost nothing in a fight. The only places speed pays off are:

- The sword momentum bonus: up to +50% *impulse*, which itself has no payoff (see 2).
- Being harder to hit.

Several systems actively tax speed instead:

- Gun spread grows with horizontal speed (`weaponSpread`: up to +0.011 rad hip-fire at ~17 u/s).
- Heavy swings, parries and whiffs *block jet and dash*.
- Abilities have windups and lock times.

So every attack asks the player to stop playing the movement game and start playing a different, slower one. **This is the root of "the movement is satisfying in isolation."** Isolation is the design, not an accident.

**(2) Knockback has no payoff.** Smash's percentage system works because launches kill (ring-outs). In Bedlock:

- There is no lethal boundary. `fallDeathY` is used only for plunge probes.
- There is no terrain-impact damage and no hazard.

A launch is therefore just displacement plus 16 ticks of reduced steering, and it usually *separates* the fighters. Three systems exist to patch that consequence:

- **Pursuit:** a post-hit dash to catch up.
- **Rebound:** a timed wall bounce after a launch.
- **Emergency recovery:** spend fuel to regain steering.

Hardware Dampers and Actuators then tune ±10–20% of a quantity that does not matter. *When a mechanic needs three patches and two stat modifiers, the mechanic is missing its reason to exist.*

**(3) The emergent sandbox lives in projectiles; the damage lives in hitscan.** Deflection, Mirror, fields, pads, Ricochet and Resonance all act on *flights*. In the measured rounds, 99.5% of weapon damage was hitscan, which touches none of them. The most original system in the codebase is bypassed by the main way players hurt each other.

**(4) Abilities are bolted to guns, and using one destroys the other.**

- The pairings are arbitrary: SMG↔Wrong Way, Revolver↔Mirror, Shotgun↔Meteor, Rifle↔Knockdown/Skyhook.
- Sacrifice means using the interesting thing deletes the reliable thing, so players hoard (3.1 cards held, 1 cast per ~95 shots).
- A one-shot ability you see a few times per match **cannot be mastered**. Neon White's discard works because each level is authored around a known hand. Bedlock's hands are random.

**(5) The economy is invisible, abundant and spent while dead.**

- Credits arrive faster than they can be meaningfully spent: ~1,120 left over per bot per round.
- The only place to spend them is the death store, so the build decision happens at the most frustrating moment and is weakly rewarded by dying (+25 credits).
- Purchases are mostly vertical stats (+HP, +fuel, +regen) or narrow conditional perks:
  - Elastic changes rebound retention from 0.80 to 0.94.
  - Resonance makes *sword-deflected* projectiles 20% faster.
- Those perks fire in rare situations and cannot be perceived. **This is why hardware and firmware feel arbitrary.** They are a sink for a currency that should not exist in its current form.

**(6) Chips decide who becomes the boss, not who wins.**

- In all six seeds, the kill leader was *not* the chip leader, and the leader often won by 1–4 chips.
- The FFA's only output is selecting one player for the finale. The finale is then a team PvE-style fight where FFA kills, credits and chips stop mattering, except as inventory.
- Four minutes of individual effort mostly evaporate into a coin flip about who plays a different character.
- The Titan's moveset (leap, strike, charge, Cataclysm, Seismic, Overdrive) is used by one player for at most a few minutes per match, so **nobody can master it**, and it shares little with pilot play.

**(7) Too much time is not playing.** 33% of pilot-time was spent dead in bot play. Humans will die less, but an 8 s respawn spent in a store menu is still likely 15–25% of a match.

### 3.2 Mechanical clunk (mostly downstream of the above)

| Friction | Why it hurts | Root cause |
| --- | --- | --- |
| Shift tap = dash, hold 180 ms = jet | Every jet engagement starts 180 ms late; misreads either way | Two movement verbs competing for one key |
| Parry: 0.75 s window, 4.5 s cooldown, 1 s whiff lock; parried attacker locked out of *all attacks including guns* for 2.75 s | Locks out longer than an SMG kill (~1.4 s); a defensive cooldown, not skill expression | Parry as a separate system rather than a property of the swing |
| Heavy: 0.45 s windup, telegraph at 0.2 s, commits movement; whiff adds lock | 0.45 s at cruise speed is ~16 units of travel; the target is gone | Heavy power comes from *standing still and charging*, the opposite of the game's identity |
| Sword reach 2.7–3.2 at closing speeds of 20–60 u/s | Contact windows of a few ticks; whiff-prone in 3D | Melee tuned for ground fights in a flight game |
| ~12 independent timers per pilot (fuel, dash rearm, pursuit, grapple cd, parry cd/whiff/lock, heavy commit, whiff recovery, launch recovery/resistance/rebound, reload, card switch, mark…) | The player cannot predict what is allowed *right now*; that is what "clunky" feels like | Each exception was locally justified |
| Card selection (E/scroll/1–9/0), G hold-release casting, X cancel, cast modes | Inventory management mid-flight | Inventory of consumables |
| Movement spread | Punishes the core fantasy | Conventional shooter tuning imported by default |

### 3.3 Where I disagree with the framing

- *"Abilities feel disconnected from combat."* The abilities are mostly fine physics objects. What is disconnected is **how you obtain and spend them** (random gun-attached consumables). Skyhook, Kickback, Courtesy Launch and Dodgeball are good primitives packaged badly.
- *"Progression feels inconsequential."* The problem is the opposite of too little progression. **Any in-match vertical progression fights the "same tools, different results" goal.** The fix is to remove progression, not to make it louder.
- *Hardware/firmware are not the core problem.* They are the visible symptom of (2) and (5). Redesigning them while keeping credits and consequence-free knockback would just produce a new arbitrary catalog.

## 4. Mechanical inventory and interaction graph

Legend for *Expression*: how much skill can change the outcome. *Match*: contribution to winning.

| Mechanic | Input / activation | Cost / restriction | Interactions | Counterplay | Expression | Match |
| --- | --- | --- | --- | --- | --- | --- |
| Run | WASD | — | slide entry | — | low | low |
| Aimed jet | hold Shift ≥180 ms | 31 fuel/s; blocked by heavy/parry/whiff/slide | grapple, fields, pads, launches | hitscan | **very high** | indirect |
| Slide | Ctrl at ≥7.5 u/s | — | preserves momentum, free shots/reload preserve | — | high | low |
| Wall jump | Space near wall | repeat rules | rebound | — | med | low |
| Grapple | hold T | 1.45 s cd; LOS cable | release carry, Slipstream | hostile launch detaches | **very high** | indirect |
| Dash | tap Shift | 15% fuel, 9-tick rearm | lateral retention, cancels heavy/parry commitment when empowered | — | med | low |
| Pursuit dash | dash within 24 ticks of heavy hit / parry | 7% fuel | patches knockback separation | launch clears | low (scripted) | low |
| Emergency recovery | dash during launch | 8% fuel | — | — | low | low |
| Timed rebound | Space during 39-tick window, hit wall >11 u/s | one per launch | Elastic | — | med | none |
| Pistol | LMB | 7 dmg, 12 mag, 1.4 s reload | none physical | movement | low | low |
| Weapon cards (8 guns) | pick up / buy / select | finite ammo; drop on death | mostly none (hitscan) | — | med (aim) | high (TTK) |
| Card sacrifice (9 abilities) | G hold-release | destroys card | fields, flights, pads, reflectors | varies | low (one-shot) | low |
| Sword light | tap Q | 0.1 s windup, 0.55 s repeat | deflects flights, pushes bodies, interrupts heavy | parry | med | med |
| Sword heavy | hold Q 0.45 s | commits movement; whiff lock | momentum bonus, pursuit | light interrupt, parry | low–med | low |
| Parry | F | 4.5 s cd, long locks | pursuit grant | bait | low | med |
| Health-scaled launch | any strong impulse | — | rebound, recovery, dampers | rebound | med | **none** |
| Hitstop | on confirm | — | feel | — | — | — |
| Hardware (6) | death store | 100/150 credits | stat deltas | — | none | small vertical |
| Firmware (8) | death store | 125 credits | narrow conditional | — | very low | negligible |
| Credits | kills, deaths, streaks, bounties, capsules | — | death store only | — | none | indirect |
| Chips | capsules, ⅓ of victim's | cap 15; lose ⅓ on death | Titan selection | kill carrier | med | **decisive but arbitrary** |
| Supply capsules | every 12 s, 3 max | 60 HP | chips, cards, credits, heal | contest | med | med |
| Titan | chip leader at 240 s | — | own 6-action kit | team focus | (unmasterable) | decides winner |
| Breakable bridges / salvage crane | terrain damage | — | reshapes routes | — | med | low |

**Interaction graph (strong links only):**

```
               ┌──────── fuel ────────┐
  jet ◄──── grapple ──── slide ──── dash
   │                                  │
   │ (speed: almost no outlet)        │ pursuit/emergency (patches)
   ▼                                  ▼
 sword ── deflect ──► flights ◄── fields / pads / Mirror / Kickback
   │                    ▲                          ▲
   │ launch (no payoff) │ (rare: 0.5% of damage)   │ card sacrifice (hoarded)
   ▼                    │                          │
 knockback ── rebound   hitscan guns ── kills ── credits ── death store ── hardware/firmware
                                    │
                                    └── (weak) ── chips ── Titan selection ── finale (separate game)
```

The left half (movement, sword, flights, fields) is a densely connected **physics island**. The right half (hitscan, credits, store, mods, Titan) is a **conventional shooter chain**. The two halves barely touch, and the right half decides the match.

## 5. Candidate primitives

Working backward from *"same tools, dramatically different results,"* the smallest set that seems to generate Bedlock is below.

1. **Momentum.** Every body has velocity; actors steer it with jet, slide, grapple and dash. (Exists.)
2. **Impact.** When a body meets a body *or terrain*, the strength of the meeting is the relative closing speed plus any attack bonus. Impact strength drives stagger, launch and damage. (Half exists: impulses do; terrain impacts don't.)
3. **Strike.** One melee verb that applies an impulse to *whatever it touches*: players, projectiles, objects, chips. Timing a strike against an incoming strike or projectile is a clash or deflect. (Exists as the sword-response capability; parry and heavy are separate today.)
4. **Energy.** One meter that pays for every voluntary action beyond running: jet, dash, grapple, tools. (Fuel exists; grapple and tools use separate cooldowns or consumables.)
5. **Carry.** Actors carry physical objects (chips), and impacts knock them loose. (Chips exist as pickups; there is no spill-on-hit.)

Everything else is **content** built from these: weapons, tools, objectives, hazards, the Titan.

The consistency test for any future addition is the five questions below. Something that answers "yes" to three or more earns its place.

- Can it be struck?
- Does it carry or impart impact?
- Does it cost energy?
- Can it move chips?
- Does terrain matter to it?

## 6. Alternative directions

### A. Momentum Duel — a movement-first arena fighter

- **Fantasy:** aerial swordfighting at jet speeds.
- **Moment-to-moment:** small arenas, 1v1 to 4-player; stocks; ring-outs and wall-splats; one sidearm for spacing.
- **Depth:** spacing at speed, clash timing, launch angles into geometry.
- **Mastery:** reading approach vectors, DI-like recovery, converting a launch into a splat.
- **Survives:** movement, sword, launch scaling, rebound (finally meaningful).
- **Removed:** cards, economy, Titan, most abilities.
- **Distinctive:** nobody makes 3D Smash at 50 u/s.
- **Failure risk:** melee hit-registration at 120 ms RTT in 3D; loses the shooter audience; thin solo/casual appeal; needs heavy aim/contact assist to be approachable.

### B. Kinetic Sandbox — a physics-driven combat toy

- **Fantasy:** everything in the arena is a weapon.
- **Moment-to-moment:** all weapons fire bodies; the arena is full of props (balls, barrels, capsules); damage comes only from impacts.
- **Depth:** interactions; any object can be batted, pulled or bounced.
- **Mastery:** creative chains.
- **Distinctive:** extremely clip-worthy.
- **Failure risk:** readability collapses with 8 players; outcomes feel random; weak competitive spine; server and prediction load grows with body count.

### C. Salvage Run — resource-driven, objective-first

- **Fantasy:** grab, run, bank.
- **Moment-to-moment:** physical chips spill from capsules and from players; bank them at extraction points.
- **Depth:** routing, risk of carrying, interception.
- **Mastery:** routes, timing extractions, stealing efficiently.
- **Failure risk:** players avoid each other; the leader banks early and turtles; combat becomes optional and feels like a tax.

### D. Juggernaut — the Titan as the center

One Titan is always on the field. Whoever deals the killing blow or claims its core becomes it. Score accrues while you are the Titan.

- **Depth:** shifting asymmetry.
- **Distinctive:** Titan tech is used constantly.
- **Failure risk:** most players spend most of their time as the anonymous many; the Titan kit still dominates design effort; the pilot kit becomes "how to damage the Titan."

### E. Recommended — "Spill": speed is the weapon, chips are the score

This is a deliberate fusion of **A's core** (impact at speed decides fights) and **C's structure** (physical, spillable chips banked at a contested point), built only from the five primitives. The rest of this document develops it.

**Stress-testing each direction against concrete situations:**

| Situation | A | B | C | D | E |
| --- | --- | --- | --- | --- | --- |
| A beginner who can't aim | loses every duel | has fun, contributes randomly | can bank by running | can chip the Titan | can bank by running, vacuum spills, splat by accident |
| A movement god who hates aiming | dominant | strong | dominant runner | weak | runner *or* impact hunter |
| A sniper-minded player | no role | weak | snipes carriers but can't collect | good vs Titan | shooting spills chips at range, but they must *go get them* |
| Leader is far ahead | stocks reset per game | n/a | turtles near bank | becomes Titan | must still carry to score; a visible stack invites hunting |
| Two players ignore everyone | impossible | possible | **likely** | possible | the bank point and spills force convergence |

## 7. Recommended direction and tradeoffs

**Bedlock: Spill.** An 8-player arena where every player has the same kit.

- Speed turns into impact.
- Impact knocks chips loose.
- Chips only count once you get them home.

**Why this direction:**

- It turns the best asset (locomotion) into the main *source of power* instead of a tax-paying side activity.
- It gives knockback a payoff (splats, spills) without needing ring-out geometry everywhere.
- It puts the physics sandbox (strikes, flights, fields, pads) on the critical path to winning, because all of them move chips and bodies.
- It makes credits, the death store, hardware, firmware, weapon cards, sacrifices, bounties and the separate Titan finale unnecessary. Removing them improves everything that remains.
- It supports racing, hunting, stealing, intercepting, defending and environmental play from **one rule set**, not from minigames.

**What it costs:**

- **The game becomes less of a "shooter."** Guns remain but stop being the main damage source. If the shooter identity matters commercially, see question Q1.
- **Melee at speed must feel fair at real latency.** This is the single biggest technical risk; experiment E1 tests it first.
- **Readability.** Spilled chips, launches and deflects are a lot of moving things. The art bible's "reserve saturation for actors, pickups and cues" principle becomes load-bearing.
- **A lot of shipped work is shelved:** cards, store, mods, the Titan finale. The determinism and impulse architecture make that cheap to keep around behind flags while experimenting.

## 8. Recomposed core loop

### The rules (the whole game)

1. **Move.** Run, slide, wall jump, jet, grapple, dash. Jet, dash and grapple spend **energy** (today's fuel, unified). Energy refills on the ground and **when your strike connects**, so aggression keeps you airborne.
2. **Strike** (one button). A short sweep that applies an impulse to whatever it touches.
   - Its strength scales with **your closing speed**. Today's `swordMomentum` becomes *the* heavy attack; held charging goes away.
   - Two strikes meeting = **clash**: both are pushed apart, nobody is damaged, and the faster striker wins priority.
   - A strike meeting a projectile = **deflect**. Parry stops being a key and becomes a timing.
3. **Shoot** (one sidearm). A fast *projectile* by default, so it lives in the physics language: it can be batted, mirrored or pulled.
   - It deals modest damage and spills chips at range.
   - It is the reliable floor for players who can't melee at speed yet.
4. **Impact.** Being launched into terrain above a speed threshold is a **splat**: damage scaled by speed, plus a large spill. Health-scaled knockback (kept) therefore *does* matter: low health → bigger launches → lethal walls.
5. **Chips.** Chips are physical pickups.
   - Any damage spills some of your carried chips in the direction of the hit; a splat or a kill spills many.
   - Supply capsules (kept) break into chips.
   - You score only by **banking** chips at the extraction point: the existing dropship and supply delivery, relocating every ~45 s.
   - Carrying a big stack is visible from afar, so the stack itself is the bounty.
6. **Tools** (optional layer, one slot). Picked up at fixed map sites and reusable for energy. The candidates are the existing physical abilities that pass the five-question test: Kickback, Skyhook, Courtesy Launch, Rocket Launcher. Dropped on death. No inventory and no sacrifice.

**Respawn:** about 3 s (`combatTuning.respawnTime` is already 3) at a safe seat. No menu. **Match:** first to N banked, or the most banked at 6–8 minutes.

### At every scale

- **Every second:** choosing a line, building speed, aiming the camera, which is also aiming the jet. *Already the best part of the game, now pointed at something.*
- **Every five seconds:** engage or avoid? Shoot to spill from range, or close at speed to launch into that wall? Clash or bait? Grab the spill or chase the carrier? Spend energy to escape or to commit?
- **Every thirty seconds:**
  - A capsule lands, triggering a race.
  - The extraction point moves, shifting every route.
  - Someone visibly carrying 12 chips flies overhead.
  - A bridge collapses and changes the bank approach.
  - A tool respawns at its site.
- **Over a match:** greed versus safety. Bank often (small, safe) or build a big stack (efficient, hunted)? Leaders must keep carrying to score, so they stay exposed; trailing players win back ground by *stealing*, not by dying into a store.
- **Why another match:** the skill ceiling is visible and personal: better lines, cleaner splats, last-second deflects at the bank. Highlights come from physics rather than from loadout RNG. Mastery transfers fully because the kit never changes.

### Credits and chips — the answer

**Keep one currency: chips.** Credits exist only to feed a store, and a store exists only to sell vertical power. If a horizontal choice layer is ever wanted, let players **spend banked chips** on a tool at the bank. Spending lowers your score, which is a real decision instead of free stats. That is an experiment (E4b), not a requirement.

### Emergent behaviors from the same rules

| Activity | Why it emerges |
| --- | --- |
| **Racing** | capsules and spills are first-come; the extraction point moves |
| **Hunting** | carriers are visible; impacts spill; splats spill more |
| **Stealing** | spills fly toward the hit direction, so a third party can intercept |
| **Intercepting** | carriers must reach one moving point; routes converge |
| **Defending** | striking deflects shots and clashes strikes; escorting a teammate (team variant) |
| **Environmental play** | walls are weapons (splats); bridges collapse; pads and fields move chips and bodies |
| **Improvisation** | every object answers the same five questions |

## 9. System assessment

| System | Verdict | Reasoning |
| --- | --- | --- |
| Aimed jet flight | **KEEP** | The heart. Fix only the Shift tap/hold collision. |
| Fuel | **REFINE → Energy** | One meter for jet, dash, grapple and tools; refilled on strike contact. |
| Slide | **KEEP** | Momentum-preserving, cheap to learn, deep. |
| Wall jump | **KEEP** | — |
| Grapple | **KEEP / REFINE** | Superb traversal. Consider an energy cost instead of the 1.45 s cooldown, and let it hook chips and capsules (EXPERIMENT). |
| Dash | **REFINE** | Give it its own default key; keep the lateral retention. |
| Pursuit dash | **MERGE** | Replaced by "strike contact refunds energy"; the separation problem disappears once launches pay off. |
| Emergency recovery | **MERGE** | Into the ordinary dash during launch. |
| Timed wall rebound | **REFINE** | Becomes the *defensive answer to a splat* (tech the wall), so it finally has stakes. |
| Mantle | (already off) | — |
| Pistol | **REIMAGINE** | The one sidearm: projectile, more damage per shot, spills chips. |
| Weapon cards (8 guns) | **REMOVE** | Random hitscan variety that bypasses the physics layer and adds an inventory. The launcher survives as a tool. |
| Card sacrifice | **REMOVE** | It punishes using the interesting thing. |
| Sword light | **KEEP → the Strike** | — |
| Sword heavy (held charge) | **REIMAGINE** | Power comes from approach speed (`swordMomentum` exists), not from standing still. |
| Parry key | **MERGE** | A strike timed against a strike or projectile is a clash or deflect. The long lockouts go away. |
| Sword deflection of flights | **KEEP** | The defining interaction. |
| Health-scaled knockback | **KEEP** | Gains its payoff through splats. |
| Launch recovery stack (steer 18%, resist 22, rebound 39, budget 24) | **REFINE** | Collapse to one readable state: "launched until you touch something or tech." |
| Hitstop | **KEEP** | Matters more when impacts are the main event. |
| Movement spread | **REMOVE** (EXPERIMENT to confirm) | It taxes the fantasy. |
| Headshots | **EXPERIMENT** | Less relevant with a projectile sidearm. |
| Kickback | **KEEP as tool** | Self-launch, enemy launch, chip blower, deflector: four uses. |
| Skyhook (field) | **KEEP as tool** | Chip vacuum, enemy pull, swing point. |
| Courtesy Launch (pad) | **KEEP as tool** | Traversal, launch trap, chip catapult, redirects balls. |
| Mirror | **MERGE** | Its job is covered by the strike deflect; possibly a tool later. |
| Dodgeball | **REIMAGINE** | A *neutral arena object* (one or two per map) that anyone can strike. Excellent chaos at a controlled dose. |
| Rocket launcher | **KEEP as tool** | Rocket jumps plus deflectable blasts. |
| Rail | **REMOVE** (EXPERIMENT later) | A piercing lane shot with windup and lock; a niche sniper fantasy. |
| Knockdown (lock-on mark) | **REMOVE** | Auto-targeting is the opposite of expression. |
| Wrong Way | **MERGE** | Into dash. |
| Meteor | **MERGE** | Becomes a universal **landing slam**: any landing above a speed threshold impulses nearby bodies. Aftershock firmware already proves the code. |
| Arc Shot | **REMOVE** | Already unavailable. |
| Credits | **MERGE → chips** | — |
| Chips | **REIMAGINE** | Physical, spill-on-hit, banked to score. |
| Death store | **REMOVE** | No menus mid-match. |
| Hardware | **REMOVE** | Vertical and invisible. |
| Firmware | **REMOVE**; harvest | Aftershock → landing slam; Slipstream → base grapple release; Elastic → rebound tech tuning. |
| Streak / bounty credits | **REMOVE** | A visible chip stack *is* the bounty. |
| Supply capsules | **KEEP / REFINE** | Chip piñatas; breaking them by impact rather than only gunfire. |
| Card sites | **REIMAGINE → tool sites** | — |
| 240 s FFA + Titan finale | **REIMAGINE** | A single continuous objective match. |
| Titan | **EXPERIMENT** | As a claimable 30-second map event (a pod lands; first to channel it pilots it; the Titan spills and smashes). Keeps the tech and the spectacle without a 3-minute mode switch. |
| Overdrive / Seismic / Cataclysm / Charge | (Titan only) | Hold until the Titan experiment resolves. |
| Respawn 8 s | **REFINE → ~3 s** | — |
| Breakable bridges and salvage crane | **KEEP** | Expand only if splats make terrain more important. |
| Sluice | **REFINE** | Needs extraction sites, splat-friendly walls near routes, and maybe a hazard (the spillway channel) as an EXPERIMENT. |
| Bots | **REFINE** | Must play the objective and grapple; they are the cheapest playtest proxy. |
| ECS, determinism, parity, prediction | **KEEP** | They make every experiment below cheap and safe. |

**Net effect on the control surface:** WASD, Space, Ctrl, jet, dash, grapple, strike, shoot, use tool (plus reload if kept). That is about **9 actions instead of about 16**, and no inventory.

## 10. Concrete emergent scenarios

These are designs on paper; each is testable in the experiments below.

1. **The bank sprint.**
   - A runner carrying 9 chips grapples off the gantry toward the dropship.
   - A hunter jets in from above at 40 u/s and strikes.
   - The runner times a strike: **clash**. Both bounce apart, nobody spills, and the runner's clash recoil carries them toward the bank.
   - *Same verb, used defensively and as traversal.*
2. **Wall tech.**
   - A low-health carrier is launched toward the transfer bridge pier at 30 u/s.
   - They press jump at contact and **rebound**, keeping their chips, and exit at speed.
   - The hunter, expecting a splat, overshoots.
   - *Today's rebound, now with stakes.*
3. **Third-party steal.**
   - Two players trade sidearm shots across the channel, and chips spill toward the water.
   - A third player with **Skyhook** drops the field between them: chips *and* both fighters are pulled into one spot.
   - The third player sweeps through with a strike.
4. **Batted rocket.**
   - A player with the launcher fires at a carrier.
   - The carrier strikes the rocket back. The blast launches the shooter into a wall (**splat**) and blows *their* chips out.
5. **Pad catapult.**
   - A defender places **Courtesy Launch** under the moving dropship's approach.
   - Attackers who path over it are flung past the bank.
   - A teammate (team mode) uses the same pad to lob spilled chips onto the deck.
6. **Capsule race.**
   - A capsule lands on the catch deck. The fastest grapple line arrives first and cracks it with a diving strike (**landing slam**).
   - The chips scatter off the deck edge, and the second arrival collects the overflow below.
7. **The leader's dilemma.**
   - A player has banked 40 and carries 15.
   - Banking now means flying through the only open lane, past two players who have watched the stack glow for 20 seconds.
   - Taking a longer route through the collapsed bridge costs 10 s while the dropship is about to relocate.
8. **Beginner vs expert, same tools.**
   - A beginner shoots, collects spills on the ground and banks small stacks.
   - An expert chains slide → grapple → jet into a 45 u/s strike that splats a carrier into the pier, catches the spill mid-air, and banks before landing.
   - Same five verbs.

## 11. Experimental roadmap

Ordered by how much uncertainty each resolves. Each experiment should live behind a rules flag (`ffaRules`-style) so the current game keeps working and parity hashes stay meaningful.

### E1 — "Speed is the weapon" (highest uncertainty; everything depends on it)

- **Hypothesis:** if approach speed drives strike power and terrain impacts deal damage, players fight *while moving fast*, and fights end in launches and splats rather than stand-still trading.
- **Minimum changes:**
  - Splat damage and stagger on terrain contact above a launched-speed threshold. This hooks into the motor adapter's terrain collision during launch recovery; `wallRebound` already detects the contact.
  - The strike's heavy hold is replaced by the existing `swordMomentum` profile with larger values.
  - The parry key is disabled; a strike–strike contact on the same tick becomes a clash, extending the existing simultaneous-contact collection.
  - Strike contact refunds energy.
  - Movement spread is removed.
- **Reuse:** impulse batches, health-scaled launches, rebound, hitstop, sweeping contacts, practice range.
- **Disable:** cards, sacrifices, store, mods, Titan, chips. Pistol only.
- **Setup:** 1v1 and 3-player FFA in practice battle on Sluice, at 0 and 120 ms RTT.
- **Observe:**
  - Median speed during exchanges.
  - The fraction of kills involving a splat.
  - How long an engagement lasts before separation.
  - Whiff rate of strikes at more than 20 u/s.
  - Whether rebound tech is used.
  - Players' own words.
- **Success:** players chase fights in the air; splats are readable and feel *earned*; fights flow rather than separate.
- **Failure:** strikes whiff most of the time at speed (then test a larger reach or contact assist); splats feel random (then test thresholds and telegraphing); 120 ms makes clashes feel unfair.
- **Decides:** whether direction E (or A) is viable at all, and whether melee or the sidearm is primary.

### E2 — "Chips are the score" (can run in parallel with E1)

- **Hypothesis:** physical spill-on-damage chips banked at one moving point create racing, hunting and stealing without players ignoring each other.
- **Minimum changes:**
  - Damage spills `ceil(damage / 15)` carried chips via the existing `scatter()`, biased along the hit direction.
  - A kill spills all.
  - Banking is a radius at the dropship position, relocating every 45 s; the score is banked chips.
  - Credits, the store and the Titan are off; respawn is 3 s.
  - The carried count is shown above heads.
- **Reuse:** `loot.ts` (scatter, pickups, capsules), the dropship and supply delivery visuals, `sluiceSupplies` as bank candidates, bots, which already value chips and capsules.
- **Disable:** death store, hardware/firmware, cards (or freeze them at the current starter), Titan.
- **Observe:**
  - Time spent carrying vs hunting vs collecting.
  - Distance between players over time (do they converge?).
  - Banking frequency and stack size.
  - The leader's lead over time (snowball?).
  - Bank camping.
  - Bot runs first for degenerate patterns, then humans.
- **Success:** at least three distinct behaviors appear; the lead changes hands; the bank area is contested but not campable.
- **Failure:**
  - Camping at the bank: make banking a short channel, or move the bank more often.
  - Runaway leader: test stealable *banked* chips or diminishing bank value.
  - Chip spam unreadable: reduce spill counts and use bigger, rarer chips.
- **Decides:** whether chips alone carry the match, and what replaces the Titan finale.

### E3 — "The sidearm joins the physics"

- **Hypothesis:** a projectile sidearm (fast, small, deflectable) makes deflection and batting a constant skill instead of a rare event, at acceptable feel cost.
- **Minimum changes:** the pistol fires a `launchFlight` with `swordDeflectable`, high speed and no gravity, using launcher prediction rules. A/B against hitscan.
- **Observe:**
  - Deflects per minute.
  - Hit rate.
  - Complaints about latency or "my shot didn't register."
- **Decides:** hitscan or projectile as the default damage language.

### E4 — "Tools, not cards"

- **Hypothesis:** one reusable tool slot (Kickback, Skyhook, Pad, Launcher), costing energy and picked up from fixed sites, produces multi-purpose use and visible horizontal identity.
- **Minimum changes:** abilities run from a tool slot (energy cost plus a short cooldown) instead of card sacrifice; card sites hand out tools.
- **Observe:** classify each use as offense, defense, traversal or chip manipulation. A tool should show at least three categories.
- **E4b (follow-up):** tools purchasable at the bank with banked chips.
- **Decides:** the size and shape of the content catalog.

### E5 — "Titan as a moment"

- **Hypothesis:** a 30-second Titan claimed from a dropped pod creates match highlights without splitting the game into two modes.
- **Minimum changes:** `deployMech` triggered by channeling on a pod; revert to pilot at timeout or death; the Titan cannot bank and spills hugely on hits.
- **Decides:** whether the Titan stays.

### E6 — "Terrain as hazard"

- **Hypothesis:** one lethal or chip-destroying zone (the spillway channel) adds Smash-like stakes to launches.
- **Run:** only after E1 shows splats work.

**Supporting work, in parallel:**

- Teach the bots to grapple and to play the E2 objective. They are the cheapest way to find degenerate strategies before humans do.
- Turn the scratch telemetry used for this review into a committed `scripts/telemetry.ts` with per-experiment metrics.
- Fix the browser environment (`libgbm`) so recordings can be captured.

**Explicitly not yet:** new maps, new weapons, cosmetics, persistent progression, visual polish of shelved systems.

## 12. Open questions

**For you:**

- **Q1. Shooter or fighter?** Is "shooter" part of the identity you want to keep (guns as the primary damage), or is it acceptable for impact and melee to become primary with the gun as support? Direction E assumes the latter.
- **Q2. Health or rings?** Keep health with spills (proposed), or go further and make carried chips function *as* health (Sonic-style: hit with zero chips = KO)? The second is more elegant but stranger.
- **Q3. Format.** Target player count, match length, and whether teams (2v2v2v2, 4v4) are in scope. Escorting and defending need teams to fully exist.
- **Q4. The Titan.** How attached are you to it? The recommendation demotes it to an event or experiment.
- **Q5. Input platforms.** Is controller support planned? It changes how much contact assist melee needs.
- **Q6. Meta-progression.** Any persistent unlocks between matches? I recommend none beyond cosmetics.

**Only human playtesting can answer:**

- Whether melee at 30–50 u/s can feel fair at 80–150 ms.
- Whether splats read as skill or as randomness.
- Whether the energy-on-hit refund produces flow or spam.
- Whether chips on the ground are readable in an 8-player brawl.
- Whether greed versus safety creates tension or just anxiety.
- Whether the movement still feels as good when it is *for* something. It usually feels better, but verify it.
- Grapple swing feel and cooldown (already flagged in the simulation doc).
