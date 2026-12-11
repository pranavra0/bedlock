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
| **Keel** | Runs, slides and skates; weak jets | Wins on the ground and comes up off ramps and walls |

**What this needs:** rig tuning in `packages/content`. Rigs adapt the existing motor and flight capabilities, with only Tether's swing as a new mechanic. They also need a rig pickup, snapshot and prediction fields, a visible silhouette for each rig, and bot handling for each rig.

## 4. Patches
Chips become stackable **patches** that pull against each other, like City Trial's: **Lift** (your rig's trick: glide, hover hold, burst or tether; without one, a bigger tank), **Thrust**, **Turn**, **Edge** (blade reach) and **Weight** (hits harder and is thrown less far, but flies worse). Each rig has its own cap per stat, so a rig swap reshapes your build and drops the overflow. Red **down-patches** in drops take one away, down to −2; a negative Weight makes you a lighter pilot.

Fights move patches by verb: gunfire and lights pop them out slowly; a launch knocks two out along the launch line for the chaser to catch, even in mid-air; a spike drives three into the ground beneath the victim; a parry steals one straight into your hands. A death spills half and clears down-patches. The rig is still the identity; patches shape it. The pilot with the most patches becomes the Titan (to be revisited).

### 4b. Patches, second pass (C3b)
The first pass made patches City Trial's stats with Bedlock numbers: linear bumps you can't feel, and the hoarder wins by avoiding fights. The spill verbs are the part that works. This pass puts the weight on how patches move, and makes the movement kinds read through the rig.

1. **The blade bats loose patches.** Any blade swing that touches a loose patch, flying or on the ground, sends it off. A light sends it toward the crosshair at about 18 u/s, a heavy along the swing at about 30 u/s. The batter can collect it at once; everyone else is held off for 0.3 s. A victim who bats back its own spill can take it straight back. A successful parry pulls every loose patch within 4 m into the parrier's hands. Red down-patches bat too, so you can knock one into a rival.
2. **Loaded pilots leak.** The damage per trickled patch is `30 × 8 / max(8, carried)`: 30 up to 8 carried, 15 at 16, 10 at 24. A launch or spike knocks out one more per 10 carried. The leader becomes the piñata.
3. **Movement patches read through the rig.** Lift is how much of the rig's trick, Thrust how hard it pushes, Turn how well it steers:

   | | Lift (how much) | Thrust (how hard) | Turn (how well it steers) |
   |---|---|---|---|
   | No rig | +10% tank | +7% acceleration, +4.5% top speed | +9% air turn |
   | Kite | −10% glide gravity | +0.1 dive gain, +3% top speed | +0.25 glide turn, −10% glide drag |
   | Anchor | +0.2 s hover hold, −8% dart fuel | +3% held speed (up to 100%), +1 dart speed | −1 dart rearm tick |
   | Tether | +3 range, +0.2 s line | +1 reel, +0.05 slingshot | +0.02 rad hook cone |
   | Comet | −8% recharge | +2 burst speed | +0.15 fast turn (its weakness, capped low) |

   A rig swap reinterprets the same pile: Thrust gathered as Kite dive speed becomes Comet burst speed.
3b. **Ground play.** Running tops out at 8 u/s while the jets cruise at 28–48, so the ground is a place you leave. Two parts:
   - **Keel**, a fifth rig that lives on the ground. It runs fast, its slides keep their speed and pick up speed downhill, and its ground dash chains into a slide without bleeding speed. Its jets are weak with a small tank, so it climbs by wall kicks and ramps, not by thrust. Dunes slopes and the city's streets are its terrain. It is built from the motor's run, slide and dash tuning, and only gets a new mechanic if slide carry can't be tuned there. Its Lift, Thrust and Turn read through it like the other rigs:

     | | Lift (how much) | Thrust (how hard) | Turn (how well it steers) |
     |---|---|---|---|
     | Keel | longer slides and skates (less slide friction and skate bleed) | +run speed, +ground dash speed | +slide steer, +skate turn |

   - **Stride**, a sixth kind that every rig collects: each patch adds run speed, ground acceleration, slide carry and ground dash speed, and makes a grounded dash cheaper. The caps are rig-shaped: Keel high, Kite and Anchor low. It sits with Edge, Weight and Drone as a kind that doesn't read through the rig.
   - First numbers (in `packages/content`): Keel runs at 12 u/s (8 standard), slides with 1.4 friction (4.5), ground-dashes at 15 + 8 for 0.6 of the fuel, and skates above run speed losing 3.5 u/s each second. Its tank is 65 and its jets push 27 (38), ramps 44. Each Stride adds 0.6 run speed, 6% ground acceleration and 0.8 ground-dash speed, takes 8% off slide friction and 7% off the ground dash's fuel. Stride caps: Keel 7, no rig 4, Tether and Comet 3, Kite and Anchor 2.
   - The skate is the one new mechanic: tuning alone could keep a crouch-slide's speed, but not a ground dash's or a landing's while running.
   - Open: whether a grounded dash should rearm faster for everyone.
4. **Drone** replaces nothing and joins the set: +6% fire rate and +1 magazine round per patch, the first way to build toward the gun. The set is Lift, Thrust, Turn (movement through the rig), Edge (blade), Weight (body) and Drone (gun).
5. **Readable builds.** Patches show as colored tiles on the harness, and a pilot carrying 16 or more glows faintly. Presentation only.

Order: 1 and 2 together, then 3, then 4, then 5.

## 5. Abilities
The store and credits go. Abilities come from drops and the map as **charges or a timer**. The current five stay as the starting pool. New ones should be inspired by Kirby Air Ride abilities! https://wikirby.com/wiki/Category:Copy_Abilities_in_Kirby_Air_Ride - they should be bedlockified though! they should make sense given the tradeoffs of bedlock (u sacrifice gunbot temporarily to use it) 

**Implemented (C4, first cut).** Every ability is a copy ability with charges; there is no timer. A cast spends a charge up front, and the last one unequips the ability while the gunbot is still out. The pool is six. Skyhook, Courtesy Launch and Wrong Way were cut: they were the least chaotic and read as utilities, not copies.

| Ability | Charges | Kirby root | The gunbot sacrifice |
| --- | --- | --- | --- |
| Dodgeball | 2 | Bomb, rolled big | The gunbot rides inside the ball. |
| Meteor | 3 | Needle/stone drop | The gunbot holds the cast point while you dive. |
| **Twister** | 2 | Tornado | You throw the gunbot like a boomerang and it becomes a funnel that sweeps up pilots, gunbots and loot (any body), grinds them and flies back. |
| **Big Wheel** | 1 | Wheel | You ride the gunbot as a wheel for 7 s: fast, forward-only, slope-hungry, bounces off walls, and rams anything in front of it harder the faster you go. No blade, no gun. E bails out. |
| **Wild Goose** | 1 | Bomb/needle, and a Grey Talon-style hand-off | Control passes to the gunbot. Your body stands defenceless while you fly it forward-only with the camera. It explodes on contact or terrain, or on E. |
| **Boombox** | 3 | Sleep and Sound | A short cone blast that launches. Each charge in a set is louder than the last, so the third is the big one. |

Sources: the round starts with three different abilities standing at supply sites, and capsules roll them more often than before (equipment 0.8, of which 0.55 abilities). A drop keeps its charges. Grabbing the ability you already carry tops it up; grabbing a different one swaps only while the gunbot is docked. Open: dedicated POI spawners rather than supply sites, respawning map abilities, and whether some abilities should be timers rather than charges.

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
- **C3b.** Batted patches and the leak, then rig-shaped movement patches, Drone, and readable builds (section 4b). Then ground play: Keel and Stride (3b).
- **C4.** Abilities become pickups with charges, with the Capsule as their source. *First cut done: Twister, Big Wheel, Wild Goose and Boombox (section 5); awaiting playtest.*
- **C5.** An event scheduler. Dropships move onto it, then two new events.
- **C6.** The map core and a 6-minute scramble.

## Open questions
- Does a rig drop on death, or downgrade one tier?
- How many patches spill per hit?
- How does a bot choose and use a rig?
