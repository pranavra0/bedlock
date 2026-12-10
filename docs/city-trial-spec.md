# Bedlock: City Trial direction

**One line:** each pilot builds their own way of flying during the match, and the air duels come from that.

Everyone shares the same core verbs: blade, gun, dash and parry. The **rig** you find changes what those verbs are good for. The match is a roaming scramble over a big map, with events and supply dropships along the way, and it ends in the Titan showdown.

## Pillars
1. **Air duels are the main show.** Passes, turns, hangs and reversals near geometry.
2. **Playstyle comes from flight, not from extra buttons.** No new keys come with a rig.
3. **Abilities are found, loud and temporary.** They can be game-breaking because they run out.
4. **The map changes.** Events and physics objects create funny situations.

## 1. Air duel fixes (apply to every rig)
- **Air brake.** Pressing back plus dash in the air stops you hard and stores about 80% of your speed for 0.6 s. Your next heavy, lunge or dash spends the stored speed and gets the `swordMomentum` bonus from it. Overshooting becomes an approach.
- **Whiff carry.** If you swing at a pilot and miss, you keep your speed and turn sharper for about 0.4 s, so you can come back for a second pass.
- **Look-back camera.** A short camera pull toward the pilot you just passed. Presentation only.
- *Fallback, only if the brake isn't enough:* a dash that would pass within about 5 m of a hostile curves around them. Aim stays free.

## 2. Parry
- **Catches every melee hit, including lights,** in a window of about 0.15 s, down from 0.38 s. A whiffed parry still leaves you open.
- **Steals speed.** The defender leaves the parry with the attacker's closing speed, and the attacker drops to a near stop and is staggered.
- **Returns bullets.** Shots caught in the window fly back at the shooter, using the existing deflection.
- **Feels big.** A hit freeze, its own sound and a camera kick. It should be the loudest moment in a fight.

## 3. Rigs
A rig is a flight capability installed on the pilot. You find rigs on the map and in drops, you carry one at a time, and you drop it on death. The starting rig is the current flight model.

| Rig | Flight | Fight |
|---|---|---|
| **Kite** | No hover. Dives build speed and turning keeps it | Hit-and-run |
| **Anchor** | Short dashes, holds still in the air, stronger brake | Duelist that wins hangs |
| **Tether** | Swings off terrain and off pilots | Pulls fights in and slingshots |
| **Comet** | One charged burst, wide turns | Crosses the map and opens with a heavy |

**What this needs:** rig tuning in `packages/content`. Rigs adapt the existing motor and flight capabilities, with only Tether's swing as a new mechanic. They also need a rig pickup, snapshot and prediction fields, a visible silhouette for each rig, and bot handling for each rig.

## 4. Patches
Chips become small stackable **patches**: HP (as now), fuel, turning, blade reach and armor. Getting hit spills some of your patches and a death spills more, so fights are about stealing them. Patches have per-stat caps and stay small. The rig is the identity, not the patches.

## 5. Abilities
The store and credits go. Abilities come from drops and the map as **charges or a timer**. The current five stay as the starting pool. New ones should change the map or the fight: cutting holes, raising buildings, Orbital Barrage, Prism. The Capsule (it drifts down, the last pilot to bat it owns it, and it pays out on landing) is one source of these abilities.

## 6. Match flow
1. **Scramble (about 6 min).** Roam, collect rigs, patches and abilities, and fight to steal them.
2. **Events** every 60–90 s, announced a few seconds early:
   - **Supply dropships**, as now. They stay the main source of loot.
   - Others to try: a meteor shower that leaves craters, a dropship crash full of loot, a gale through one district, a giant Dodgeball rolling down the main street.
   - Each event is a content entry that combines existing mechanics where possible.
3. **Final: the Titan showdown, unchanged.** It is the only final for now. The pilot with the most patches becomes the Titan.

## 7. Map
Bigger and more vertical than the current arenas. Dunes becomes the outskirts. A dense core with towers, arches, a canyon and overhangs gives dogfights geometry to fly around. The map needs landmarks the events can change, and spawn points for rigs, patches and abilities.

## Milestones
- **C1.** Air brake, whiff carry, look-back camera and the parry changes, on the current game. Playtest.
- **C2.** Rigs: Anchor and Kite first, then Comet and Tether.
- **C3.** Patches replace chips. Getting hit spills patches. Remove the store and credits.
- **C4.** Abilities become pickups with charges, with the Capsule as their source.
- **C5.** An event scheduler. Dropships move onto it, then two new events.
- **C6.** The map core and a 6-minute scramble.

## Open questions
- Does a rig drop on death, or downgrade one tier?
- How many patches spill per hit?
- How does a bot choose and use a rig?
