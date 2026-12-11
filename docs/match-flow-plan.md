# Bedlock plan: match flow, finals and patches that matter

**One line:** the scramble builds you (rig, patches and gun), and a final you only learn about late decides whether you built well.

**This is a rough MVP plan.** The goal is to get each loop playable and in front of a playtest, not to polish it. Ship the
crude version, play it, then decide what deserves more work. Tables of ideas below are first drafts: mock them, cut them,
or replace them freely. Placeholder art, plain HUD text and rough numbers are fine. Don't write separate docs or reports
for each step; debrief in chat.

Written 2026-12-11. Supersedes §6 of `docs/city-trial-spec.md` (the Titan showdown) and the "most patches becomes Titan"
rule. Rigs, patch kinds, copy abilities, field loot and events stay as built.

## Why it doesn't feel like City Trial yet

City Trial is balanced by the shape of the match, not by making machines equal:

1. **You build without knowing the final test.** Each Stadium rewards different stats, so every build wins something.
2. **Power is common and easy to lose.** The leader is the biggest piñata.
3. **Random events shuffle the board.**
4. **Rounds are short**, so a lopsided round ends before it hurts.

Bedlock already has 2 and 3. It was missing a final that reads builds (the Titan rewarded hoarding), guns that matter,
and patches you can actually feel.

## Pillars

1. **The final decides the winner, and the build decides the final.** Patch count alone never wins.
2. **Every patch is felt, and a capped kind is absurd.**
3. **Chaos is a feature.** Swingy loot, loud spills, weird finals.
4. **Content, not systems.** Finals and events are content entries built from existing mechanics (AGENTS.md).

---

## 1. Match flow (done in F1)

```
lobby → countdown → SCRAMBLE (300 s) → FINAL REVEAL (T−60 s) → FINAL (60–90 s) → results
```

- **Scramble:** as before: rigs, patches, abilities, crates, dropships, events, respawns.
- **Reveal:** 60 s before the scramble ends, a plain HUD line names the final and the kinds it reads.
- **Final:** everyone keeps rig and patches; abilities clear. The final's winner wins the match. Ties break on patch total.
- **Draw:** seeded, never the same final twice in a row in a room. Fancier picks (votes, two candidates) can wait.
- **Venues:** staged in Paradiso (Colosseum, Spire, caverns, roads), with the rest of the map fenced off.

The Titan and its code are gone.

## 2. Finals

Each final names the kinds it reads and the rigs it favors. Four to start, built from existing mechanics. Get one
crude version of each playable before tuning any of them.

| Final | Rules | Reads | Favors | Weak |
|---|---|---|---|---|
| **Colosseum Rumble** (built) | 75 s brawl: points for launches, spikes, gun knock-outs; ring-outs count double. | Weight, Edge, Drone | Tether, Anchor | Kite |
| **Long Drop** | Leap off the Spire with one dash. Farthest landing wins. | Lift, Thrust | Kite, Comet | Keel, heavy Weight |
| **Gate Run** | Ring course through the caverns and main road. Most gates in 75 s. | Thrust, Turn, Stride | Comet, Keel, Kite | Anchor |
| **Gunbot Gallery** | Shoot or bat targets in the Colosseum; patch-shaped targets score more. | Drone, Edge | Anchor, no rig | Comet, Keel |

Later ideas, only after playtest: Crate Rush, Hang Time, Last Pile.

**Rule of thumb:** every rig should be best in at least one final and worst in at least one. Fix a rig that wins
nothing through its caps or tuning, not by adding a final.

---

## 3. Making patches felt (done in F2, second pass F2b)

The first pass (bigger, linear numbers) still didn't feel like a new game: the base pilot was already competent and
patches tweaked hidden percentages. F2b changed the shape:

### 3a. Weak start, one stat you can feel per kind, costs
- **Weak start.** A pilot with none of a kind flies at a floor of its rig's value. Each patch adds a step, so a capped
  kind is about 2× the rig and 2.5–3× a fresh pilot (`patchHeadlines`). This applies on every rig, and the rig mechanic
  tables (`movementPatches`) still add their own flavor on top.

| Kind | What you feel | Fresh | Per patch | At 6 (standard) |
|---|---|---|---|---|
| Thrust | cruise and top speed (+10% acceleration each) | 0.72× | +0.21 | ≈2× (cruise 20 → 55 u/s) |
| Lift | jet tank | 0.7× | +0.22 | ≈2× (70 → 202) |
| Turn | air turning | 0.8× | +0.18 | ≈1.9× |
| Stride | run speed, every rig, so ground builds go from slow to very fast | 0.8× | +0.22 | ≈2× (a full Keel runs about 40 u/s) |
| Edge | blade reach, and the blade model grows to match | 0.85× | +0.19 | ≈2× |
| Weight | +20% mass and +15% push each, and the body grows | 1× | — | 2.2× mass |
| Drone | unchanged until F2g | | | |

- **Costs, so builds pull apart:** Thrust costs fast turning and strafing (a speed build carves wide). Weight burns more
  fuel and accelerates a little slower. Lift makes you lighter, so you get launched farther.
- Dash costs stay a share of the base tank, so a fresh pilot gets fewer dashes and Lift gives you more.
- Down-patches are still −1 each with a floor of −2. No stat drops below 0.5×.

### 3a′. Speed you can see
- The camera's speed FOV, boom, bank, dash kick and look-back were all switched off by the OS reduced-motion setting.
  They're now always on. FOV and boom read in two stages: a cruise ramp (10–50 u/s), then an overdrive band (50–95 u/s)
  only big Thrust builds reach.
- Anime speed lines at the screen edge, flickering and scaled by speed.

### 3b. Enough patches to build
- More loot: dropships 4–7 patches, crates 3–4, big crates 7–10, more scatter that lasts longer, and spilled loot lasts 36 s.
- Patches are easier to keep: death spills 35% (was 50%), bounty deaths 60%, and a damage spill needs 55 damage (was 40).
- **All patch** (rainbow): +1 to every kind up to the caps. Half of big crates hold one, and 15% of dropship capsules.
  Once collected it's seven patches, so it spills as seven.
- Harness (8 bots, 8 seeds): mean build went from 16 to 22 positive patches after F2b, a third of pilots end in 25–35, and two thirds cap a kind.
  Bots leave around 450 patches a match to expire, so active humans should land higher. Playtest decides.

### 3c. Cap moments (mock first)
Reaching a kind's cap unlocks one behavior, installed as a capability keyed by kind. Try Weight and Thrust first, crudely.
Rough ideas, not commitments:

- **Weight:** body check. Touching a pilot or crate at speed shoves it; crates burst. The pilot grows.
- **Thrust:** wake. Passing a pilot near top speed buffets them sideways.
- Others (Edge bats bullets, Turn doubles the whiff-carry window, Stride slides knock down, Lift removes the rig trick's limit)
  only if the first two land.

---

## 4. Guns: the half of the build City Trial doesn't have

Right now the gun barely matters: small numbers, Drone is a flat bonus, and found guns are a short loan. The goal is that
a gun build is a real way to win. Start crude: one or two weapons with a visible form change beats five half-done ones.

### 4a. Weapon forms (mock first)
Drone patches transform the held weapon at Drone 3 and Drone 6. Forms belong to the pilot's Drone count, so a swapped
weapon shows up at your level. Rough ideas:

| Weapon | Form 2 (Drone 3) | Form 3 (Drone 6) |
|---|---|---|
| Pistol | Twin: fires from both sides | Ricochet: bolts bounce once |
| Shotgun | Double kick: recoil is a flight verb | Slug: one shell that launches like a heavy |
| Sniper | Pin: a body hit stops momentum briefly | Rail: charge, pierce, headshot launches |
| SMG | Hose: the stream pushes | Juggle: holds a hanging pilot |
| Launcher | Cluster: splits on first bounce | Sticky: sticks, pops on your next shot |

The gunbot's look should change with each form, even if that's just a color or scale change to start.

### 4b–4d. Guns in the fight and in flight
- Gun hits on a launched or hanging pilot extend the hang; teching and parry still answer guns.
- Recoil pushes the pilot opposite the aim (shotgun hops, rocket jumps).
- Weapons add mass: a heavy gun bends how you fly.

### 4e–4f. Worth chasing
- Crate `equipmentChance` from 0.1 to about 0.25, and weapons in dropships.
- Picking up a weapon you already hold refills it and adds one Drone.
- Shotgun and launcher hits knock patches out; shots push loose patches.

Check with the harness that gun builds aren't hopeless (hit rate at speed was a known problem). Playtest judges the rest.

---

## 5. Chaos and anti-snowball

Keep the existing spills, leaking leaders, bounties, down-patches, batting and parry pulls. Add:
- **Leader marker:** a faint glow on whoever carries the most.
- **Event scheduler:** move the existing beats (dropships, Dodgeball Run, Cistern Cache, meteor shower, Prism) onto content
  entries so new events plug in as data. This is the hook for new events.

## 6. Balance harness

`npm run balance -- --jobs 8 --out <scratchpad file>` runs headless seeded bot matches through the real `stepMatch` and
prints a markdown report. Use it to catch numbers that are badly off, not to judge feel. Write reports to the scratchpad,
not into `docs/`, unless one is worth keeping.

---

## Milestones

| | Work | Status |
|---|---|---|
| **F0** | Balance harness, baseline. | Done ([baseline](balance/f0-paradiso.md)) |
| **F1** | Titan removed; reveal, venue staging, ranking, results; Colosseum Rumble; 300 s scramble. | Done ([Rumble](balance/f1-rumble.md)) |
| **F2** | Linear, bigger patch numbers; caps +1; more loot and better retention; All patch. Then F2b: weak start, one felt stat per kind, costs, speed camera and speed lines. | Done, awaiting playtest: "I feel my patches." |
| **Movement feel** | Movement should feel saucy across the board: dash, slide, landing, boost, glide. Camera speed feel is a first step. | Future pass; playtest decides what's flat. |
| **F2g** | Guns, crude: forms for pistol, shotgun and sniper; recoil; better weapon loot. | Playtest: "I want that gun." |
| **F3** | Crude Long Drop, Gate Run and Gunbot Gallery; weighted draw; basic bot behavior per final. | Each one is playable start to finish. |
| **F4** | Cap moments: Weight and Thrust, mocked. | Playtest. |
| **F5** | Event scheduler. | A new event is a content entry and a test. |
| **F6** | Tuning from playtests; more finals. | Ongoing. |

F5 can move earlier if new events are ready before F3.

## Open decisions
Stride stays: ground playstyles must be viable, and the game should reward many different ways to play.

1. **Match score:** the final alone decides (current), or scramble points carry in?
2. **Rumble ring-outs:** fine as a 75 s final test? Confirm after playtest.
