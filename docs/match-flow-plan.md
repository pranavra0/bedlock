# Bedlock master plan: match flow, finals and patches that matter

**One line:** the scramble builds you (rig, patches and gun), and a final you only learn about late decides whether you built well.

Written 2026-12-11. This plan supersedes §6 of `docs/city-trial-spec.md` (the Titan showdown as the final) and the
"most patches becomes Titan" rule. Rigs, patch kinds, copy abilities, field loot and events stay as built.

## Why the balance doesn't feel like City Trial

City Trial isn't balanced by making machines equal. It's balanced by the shape of the match:

1. **You build without knowing the final test.** Each Stadium rewards different stats, so every build wins something and no build wins everything.
2. **Every machine has a Stadium where it's best.**
3. **Power is common and easy to lose.** The leader is the biggest piñata.
4. **Random events shuffle the board.**
5. **Rounds are short**, so a lopsided round ends before it hurts.

Bedlock already has 3 and 4 (spills by verb, leaking leaders, down-patches, meteors, Prism, copy abilities).
What it's missing:

- **There's only one final test.** The Titan goes to whoever holds the most patches. That rewards hoarding, not building, and the leader also gets the boss.
- **Guns barely matter** (§4). Melee moves patches by verb, while gunfire only trickles them, and nothing in the build or the final depends on the gun.
- **Patches aren't felt.** Per-patch numbers are small (Thrust +7% acceleration, Edge +7% reach), and after the first patch each one counts for only 0.4 (`handlingStacks`). Five Thrust is about +18% acceleration. The match is 240 s, and the pile is spread over seven kinds. Picking a patch up makes no change you can see or feel.

## Pillars for this pass

1. **The final decides the winner, and the build decides the final.** Patch count alone never wins.
2. **Every patch is felt, and a capped kind is absurd.** A maxed stat should change how you play, not add 15%.
3. **Chaos is a feature.** Swingy loot, loud spills, weird finals. A 6-minute round can afford to be unfair for 30 seconds.
4. **Content, not systems.** Finals and events are content entries built from existing mechanics (AGENTS.md).

---

## 1. Match flow

```
lobby → countdown → SCRAMBLE (≈5 min, events) → FINAL REVEAL (T−60 s) → FINAL (60–90 s) → results
```

| Phase | What happens |
|---|---|
| **Scramble** | As now: rigs, patches, abilities, crates, dropships, field events. Respawns on. Lengthen `duration` from 240 s to about 300 s so builds can reach caps. |
| **Final reveal** | 60 s before the scramble ends, a plain HUD line names the final (e.g. "Final: Long Drop · Lift, Thrust"), along with the patch kinds it rewards. This starts a minute-long scramble to re-build: swap rigs, hunt the right kinds, knock the right kinds out of rivals. |
| **Final** | Every pilot keeps their rig and patches. Abilities are cleared, with no respawns into the scramble. Each final has a clear score, and the winner of the final wins the match. |
| **Results** | Final placement, plus a few scramble stats (most stolen, most spilled, biggest build). |

**How the final is drawn.** Seeded from the match seed, weighted, and never the same as the previous round's final in that room. Later it could become a vote among the last N or show two candidates, but one reveal comes first.

**Where finals happen.** Arena finals (Rumble, Gallery) use the Colosseum. Course finals (Long Drop, Gate Run) have their own small course maps, built into the same physics world far past the draw distance (`packages/content/maps/courses`), so one world stays loaded and a final only moves the pilots. A dedicated arena (for example a smash-style ring for the Rumble) can follow the same pattern later.

### Titan removal

Remove the Titan and everything that exists only for it:

- **Content:** `content/mechs/titan.ts`; the boss fields in `ffaRules` (`boss*`, `transformShockwave`, `overlapImpulse`).
- **Shared:** `match/boss.ts`, `movement/titan-motor.ts`, `movement/mech.ts`; the `transition`/`boss` statuses, `showdown()` and `candidate`/`transformCandidate` in `match/world.ts`; any Titan branches in `combatant.ts`, `damage.ts`, `motion.ts`, `combat-input.ts`, `operator-actions.ts`, `sweeping-strike.ts`, `presentation.ts`, `action-motion.ts`, `aim.ts`, and Titan branches in `orbital.ts` (the Prism and Orbital Barrage stay).
- **Client:** Titan views and HUD in `combat-view.ts`, `pilot-view.ts`, `opponent-view.ts`, `camera.ts`, `ui.ts`, `audio.ts`, `impact-feedback.ts`, `anime-impact.ts`, `pounce-arc.ts`, `wake-view.ts`, `rendering.ts` and `connection.ts`.
- **Tests:** `titan.test.ts`. The parity hashes need re-recording after a per-tick comparison.

Grab and throw, if they're only used by the Titan, go with it. If a final needs a grab later, it gets rebuilt as a component, not kept as Titan code.

---

## 2. Finals

Each final names the **patch kinds it reads** and **the rigs it favors**. The first cut is four finals that together cover every rig and every kind, and the gun matters in all of them (§4e). Every final uses existing mechanics: blade, launch, spike, crates, rings or gates, glide, burst, tether, skate, the gunbot.

| Final | Rules | Reads | Favors | Weak |
|---|---|---|---|---|
| **Long Drop** | A dropper on its own course map: fall down a shaft of hazard plates to the pool. Touching a plate splats you to the last checkpoint. Deepest wins, first down breaks ties. | Lift, Turn | Anchor, Kite | Keel, heavy Weight |
| **Sumo** (was Colosseum Rumble) | 75 s on a small floating stage of its own. No health: hits build percent, and percent makes you fly farther. Only ring-outs score (§2a). | Weight, Edge, Drone | Tether, Anchor | Kite |
| **Gate Run** | A ring course on its own floating track (sweeper, kicker over a gap, halfpipe, slalom). Most gates in 75 s; falling off rejoins past your last gate. Blades and gun pushes knock rivals off the line. | Thrust, Turn, Stride | Comet, Keel, Kite | Anchor |
| **Gunbot Gallery** | Targets launched across the Colosseum: shoot them or bat them. Patch-shaped targets score more, and returned (parried) shots count double. Rivals' gunbots are worth points too. | Drone, Edge | Anchor, no rig | Comet, Keel |

Later finals (second cut, after playtest):

| Final | Rules | Reads | Favors |
|---|---|---|---|
| **Crate Rush** | The field fills with crates. Most smashed in 60 s; big crates count 5. | Weight, Thrust, Stride | Keel, Comet |
| **Hang Time** | Most seconds airborne without touching terrain. Getting hit grounds you briefly. | Lift, Turn | Anchor, Kite, Tether |
| **Last Pile** | A big patch pile in the Colosseum. Whoever holds the most at the end wins: Bedlock's spill verbs as the whole game. | All | Whoever fights best |

**The rig matrix rule.** Every rig must be the best rig in at least one final and the worst in at least one. If a rig is the best in nothing, fix it with its caps or base tuning, not by adding a final for it. The balance harness (§6) checks this.

**Scoring.** Every final ranks every pilot, and match placement is the final placement. Ties break on scramble patch total, so hoarding still means something without deciding the match.

---

### 2a. Sumo: the Rumble as a true ring-out final

The user ruled (2026-12-11) that the Rumble becomes a true sumo event on its own minimal course map, with no health: Smash-style percent instead. Ring-out as the whole game was rejected for the scramble, but it is the right shape for a 75 s final.

**The stage.** A course map like the Dropper and the Sky Loop (`packages/content/maps/courses`, `withCourses`): built far out in every map's world, plain presentation.
- One main platform, about 40 × 24, flat, with clean ledges and no walls, floating in open air. Two small side platforms a little higher, off the ends, give pilots somewhere to recover to and fight over. Nothing else.
- **Blast zones** form a box around the stage: about 30 below the platform, 60 out to the sides, and 50 above it. Leaving the box is a ring-out. There's no fall death or wall in between.
- Eight seats spread across the main platform.

**Percent, not health.**
- In this final, damage adds to the target's **percent** instead of taking health. Nobody dies from damage. Percent starts at 0 and has no cap.
- Every hostile impulse a pilot takes (blade launch, spike, gun push, shotgun or launcher kick, body check, wake, Wheel ram) is scaled up by percent: `1 + percent × growth`, with growth around 0.01 so 100% roughly doubles a hit. The per-tick launch cap scales the same way, so high-percent pilots really fly.
- Weight still matters both ways (`impactScale`, `launchCapScale`): heavy pilots hit harder and fly less. Lift's cost (lighter body) now means flying farther: a real trade.
- Build this as an installed capability (a percent component plus a damage-model hook in `applyDamage`), not as a branch on the final's ID, so a later event or mode can reuse it. The final installs it on every pilot at `beginFinal` and removes it when the final ends.
- Percent goes in snapshots and prediction, so the HUD can show it. Each pilot's percent shows as a big number on the HUD and a small tag over their head (rough is fine).

**Scoring.**
- A ring-out scores 1 for the last pilot who hit or pushed the victim within the last ~6 s (`lastHitter`, already tracked).
- A ring-out with no recent hitter (a self-destruct) costs the victim 1.
- Launches, spikes and knockouts no longer score on their own; they're how you set up the ring-out.
- After a ring-out the pilot respawns at 0% on a seat after about 2 s, with brief spawn protection.
- Ties break on fewer self-destructs, then on total percent dealt.

**Recovery.** Jets and rig tricks are the recovery game: Lift (tank) and the rig's mechanic decide how far back you can come from. Jet fuel refills on landing as usual. If recovery proves too easy, cap air refuel during Sumo rather than adding new rules.

**Gallery** stays in the Paradiso Colosseum (and the Colosseum stays as `ArenaMap.rumble` for it). Only the Rumble moves.

**Bots** (rough): fight near the middle, prefer hitting rivals who are near an edge or at high percent, and head back toward the stage center whenever they're off it.

## 3. Making patches felt

### 3a. Bigger, linear numbers
- **Drop the diminishing curve.** Every patch counts fully (replace `handlingStacks`' 0.4 slope with 1). The first patch shouldn't be the biggest one.
- **A capped kind should change the stat by roughly 60–100%.** Starting targets per patch, to tune with the harness:

| Kind | Now (per patch) | Target (per patch) | At cap (≈6) |
|---|---|---|---|
| Thrust (standard) | +7% accel, +4.5% top | +12% accel, +7% top | +72% / +42% |
| Turn (standard) | +18% turn (diminishing) | +14% turn, linear | +84% |
| Lift (standard) | +16% tank | +18% tank | +108% |
| Edge | +7% reach | +11% reach | +66% |
| Weight | +16% mass, +11% push | +20% mass, +15% push | twice the mass |
| Drone | +6% rate, +1 mag | grows weapon forms (§4a) | Form 3 |
| Stride | +0.75 run | +1.1 run | +6.6 u/s |

The rig-shaped tables in `movementPatches` scale by the same factor.
- **Down-patches stay at −1 each with a floor of −2.** Bigger per-patch numbers make a red patch hurt more without changing its rule.

### 3b. Enough patches to build
- **Target:** an active pilot ends the scramble with 25–35 positive patches, with one or two kinds capped. City Trial builds get absurd, and these should too.
- **Levers:** a 300 s scramble; `fieldLoot.scatter` and trail density; dropship `supplyPatches` 3–5 → 4–7; fewer patches lost to expiry (`lootLifetime`).
- **The All patch** (rare, rainbow): +1 to every kind up to the caps. It spawns in big crates and events. It's the loot everyone dives for, and it spills as seven patches.

### 3c. Cap moments
Reaching a kind's cap unlocks one signature behavior. Each one is keyed by kind (and by rig mechanic for Lift), and installed as a capability, so a new rig on an existing mechanic gets it for free. Try two first: Weight and Thrust (Drone has weapon forms instead).

First drafts, ideas im not particularly sold on these FYI - its ok to just mock these out - dont care too much about presentation 

| Kind at cap | Signature |
|---|---|
| **Weight** | **Body check.** Touching a pilot or crate at speed shoves it with an impulse (no damage), and crates burst on contact. The pilot model grows noticeably, so the hitbox does too: a bigger target, physics comedy. |
| **Thrust** | **Wake.** Passing a pilot near top speed buffets them sideways, the same impulse family as the body check. |
| **Drone** | Replaced by weapon forms (§4a): Form 3 is the Drone cap moment. |
| Edge | Lights bat bullets as well as patches. |
| Turn | The whiff-carry window doubles, so second passes come faster. |
| Stride | Slides through a pilot's legs knock them down, using the existing knockdown. |
| Lift | The rig's trick loses its limit: glide never stalls; hover hold doesn't decay; burst holds two charges; tether fires two lines; skate never bleeds; no rig refuels slowly in the air. |

---

## 4. Guns: the half of the build City Trial doesn't have

The gun is Bedlock's differentiator, and it barely touches the match right now:

- **It barely changes how you play.** The pistol does 9 a shot against 185 health. Other weapons are different numbers on the same bolt, and nothing about the gun shapes how you fly, fight or build.
- **It isn't a build.** Drone is one kind of seven, adding a flat +6% rate and +1 round on every weapon.
- **Nothing is worth chasing.** Crates roll equipment 10% of the time, reserves are 1–2 magazines, and a found gun is a short loan.

**The goal:** a pilot's build is a **rig** (how you fly) plus a **gun** (how you fight from range) plus patches that feed both. A gun build is a real way to win a match: you hunt for a weapon, grow it, and play a different game from the blade build next to you. A built gun should be as frightening as a built blade.

### 4a. Guns grow: weapon forms
Drone patches **transform** the held weapon. At Drone 3 and Drone 6 it reaches a new **form** that behaves differently, not just better. Forms belong to the pilot's Drone count, not to the weapon, so a weapon swap shows you that gun at your level. Hunting a weapon and building Drone are the same plan. Drone caps rise to about 8 on gun-friendly rigs (no rig, Anchor) so a gun build reaches Form 3 with room to spare, and Drone past 6 keeps adding rate and magazine.

First drafts, ideas im not particularly sold on these FYI - its ok to just mock these out 

| Weapon | Form 1 (found) | Form 2 (Drone 3) | Form 3 (Drone 6) |
|---|---|---|---|
| **Pistol** | Reliable bolt | **Twin.** The gunbot fires from both sides, alternating. | **Ricochet.** Bolts bounce once off terrain, so you can shoot round corners. |
| **SMG** | Stream | **Hose.** The stream pushes, holding a pilot in place in the air. | **Juggle.** The stream lifts and holds a hanging pilot in a hang (§4b). |
| **Shotgun** | Two shells, kick | **Double kick.** The recoil is a real flight verb (§4c). | **Slug.** One shell is a single slug that launches like a heavy. |
| **Sniper** | Two-hit pierce | **Pin.** A body hit stops the target's momentum for a moment. | **Rail.** It charges while held, pierces thin cover, and a headshot launches. |
| **Launcher** | Rocket | **Cluster.** The rocket splits into three on its first bounce. | **Sticky.** Rockets stick to pilots and props, and go off on your next shot or when a blade bats them. |

Rival pilots can read every form at a glance: the gunbot's look changes with the weapon and with each form.

### 4b. Guns join the air fight
The fighting-game layer (hang, launch, spike, knockdown, tech) is the core of Bedlock, and right now it is blade-only. Guns become a full partner in it:
- **Gun hits on a launched or hanging pilot extend the hang.** A blade launch followed by shots keeps the victim up for the follow-up heavy or spike. A gun-build pilot plays the combo from range.
- **Forms add combo verbs:** Slug launches, Rail headshots launch, Juggle holds, Pin stops momentum. Each one is a capability installed by the form, reusing the existing launch and hang reactions.
- **Teching out applies to guns too,** so a juggle can be escaped with a read, the same way a blade combo can.
- **Parry still answers guns:** shots caught in a parry go back to the shooter. The gun build has a real counter, and the blade build has a reason to close the distance.

### 4c. Recoil is movement
Guns with kick (shotgun, launcher, later Rail) push the pilot opposite the aim. Kick grows with the form. A gun build flies partly by firing: shotgun hops, rocket jumps, shooting backwards to brake. Recoil reads through the rig, the same way patches do:
- Kite turns recoil into glide speed.
- Anchor's hover hold stores it.
- Comet's burst recharges a little per kick.
- Keel turns downward kicks into slide speed.

### 4d. Guns have weight
Every weapon carries mass, added to the pilot's Weight: the pistol light, the launcher heavy. Choosing a gun bends how you fly. It's the physics-comedy tradeoff you like, and a reason a flight build might skip the big gun.

### 4e. Worth chasing
- **Weapons are first-class loot.** Weapon stands at supply sites at the start (like `startingAbilities`), and weapons in dropships. Crate `equipmentChance` rises from 0.1 to about 0.25.
- **A weapon you already hold** refills its ammo and adds one Drone patch, so finding the same gun again grows it.
- **Big crates can hold a weapon a form ahead:** a Form 2 gun for a pilot at Drone 0, as long as you carry it. That's exceptional loot everyone dives for.
- **Ammo is found in the field,** so a built gun doesn't run dry after one fight.
- **TTK target:** a Form 3 gun at full Drone kills about as fast as a built blade's combo. The harness checks this.

### 4f. Guns in the patch economy
This is smaller than the above, but it keeps guns from being a sideshow when patches move:
- **Shotgun and Slug knock patches out along the push,** like a launch.
- **A sniper headshot plucks one patch straight up** for anyone to catch.
- **A launcher direct hit scatters two patches,** and its blasts fling loose ones.
- **Shots push loose patches,** using `bladeBat` generalized through an explicit inclusion policy.

### 4g. Finals that need the gun
- **Sumo keeps guns on.** Gun hits build percent, and gun pushes count toward ring-outs, credited to the last hitter.
- **Gunbot Gallery is in the first set** of four finals. It reads Drone and Edge.
- **Long Drop and Gate Run stay gun-on.** Recoil is movement there, and shooting a rival off their line is a play.

### 4h. Measure it
The harness reports damage, kills, launches and patches moved by source (each weapon and form versus the blade), plus time-to-kill by build. It also reports hit rate per weapon by target speed. Hitting at speed was a known problem (2026-12-08), so if hit rates at speed are hopeless, tune bolt radius or speed before anything else. **Target:** gun-heavy builds win matches about as often as blade-heavy builds.

---

## 5. Chaos and anti-snowball

Keep what already exists: spills by verb, leaking leaders, bounty spills, down-patches, batting, parry pulls.

Additions:
- **A leader marker.** The pilot carrying the most patches shows a faint glow (the 16+ glow already exists; make the top pilot distinct). Everyone knows who the piñata is.
- **Event beats run on the scramble clock.** `advanceFieldEvents` already places beats as fractions of the scramble. They become an event scheduler with content entries (dropships, Dodgeball Run, Cistern Cache, meteor shower, Prism) so new events plug in as data: a name, a warning, a venue or sites, and an effect. **This is the hook for the events you're adding next.** Several events must be able to run at once (for example a meteor shower and the Prism, Bedlock's Smash Ball, together), with no rule that one beat blocks another. Each entry's timing, weight, duration and site pool must be easy to tune in content.
- **The reveal makes chaos useful.** Once the final is known, stealing becomes targeted: knock Weight out of the Rumble favorite.

---

## 6. Balance harness

`scripts/balance/run.ts`: headless seeded bot matches with no renderer, run through the real `stepMatch`.

- It runs N matches × M seeds at 8 bots on Paradiso, forcing each final in turn, and outputs a markdown table to the scratchpad or `docs/balance/`.
- **Per match it reports:** patch totals over time per pilot, how far the leader is ahead at T−60, whether the leader at the reveal wins the final, rig pick rates, patches spilled by verb, loot expired unpicked, and final winners by rig and by top-capped kind.
- **Checks:**
  - The rig matrix (every rig best somewhere and worst somewhere).
  - The leader at the reveal wins less than about 40% of the time.
  - No kind sits unused.
  - Builds reach the 25–35 patch target.
- **Bots need final strategies.** Each final gets a small bot strategy entry (gate path, drop line, Colosseum aggression). Bots that pick rigs and patches for the revealed final are a stretch goal: random picks are fine for first numbers.

Bots aren't players. The harness catches numbers that are badly off, and the user's playtests judge the feel.

---

## Milestones

| | Work | Done when |
|---|---|---|
| **F0** | Balance harness, run against the current game as a baseline (Titan and all). | [Paradiso baseline](balance/f0-paradiso.md) |
| **F1** | Titan removed. Final pipeline: reveal at T−60, venue staging, ranking, results. **Colosseum Rumble** as the only final. 300 s scramble. | Done: [Rumble report](balance/f1-rumble.md). Tests, build and parity pass. |
| **F2** | Patch numbers (3a), density and the All patch (3b), pickup HUD and build panel (3d). | The harness shows the 25–35 target. Playtest: "I feel my patches." |
| **F2g** | Guns: weapon forms (4a), guns in the air fight (4b), recoil movement (4c), weapon weight (4d), loot (4e), spills (4f). Pistol, shotgun and sniper forms first. | Built (rough MVP): forms for all five weapons, hang/launch/pluck effects, weapon mass, Comet/Anchor recoil reads, gun loot. Awaiting playtest. |
| **F3** | **Long Drop**, **Gate Run** and **Gunbot Gallery**, weighted draw, bot strategies, rig-matrix report. | Built (rough MVP): all four finals drawn on Paradiso, `npm run balance -- --finals …` reports the rig matrix. Awaiting playtest and more harness seeds. |
| **F3b** | Long Drop redone as a dropper course and Gate Run moved to its own track, both on course maps. | Built (rough MVP), awaiting playtest. |
| **F3c** | Sumo (§2a): the Rumble's own course stage, percent damage model, ring-out scoring, bots. | Built (rough MVP): Sumo Stage course, `damagePercent` capability (growth 0.012 per %, 0.6 % per damage), credited ring-outs and self-destructs, 0% respawn, HUD % and rival tags, stage bots. Headless probe: about 15 ring-outs per 75 s at a median of about 150%. Awaiting playtest. |
| **F4** | Cap moments: Weight and Thrust first; the rest only if those land. Visible builds. | Built (mock): Weight body check + crate bursts, Thrust wake (`capMoments`). Awaiting playtest. |
| **F5** | Event scheduler: existing beats move onto it as content entries, ready for new events. | Built: `content/match/events.ts` (supply drops, Prism, Dodgeball Run, caches, meteor shower) on a seeded scheduler with overlapping runs, `eventDraws` weighted draws and map site pools; Supply Convoy added as one entry plus one test. Awaiting playtest. |
| **F6** | Tuning passes from the harness and playtests; second-cut finals. | Ongoing. |

F1 comes first because, until the final reads builds, no amount of patch tuning will feel like City Trial. F5 can move earlier if the new events are ready before F3.

## Open decisions
1. **Venues:** finals staged in Paradiso (recommended) or separate small arenas? - whatever is best for that particular type of event eg a dedicated smash style colliseum might be better for arena things as thats more easy to hit people off etc ...  
2. **Scramble length:** 300 s (recommended) or 360 s?
3. **Should Stride fold into the rig reading?** Seven kinds dilute the pile. Keel already reads Lift, Thrust and Turn on the ground, so Stride could go, leaving six kinds.- change this some how i guess? unsure but i feel that we need ways to build on the ground - players ought to be able to be creative with ouw they play 
4. **Match score:** the final alone decides (recommended, as in City Trial), or scramble points carry in? - final alone 
5. **Rumble ring-outs:** settled (2026-12-11). The Rumble becomes Sumo (§2a): its own stage, Smash-style percent, ring-outs only.
