# Bedlock — Game Vision and Implementation Plan

Status: proposal, December 2026. It builds on [design-review-2026-12.md](design-review-2026-12.md) and supersedes that document's sections 7–11. M1–M4 are implemented; see the status notes under each milestone in section 13.

---

## The pitch

> **You and your drone strip a dying ruin for salvage, and strip each other.**
> Your drone shoots and your blade steals. What you carry protects you, and it only counts once you get it out.

Bedlock is an arena fighter-shooter for PC browsers. Up to eight salvagers with jetpacks, swords and a small shooting drone fight over **chips** inside failing industrial infrastructure.

- **Chips are your armor and your score.** Every hit knocks them loose.
  - **Gunfire spills chips onto the ground.**
  - **Blade hits take chips straight into the attacker's hands.**
- **Chips only count once banked** on the extraction **Lift**, a dropship that arrives on the map's rhythm.
- **Your drone is your gun, your ability and your grapple anchor.** Its power comes with one catch: sending it away means you are fighting with only your sword.

---

## 1. Identity

### 1.1 The five pillars

1. **Pilot and Drone.** Every player is two bodies. The drone rides your shoulder as your gun, or you send it into the world, where it becomes whatever its module makes it. Abilities have no cooldowns: **the price of an ability is your gun.** This is the GunZ gun/sword switch, rebuilt as a spatial decision.
2. **Blades take, guns break.** Both verbs are fully viable, and they produce different outcomes. Gunfire wears stacks down from safety but scatters the loot for anyone nearby. The blade is the only way to take chips directly, at the risk of being parried. Melee is the high-reward verb; guns are the reliable one.
3. **Everything is salvage.** Chips, drone modules, drones and the Salvage Frame are all physical objects. They can be knocked loose, batted, pulled, stolen or dropped. Nothing is a number in a menu.
4. **The ruin moves.** Each map is a failing machine with a **Cycle**: a telegraphed, map-wide change such as Sluice's lock flooding and draining. Extraction, routes and hazards follow it. Players learn the machine as well as each other.
5. **Same kit, no progression.** Everyone starts every life identical. Differences come from what you pick up this life, what you carry and how well you move.

### 1.2 What Bedlock deliberately is not

- **Not a hero shooter.** There are no classes and no loadouts.
- **Not a cooldown game.** No ability has a timer; the drone's absence is the cost.
- **Not a vertical economy.** There is no store, no stats, no in-match upgrades and no meta-progression.
- **Not a collision game.** Speed creates opportunities and fuels lunges, but damage always comes from an intentional strike or shot.
- **Not a parry-clash simulator.** Parry rewards reading a committed swing; there are no blade-on-blade clash states.
- **Not three minigames.** Racing, hunting, stealing and defending all come from the same rules about chips.

### 1.3 Influences, and how each one is transformed

| Influence | What we take | How it becomes Bedlock |
| --- | --- | --- |
| Sidearms.io | Arcade pickups, weapons with abilities, a winner who pilots a mech | Drone **modules** (a gun and a deploy behavior), and the **Salvage Frame** you buy with your own chips |
| GunZ | Gun and sword in one character, movement tech, sword blocks bullets | The drone/blade split, blade-batting of drone bolts, dash and lunge cancels |
| Smash | Knockback that grows with damage, tumble, teching, edge-guarding | Launch → tumble → follow-up; **wall pin** and **tech**; launches aimed into the ruin |
| Neon White | One object with many uses, decided in the moment | The drone: gun, sentry, pad, well, mirror, ball, grapple anchor, chip collector |
| Titanfall | Momentum traversal, the call-down mech | Jet, slide and grapple flow; the Salvage Frame event |

---

## 2. Fiction that explains the rules

The fiction exists to make the rules intuitive. Keep it light in the game itself.

- **Salvagers** strip the ruins of decommissioned infrastructure. Sluice is a failed transfer lock.
- **Chips** are salvaged control cores. Salvagers bolt them onto their suits as plating, so carrying them protects you. They knock loose when hit.
- **The drone** is a cheap salvage robot. It mounts whatever tool you find (a **module**), carries what it touches home, and has opinions. Rebooting drones sulk.
- **The Lift** is the buyer's dropship. It lands only when the machine allows: when the lock drains and the gantry is clear.
- **The Salvage Frame** is an old work mech, kept in a pod. It runs on chips. Pour enough in and it's yours until the cores burn out.

---

## 3. The rulebook

If a mechanic doesn't fit on this page, it doesn't ship.

1. **Move.**
   - Run, slide, wall jump, **tap Shift to dash, hold Shift to jet**, hold **T** to grapple.
   - Jet and dash spend fuel. Grapple has a short cooldown and latches onto terrain *or any deployed drone*.
2. **Shoot.** **LMB** fires your drone while it's docked. Drone shots are fast projectiles. They can be dodged, batted and reflected.
3. **Strike.**
   - Tap **Q** for a light strike.
   - Tap **Q** with a target in your lunge cone to **lunge-strike** toward them.
   - Hold **Q** for a heavy strike, which launches the target in the direction you're aiming.
   - Aim a heavy strike steeply down in the air to **dive**.
   - The blade bats projectiles and bodies.
4. **Parry.** **F** opens a short window. Parrying a strike staggers the attacker and gives you a free punish.
5. **Deploy.**
   - **E** sends your drone to where you're aiming. It becomes its module's **deployed form**. **E** again recalls it.
   - While the drone is away, you can't shoot.
   - Drones can be shot, batted and destroyed. A destroyed drone drops its module and reboots at your shoulder after a delay.
6. **Plating.**
   - Chips you carry absorb half of every hit. Each absorbed chunk knocks a chip off you.
   - **A blade hit transfers knocked-off chips to the attacker.**
   - **Anything else spills them** in the direction of the hit.
   - Dying bursts everything you carry.
7. **Launch.**
   - Strong hits launch you. The lower your health, the further.
   - A launched pilot tumbles briefly.
   - Hitting a wall hard while tumbling **pins** you, unless you **tech** by pressing Space at contact, which rebounds you instead.
8. **Bank.** Stand on the **Lift** while it's landed to bank carried chips over time. Banked chips are score and can never be lost.
9. **Pick up.**
   - Drive through chips and modules to collect them. Your drone collects anything it touches.
   - You hold one module; picking up another swaps it.
10. **The Frame.** Pour chips into a **Salvage Frame** pod to pilot the mech until its timer ends or it's destroyed.

That is the whole game. Everything after this section is detail, numbers and content.

**Controls:** WASD, Space, Shift, Ctrl, LMB, RMB (aim), Q, F, T, E. Ten actions, down from about sixteen. **Removed:** R (reload), G and X (casting), E/scroll/1–9/0 (card selection).

---

## 4. The kit in detail

### 4.1 Movement (kept nearly as-is)

The current locomotion is the game's best asset. Keep:

- Aimed jet: fuel 100, 31/s.
- Tap-Shift dash: keeps its current feel and the 180 ms tap/hold split.
- Slide and wall jump.
- Grapple: hold T, 1.45 s readiness.

Changes:

- **Remove movement-based weapon spread.** Speed should never make you worse at fighting.
- **Grapple can latch onto deployed drones**, yours or anyone's. A drone tossed into open air is an anchor you placed. An enemy sentry in a doorway is an anchor they gave you.
- **Pursuit dash, emergency recovery and firmware** are replaced by general rules (4.2, 4.3).

### 4.2 The blade

Design goal: melee is the most exciting verb in the game, with GunZ intent and Smash consequences, and it should never feel like lancing.

| Move | Input | Purpose | Notes |
| --- | --- | --- | --- |
| **Light** | tap Q | Fast poke that steals, keeps the target close, and bats projectiles | Reach goes up from 2.7 to **3.4**. Low push, so follow-ups stay in range. |
| **Lunge** | tap Q with a target inside a 7 m, ±14° cone | Fixes reach at speed: a committed dash-strike | About 0.18 s travel along a locked direction, clipped by cover. A whiff costs 0.3 s of blade and dash lockout. Approach speed adds lunge distance (the `swordMomentum` profile). |
| **Heavy** | hold Q | **Aimed launch.** The camera picks the launch direction within a cone. | Windup goes down from 0.45 to **0.35 s** with the telegraph kept. It commits movement. A light hit interrupts it (existing rule). |
| **Dive** | heavy aimed more than 50° down while airborne | Meteor becomes a base move: plunge, shockwave, and launch from height | Reuses the Meteor plunge plan and damage-from-height. |
| **Bat** | any active swing | Reflects drone bolts, rockets, pipes, balls and drones | Existing sword response and deflection. Credit transfers to the batter. |

**Parry (F)**, retuned to reward reading:

- Window goes **down from 0.75 to 0.25 s**. Cooldown goes **down from 4.5 to 1.2 s**.
- Success **staggers the attacker for 0.6 s** (blade and drone fire locked, steering reduced). The defender's next strike within that window is guaranteed to land.
- A whiffed parry locks the blade for 0.5 s; it no longer locks guns for seconds.
- Parry beats a committed heavy or lunge. A light strike or gunfire beats the parrying player. *Melee stays honest without long lockouts.*

**Launch, tumble, pin and tech.** This is the advantage state the game currently lacks.

- **Launch:** strong hits launch. The existing health multiplier applies: 1.0× at full health, up to 1.6× when nearly dead.
- **Tumble:** about 16 ticks of reduced steering (existing recovery). The victim's arc is readable. The attacker who gets to where the victim is going first gets the follow-up, which is where movement skill pays off.
- **Pin:**
  - A tumbling pilot who hits a wall (|normal.y| < 0.25) faster than 14 u/s is **pinned** for 0.45 s and can't move.
  - Pinning deals no damage; it is a setup.
  - Pinned pilots take normal damage, so it is a chance for a heavy, a lunge or a steal.
- **Tech:** pressing Space within the existing 9-tick buffer before wall contact **rebounds** you instead of pinning you. This is the existing wall rebound. Techs keep momentum, so a well-teched launch is an escape.
- **Juggle limit:** the existing repeated-launch resistance (32% response inside 22 ticks) stops infinite combos.

**Skill ladder, using the same buttons:**

- **Beginner:** lights and lunges on whoever is closest.
- **Intermediate:** heavy launches aimed into walls; parrying obvious heavies.
- **Expert:**
  1. Bat a bolt back to stagger the target.
  2. Dash-cancel into a lunge.
  3. Steal two chips.
  4. Heavy launch into the pier.
  5. Grapple to the deployed sentry to cut off the tech.
  6. Strike the pinned target.

### 4.3 The drone

The drone is Bedlock's signature. It is already the most-loved piece of character, so it becomes the most important mechanic.

**States:**

| State | What it does | You can |
| --- | --- | --- |
| **Docked** | Rides your shoulder (current `droneMuzzle` anchor) and fires your module's weapon | shoot, aim, deploy |
| **Deployed** | Travels to your aim point (up to 30 m, stops at terrain or hovers at range) and becomes the module's deployed form | strike, move, recall; you **cannot shoot** |
| **Recalling** | Flies back to you at 45 u/s along an unobstructed path; can be batted or shot | strike, move |
| **Rebooting** | Destroyed. Its module drops on the ground. It returns docked with the base module after 6 s. | strike, move |

**Rules that apply to every drone, whatever its module:**

- **It is a body.** It has a hurtbox (45 HP), can be batted, launched, pulled by Skyhook and redirected by pads. The existing `addBody`, `swordResponse`, `contactSphere`, `addPropHurtbox` and impulse paths cover all of this.
- **It is a grapple anchor** for anyone while deployed. The anchor follows the drone, so a moving drone becomes a moving anchor, and batting it away cuts the tether.
- **It collects what it touches.** It holds up to 8 chips plus one loose module, and delivers them when it docks. If it is destroyed, it spills what it holds.
- **A deployed drone counts as your presence.** Chips it collects are yours, and a sentry's kills are yours.

**Why this is the right way to do abilities:**

- There are no cooldown timers to track. The decision is always "is my gun worth more on my shoulder or out there?"
- Abilities become physical and **counterable by the same verbs as everything else**: shoot the pad, bat the well, grapple the sentry.
- It folds every current ability into one rule set. Skyhook, Courtesy Launch, Mirror, Kickback, Rail and Dodgeball already exist as placed or launched entities.
- It creates the GunZ gun/sword switch as **spatial** play. Sending your drone out turns you into a sword fighter for that period. Recalling it under pressure is a real moment.

### 4.4 Modules (drone loadouts found in the world)

Each module has a **docked fire** and a **deployed form**, and a single **charge** (0–100) shared by both. Firing spends charge per shot and deploying drains it per second. At zero, the module burns out and the drone reverts to the base module. There is no reload.

| Module | Docked fire | Deployed form | Reuses |
| --- | --- | --- | --- |
| **Base** (infinite) | Semi-auto bolt: 9 dmg, 4/s, fast projectile | **Sentry**: fires a weaker bolt (5 dmg, 1.5/s) at visible enemies within 25 m | pistol stats → projectile flight; `launchFlight` |
| **Scatter** | 7-pellet burst, short range | **Kickback mine**: a cone blast when an enemy enters 5 m, then re-arms after 1.5 s | shotgun; `kickback` impulse |
| **Rocket** | Rocket: blast, self-launch | **Courtesy Launch**: the drone flattens into a launch pad that redirects anyone | launcher flight; `pad` redirect surface |
| **Hook** | Rifle bolt: steady mid-range | **Skyhook**: a gravity well at the drone that pulls bodies *and loose chips* | rifle; `field` force field |
| **Prism** | Revolver bolt: heavy single shots | **Mirror**: a reflector plane that returns projectiles | revolver; Mirror reflector (detached from the pilot) |
| **Rail** | Charged piercing shot | **Tripwire**: fires a Rail down its facing when an enemy crosses the lane | precision; `rail` pierce |
| **Pipe** | Bouncing pipe grenades | **Dodgeball**: the drone inflates into the giant ricochet ball and launches whoever it hits | pipe flight; `dodgeball` projectile |

- Modules spawn at fixed **module sites** (today's card sites) and sometimes drop from capsules.
- They drop when your drone is destroyed, and they drop on death if charge remains.
- **Steal-by-destruction:** batting an enemy drone into the ruin and shooting it out of the air both work. Its module falls where it dies.

Content rule: a new module is a new row here. It names a docked weapon and a deployed form built from existing capabilities. No module may introduce a new timer or a stat bonus.

### 4.5 Chips: plating, strip, steal, burst, bank

**Plating:**

- While you carry chips, **50% of incoming damage goes to plating** instead of health. Every **8 plating damage knocks off one chip**, tracked with a per-pilot fractional accumulator.
- If you run out of chips mid-hit, the remainder goes to health.
- The carry cap is **30**. A full stack is effectively about 240 extra plating against half of each hit. That makes you *tough but leaky*: a fountain everyone can see.

**Where knocked-off chips go:**

- **Blade hit:** to the attacker's carried stack. This is the steal. If the attacker is at the cap, the overflow spills.
- **Drone bolt, blast, sentry, ability or environment:** spill along the hit direction, using the existing `scatter`, biased.
- **Death:** everything you carry bursts in a ring. A chip you take from a pilot can't be collected by that same pilot for 1.5 s, so dying players can't vacuum their own burst.

**Bank:**

- While the Lift is landed, standing on its deck banks **6 chips/s**, so a 30-stack takes 5 s.
- Banked chips are score.
- Banking strips your plating, so you leave fragile.

**Visibility:**

- Carried chips render as glowing plates on the suit. The glow scales with the stack and is visible through haze at distance.
- The scoreboard shows banked and carried for everyone.
- A big carrier is a bounty without any bounty system.

**Spawn:**

- **Capsules** drop every 20 s at the current supply sites and break into 6–10 chips. Today's supply system, retuned.
- Chips can also be **salvaged from the ruin**: certain breakables drop chips. The existing fracture system already handles bridge leaves and baffles.

**Removed:** credits, kill credits, death credits, streaks, bounties, the death store, the chip cap of 15, and Titan selection by chip rank.

---

## 5. The arena

### 5.1 The Lift (extraction)

- Arrives every **75 s** at one of 3–4 authored pads. The pad is announced with a beacon 15 s ahead, and the Lift stays **20 s**.
- The deck is solid geometry, so it can be fought on, grappled to, launched off and pinned against.
- It reuses the current supply `delivery` timeline and the `dropship-view.ts` presentation.
- **Last Lift:** the final arrival of the match stays 30 s and banks at double rate. This gives an end-of-match convergence with no special rules beyond timing.

### 5.2 The Cycle (each map's rhythm)

Each map is a failing machine with one large telegraphed state change that alternates on a fixed period. The Lift schedule is tied to it.

**Sluice: the lock floods and drains.**

- **Flooded (about 45 s):**
  - The channel and bowl fill to the waterline.
  - Water is a *drag field* (slows bodies) plus a *current* toward the spillway grate. Both are built from the existing force-field system.
  - Loose chips in water drift to the spillway and pile up at the grate. This is a natural hotspot.
  - Low routes are closed and high routes matter.
- **Draining (about 30 s):**
  - The channel empties and exposes floor routes and the grate pile.
  - The Lift lands on the side the drain opens.
- The existing transfer-bridge fractures, salvage crane and spillway set dressing are already this story. The Cycle makes them gameplay.

Future maps each get their own Cycle: a furnace vent cycle, a crane yard that swings, a dam face that sheds panels. That is content on top of the same field, terrain-state and Lift systems.

### 5.3 The Salvage Frame (the mech, as an event)

- At **40%** and **75%** of match time, a Frame pod drops at an announced site.
- **Claim:** stand in the pod and pour chips. It takes **12 chips**, poured at 6/s. Pouring is interruptible, and chips already poured stay in the pod for whoever finishes. A contested pour is a classic scramble.
- **Pilot it for 35 s.**
  - The Frame uses the Titan rig and a trimmed kit: **Strike, Rocket Charge and Cataclysm slam**.
  - Overdrive, Seismic and the extra leap are cut to keep the kit readable in a 35 s window.
  - Frame hits knock off **double** chips. The Frame vacuums loose chips in a 4 m radius.
  - The Frame **cannot bank**. When the timer ends, the pilot ejects carrying everything collected, which makes them the most valuable target on the map.
- **Kill the Frame:**
  - Health: 600 in FFA, or 450 × enemy crew size in Crews.
  - On death, its hold bursts, and the pilot ejects at 30% health with nothing.
- This keeps the Sidearms homage (the strongest player tends to afford the mech) without turning the match into two modes. Spending chips on it is a real trade against score.

### 5.4 Hazards

The Sluice spillway grate in flood is a hazard: a tumbling pilot launched into the grate current is dragged and pinned. The ruin is a weapon in launch aiming, but it is never instant death. Ring-outs are deliberately excluded for now (see Q2).

---

## 6. Match formats

| | **FFA** | **Crews (4v4)** |
| --- | --- | --- |
| Players | 2–8 | 8 |
| Win | First to **150 banked**, or most banked at **8:00** | First to **400 team-banked**, or most at **10:00** |
| Bank | personal | shared team bank; carried chips stay personal (and can be passed by **dropping**: Ctrl+E tosses 5) |
| Frame | individual claim | crew can pool pours |
| Friendly fire | — | off for damage, **on for physics** (you can launch and pad your teammates) |
| Respawn | 4 s, safest seat (existing scoring) | 4 s, crew-side seats |

- Spawn protection stays at 1.2 s.
- Spawning with zero chips and the base module is the "same kit" pillar.

---

## 7. Depth model

### 7.1 Neutral → advantage → conversion → reset

| Phase | What decides it | Tools |
| --- | --- | --- |
| **Neutral** (10–40 m) | Who controls space and who commits first | Drone fire, deployments (sentry lanes, well, mirror), movement lines, carried-stack threat |
| **Opening** | A read, or being caught out of position | Lunge, batted bolt, parry, pad trap, tripwire, a Frame charge |
| **Advantage** | Tumble or pin | Aimed heavy into walls, Skyhook pull, the grapple cut-off |
| **Conversion** | How many chips you take, and whether you take them *directly* | Blade steals, pinned punishes, collecting spills before third parties do |
| **Reset** | The tech, the escape, or the third party arriving | Rebound tech, dash, grapple out, recalled drone |

Today's Bedlock has only neutral. This structure is where the missing depth comes from.

### 7.2 Playstyles and their counters

| Style | Plays like | Strong against | Weak against |
| --- | --- | --- | --- |
| **Cutter** (blade-first) | Lunges, steals, keeps drone deployed as a sentry or well | Carriers, gunners who let them close | Parry readers, Scatter mines, Prism mirrors |
| **Gunner** (drone-first) | Keeps drone docked, strips stacks from range | Cutters on approach, Frame | Third parties stealing their spill, Prism, batting |
| **Runner** (bank-first) | Small stacks, fast Lift trips, techs out of trouble | Slow fighters | Gunners on Lift approaches, pads, wells |
| **Scavenger** (opportunist) | Hook well on spills, drone as collector, third-parties fights | Duelists | Sentries guarding spills, Frame |
| **Warden** (controller) | Deploys at the Lift or grate: pads, mirrors, tripwires | Runners | Cutters who bat drones, Rocket splash |

Each style needs the others to feed it, and none can ignore the others: the chips and the Lift are shared and visible.

### 7.3 What a player does at each timescale

- **Every second:** steering lines through the ruin, aiming bolts, watching for telegraphs, reading stacks.
- **Every 5 s:**
  - Shoot or close?
  - Keep the drone or send it?
  - Lunge now or bait the parry?
  - Collect the spill or chase the carrier?
  - Tech the wall?
- **Every 30 s:** a capsule lands, a module respawns, a big stack flies past, a Lift beacon lights, the lock starts to flood.
- **Every 75 s:** the Lift lands. The map converges, and carriers decide whether to bank or hold.
- **Over the match:** greed versus safety, two Frame events, and a Last Lift finale.
- **Across matches:** mastery of the machine (Cycle timing, grate piles, Lift pads) and of your hands (lunge cancels, tech timing, aimed launches).

---

## 8. Scenarios

1. **The pickpocket.**
   - A Gunner holds the bridge, plinking a Runner's 18-stack; chips rain onto the deck.
   - A Cutter drops from the gantry, bats one bolt back at the Gunner and lunges the Runner, taking 3 chips.
   - The Runner parries the follow-up heavy. The Cutter is staggered, and the Runner steals 2 back.
2. **Pin and cut-off.**
   - A Cutter heavy-launches a low-health carrier toward the bridge pier.
   - The carrier mistimes the tech and is pinned.
   - The Cutter's deployed Hook well, placed earlier above the pier, pulls the falling chips up and in, and a lunge collects the rest.
3. **The Lift ambush.**
   - A Warden flattens a Rocket drone into a pad at the foot of the Lift ramp.
   - Two Runners boost onto it and are flung over the deck into the flooded channel. Their chips drift toward the grate.
   - The Warden recalls, re-docks and starts firing.
4. **Drone theft.**
   - An enemy Prism mirror blocks the bank approach.
   - A Runner bats the mirror drone into the wall twice; it breaks.
   - The Prism module drops, the Runner drives through it, and now holds the mirror.
5. **The grate pile.**
   - During flood, three fights' worth of spills drift to the spillway grate.
   - Draining starts. Everyone knows where the pile is.
   - The first Scavenger deploys Hook over the grate while fighting off the second arrival with only a blade.
6. **The Frame pour.**
   - A carrier with 14 chips starts pouring into the pod.
   - A Gunner interrupts at 9 poured. The pod now holds 9, so anyone can finish with 3 more.
   - A Runner with 4 chips dives in and claims a Frame they could never have afforded.
7. **Last Lift.**
   - 30 s at double banking rate.
   - The leader is carrying 26; second place has banked 12 less.
   - Second place doesn't need to out-bank the leader, only to take 6 chips with the blade on the deck.

---

## 9. Starting tuning (provisional)

All of this belongs in `packages/content`.

| Area | Value |
| --- | --- |
| Pilot health | 100 |
| Plating | 50% of damage; 8 damage per chip; carry cap 30 |
| Steal | Blade-knocked chips go to the attacker; overflow spills |
| Base bolt | 9 dmg, 4/s, speed 140 u/s, radius 0.12, falloff from 35 to 60%, headshot ×1.35 |
| Light | 26 dmg, reach 3.4, repeat 0.5 s, push 4 |
| Lunge | cone 7 m / ±14°, 0.18 s travel, whiff lock 0.3 s |
| Heavy | 0.35 s windup, 44 dmg, push 18 (+50% at full approach), aimed launch cone ±35° |
| Parry | window 0.25 s, cooldown 1.2 s, attacker stagger 0.6 s, whiff blade lock 0.5 s |
| Tumble / pin | 16 ticks of reduced steering; pin above 14 u/s into a wall for 0.45 s; tech buffer 9 ticks |
| Drone | 45 HP, 30 m deploy range, recall speed 45 u/s, reboot 6 s, holds up to 8 chips |
| Modules | charge 100; per shot or per second costs per module; site respawn 20 s |
| Capsules | every 20 s, max 3 on the map, 6–10 chips each |
| Lift | every 75 s, 15 s warning, 20 s landed, banks 6/s; Last Lift 30 s at 12/s |
| Frame | 12-chip pour at 6/s, 35 s duration, 600 HP (FFA), double knock-off, 4 m vacuum |
| Respawn | 4 s, spawn protection 1.2 s |

---

## 10. What changes in the current game

| Current system | Fate |
| --- | --- |
| Jet, slide, wall jump, Shift dash, grapple | **Kept.** Grapple gains drone anchors. |
| Movement spread | **Removed.** |
| Pistol (hitscan) | **Becomes** the base drone module (projectile bolt). |
| Weapon cards, inventory, card select, sacrifice (G/X/1–9/E/scroll) | **Replaced** by one module slot on the drone. |
| 9 card abilities | **Folded into module deployed forms:** Kickback, Courtesy Launch, Skyhook, Mirror, Rail, Dodgeball. **Meteor** becomes the base Dive. **Wrong Way** is removed (dash covers it). **Knockdown** is removed (lock-on auto-targeting). **Arc Shot** is removed. |
| Sword light / heavy | **Kept and retuned.** Lunge, aimed heavy and Dive are added. |
| Parry | **Kept and retuned:** shorter window and lockouts, stagger and guaranteed punish. |
| Pursuit dash, emergency recovery | **Removed.** Tumble, pin and lunge cover the need. |
| Wall rebound | **Becomes Tech.** |
| Health-scaled knockback, launch recovery, hitstop | **Kept.** |
| Credits, streaks, bounties, death store | **Removed.** |
| Hardware and firmware | **Removed.** Aftershock becomes the Dive shockwave. Slipstream's release retention becomes base grapple behavior *if* playtesting wants it. Elastic's values seed Tech tuning. |
| Chips (rank, cap 15, one third dropped on death) | **Reimagined:** plating, steal, Lift banking. |
| Supply capsules | **Kept and retuned** (chips only). |
| Card sites | **Become** module sites. |
| 240 s FFA → Titan finale | **Replaced** by a continuous match with Lift, Cycle and Frame events. |
| Titan kit | **Trimmed** to Strike, Charge and Slam for the Frame. Overdrive, Seismic and Leap are archived. |
| Bridge fractures, salvage crane | **Kept.** Breakables can drop chips. |
| Bots | **Rewritten goals** (chips, Lift, deploy, lunge, parry, tech). |
| ECS, deterministic tick, prediction, parity traces | **Kept.** This is what makes all of the above affordable. |

---

## 11. Presentation and UX

- **HUD**, kept compact per the art bible:
  - Health with a plating ring (chip count) around it.
  - Drone state icon (docked / deployed / recalling / rebooting with timer) and module charge bar.
  - Lift beacon and timer.
  - Cycle state ("FLOODING 0:12").
  - Banked score and leader.
  - **Remove:** card strip, cast prompts, shop, firmware callouts, reload ring.
- **Readability rules:**
  - Carried chips glow on the suit.
  - Loose chips have a single saturated color reserved for them alone.
  - Deployed drones show their owner's color and a module-shaped silhouette (pad, well, mirror, sentry, ball).
  - Pinned pilots flash. A tech gets its own sound and spark.
- **The drone as character:**
  - Idle chirps, recoil wobble and a "pleased" bounce when it docks carrying chips.
  - A sulking flicker while rebooting.
  - Module swaps change its silhouette.
  - This is where the game's charm lives; the art budget should go here first.
- **Audio language:**
  - Distinct cues for steal (cash-register clink), spill (scatter tinkle), pin (thud), tech (spark), parry (bell) and Lift arrival (horn).
  - Players should be able to follow a fight by ear.
- **Respawn screen:** 4 s showing your killer, their stack and the Lift timer. No menus.

---

## 12. Architecture and netcode implications

These follow the rules in `AGENTS.md` and `docs/gameplay-simulation.md`.

- **New components** (typed tokens in the combat registry, installed by factories):
  - `plating`: carried chips and fractional damage accumulator. On pilots, and optionally on the Frame.
  - `drone`: owner, state, module ID, charge, held chips, reboot deadline, and a deployed-form entity reference.
  - `pinned`: an attached effect with a deadline.
  - `lift`, `framePod`, `moduleSite`, `cycle`: match registry entities and resources.
- **Drone entity.** A separate entity (`drone-<pilotId>`) with transform, body, hurtbox, health, sword response and contact sphere.
  - When docked, its transform follows the pilot's drone anchor (`droneMuzzle`). It is skipped by body integration and has no hurtbox.
  - When deployed, it is a free body (or anchored for sentry and mirror) with its deployed form installed as components: field, redirect surface, reflector, proximity trigger, sentry fire control.
  - *Deployed forms are capabilities on the drone entity, not new entity kinds.* Today's ability code paths (`spawnForceField`, `spawnRedirectSurface`, the Mirror reflector, Kickback `spatialImpulse`, Rail pierce, Dodgeball flight) are reused with the drone as source and position.
- **Damage boundary.** Plating splits damage inside `applyDamage` (`packages/shared/combat/damage.ts`) before `damageVitals`. It emits a `chips` event (`strip` | `steal` | `burst`) with source, target, count and direction. Steals and spills are server-authoritative; the client predicts nothing about chips.
- **Projectile bolts.** Drone fire moves from hitscan to swept flights. Server rewind currently covers hitscan only.
  - To keep shots feeling fair at 80–150 ms, apply **spawn-time lag compensation**: the server advances a new bolt against rewound target poses for the shooter's latency, capped at the existing `MAX_REWIND_TICKS`.
  - This is the largest netcode task and needs its own focused tests.
- **Prediction.** The local drone state (dock, deploy, recall) and local lunge/heavy/parry/tech are predicted like dash and grapple today, with input-edge replay and life-revision tagging. Pins and staggers inflicted *on* you come from the server, as launches do now.
- **Snapshots.** Add plating, drone state and charge, module, pinned deadline, and parry stagger to `combat-snapshot.ts`. Add drone entity rows to `entity-snapshot.ts`. Add Lift, Cycle and pod state to the match projection.
- **Determinism.** Chip scatter uses `match.random`. Steal order follows the existing rotating melee initiative. Simultaneous pours are resolved in seat order rotated by tick.
- **Removal hygiene.** Delete store, credits and modification code rather than flagging it. The parity traces will be re-recorded once per milestone, with the comparison written up as the existing sections of `gameplay-simulation.md` do.

---

## 13. Implementation plan

The milestones build the whole game in dependency order. Each one ends in a build you can play end-to-end against bots. **M1–M4 together are the core game.** M5–M8 complete it. Per `AGENTS.md`, each milestone runs `npm test` and `npm run build`, adds interaction tests with unfamiliar entities, and re-records parity hashes only after comparing tick state and event order. Hands-on playtesting is yours; I'll list what to try at the end of each milestone.

### M1 — Clear the ground

- Delete the death store and purchasing:
  - `queuePurchase` in `match/commands.ts`.
  - `ShopItem` and shop messages in `match/protocol.ts`.
  - Shop UI in `apps/client/ui.ts` and `index.html`.
- Delete credits, streaks and bounties (`ffaRules`, `loot.ts:died`, `progress`).
- Delete hardware and firmware: `content/combat/modifications.ts`, `shared/combat/modifications.ts`, and every `hasFirmware` and `hardwareLevel` call site (recovery, reaction, casting, projectiles, landing).
- Delete pursuit and emergency recovery from `recovery.ts` and `content/combat/pilot.ts`, keeping rebound.
- Remove movement spread from `weaponSpread`.
- Remove the 240 s → Titan round structure in `round.ts` and `boss.ts`. Replace it with a single `live` phase driven by new `salvageRules` (duration, score target).
- Move `parryTuning` into `packages/content/combat/pilot.ts`, so all tuning lives in content.
- **Playtest:** the current game, minus the shop, mods and finale. It should feel lighter. Note anything you miss.

### M2 — Chips: plating, strip, steal, bank

*Implemented in December 2026. See "Chips" and "The Lift" in `gameplay-simulation.md`. Deviations: the Lift deck is a sloped 8 × 8 mesa, because the motor has no autostep. Pads are the south lawn and the west and east span decks. Health pickups were removed with the chips-only capsules. Bots got basic carrier hunting and banking ahead of M6.*

- Add the `plating` component and `applyDamage` split. Blade delivery transfers to the source; other deliveries scatter along the hit direction (extend `scatter` with a bias vector). Death bursts.
- Add the pickup lockout for your own burst.
- Raise the carry cap to 30 and add the plating HUD ring.
- Add the Lift entity, schedule, deck geometry and banking.
  - Reuse `delivery`/`dropship-view.ts` and the supply timeline.
  - Add Lift pads to `content/maps/sluice.ts`.
- Retune capsules to chips only. Score and ranking become banked, then carried.
- Add the Last Lift.
- **Tests:**
  - Steal versus spill per delivery.
  - Plating accumulator across partial hits.
  - Simultaneous steals on one target.
  - Bank rate and interruption.
  - Snapshot replay of plating.
- **Playtest:**
  - Does carrying feel tense?
  - Does stealing with the blade feel like the best feeling in the game?
  - Do players converge on the Lift?

### M3 — The blade

*Implemented in December 2026. See "Blade" in `gameplay-simulation.md`. The lunge cone is 14° around the aim, with 7 units of range plus 3 while closing. A shot at that width needs about 1.7 units of lateral error at 7 units, roughly a pilot's capsule. The dive threshold is −50° of pitch.*

- Lunge in `prepareSword`: cone acquisition (reuse the `targetSolution` pattern from casting), locked lunge direction, whiff lock, and dash↔lunge cancels.
- Reach, light and heavy retune in `swordTuning`.
- Aimed heavy launch direction from the aim, clamped to a cone.
- Dive: a heavy aimed down while airborne routes into the existing Meteor plunge plan and shockwave.
- Parry retune: stagger state and guaranteed-punish flag.
- `pinned` effect: detect a tumbling wall contact above threshold in the motor rebound path (`WallReboundPolicy` in `motor.ts`). Tech is the existing rebound input.
- **Tests:**
  - Lunge clipped by cover.
  - Lunge whiff punish.
  - Parry versus lunge on the same tick.
  - Pin versus tech at the buffer boundary.
  - Juggle resistance across a pin.
  - Replay of all of the above.
- **Playtest:**
  - Can you reliably lunge a target at 30 u/s?
  - Do aimed launches into walls feel intentional?
  - Is the tech timing learnable?
  - Does parry feel like a read rather than a panic button?

### M4 — The drone and modules

*Implemented in December 2026. See "Pilot weapons" and "Drone and modules" in `gameplay-simulation.md`. Not yet done: chip toss in FFA (Q2) and lethal off-map launches (Q1). The old rift, knockdown, arc shot and rail-charge shared code is unused and can go in a cleanup pass.*

- `drone` component and entity factory. Docked anchor at `droneMuzzle`. Deploy flight to the aim point (reuse `launchFlight` with a stop-at-point behavior). Recall path. Hurtbox, batting and reboot.
- Grapple onto drone bodies: extend `solveGrapple` with body anchors that follow the anchor entity.
- Drone collects chips and modules on contact and delivers on dock.
- Bolts as projectiles, plus spawn-time lag compensation on the server.
- Module content in a new `packages/content/drone/modules.ts`, replacing `content/combat/equipment.ts`: docked weapon plus deployed form, each referencing existing ability definitions.
- Deployed forms as capabilities on the drone entity: sentry fire control, proximity Kickback, pad, field, reflector, tripwire Rail, Dodgeball conversion.
- Remove cards and inventory from `combat/pilot.ts`, `weapons.ts`, `casting.ts` and `input.ts` (G, X, 1–9, scroll, cast modes). Bind **E** to deploy and recall.
- Client: replace the cosmetic orbit and placed drone in `rendering.ts` with a view of the simulated drone. Render opponents' drones. Add module silhouettes.
- **Tests:**
  - A test-only module built from existing capabilities.
  - A drone batted into a pad.
  - A Skyhook drone pulling chips and another drone.
  - Grapple on a moving drone, then cut by batting.
  - Recall interrupted by destruction (module and chip drop).
  - Bolt lag-compensation fairness at 120 ms.
- **Playtest:**
  - Do you actually deploy, or does the gun feel too valuable to give up? (Tune charge drain and drone HP.)
  - Is the drone readable?
  - Do the deploy uses surprise you?

### M5 — The Salvage Frame

- Pod entity, the pour interaction and shared pooled chips.
- `deployMech` and `installTitanActions` reused, with a content flag trimming the kit to Strike, Charge and Slam.
- Revert to pilot on timer or death. Eject with the hold.
- Double knock-off and the vacuum radius.
- Remove the elimination and reveal logic from `boss.ts`.
- **Playtest:** Is a 35 s Frame a highlight or an annoyance? Is the pour contest fun?

### M6 — Bots for the new game

`match/bot.ts` goals:

- Carry and bank thresholds by personality.
- Hunt carriers.
- Collect spills.
- Deploy heuristics per module.
- Lunge, parry and tech.
- Frame pours.

Bots are your solo playtest partners and the cheapest way to catch degenerate strategies such as Lift camping or turtling at the cap. *Parts of this land alongside M2–M5 so each milestone stays playable solo.*

### M7 — The Sluice Cycle

- Cycle resource with flood and drain states.
- Water volume as drag plus a current field (existing force-field system). Waterline collision for chips.
- Grate pile, and the Lift pad bound to the cycle side.
- Client water and spillway view: `environment/spillway.ts` is the starting point.
- Bots learn flood routing.
- **Playtest:** Does the map's rhythm change how you play? Do you plan around the drain?

### M8 — Crews (4v4)

- Team policy (`allowsDamage` off for allies, `allowsInfluence` on).
- Shared bank, chip toss (Ctrl+E), crew pours for the Frame.
- Crew-side respawns, team HUD, lobby team assignment.
- **Playtest:** Do escorts, interceptions and Lift defense emerge?

### Order and parallelism

```
M1 ─► M2 ─► M3 ─► M4 ─► M5 ─► M7
            └─────── M6 (incrementally with M2–M5) ───────┘
                                     M8 after M4
```

---

## 14. Risks and how we'll know

| Risk | Signal in playtest | Lever |
| --- | --- | --- |
| Gun too valuable to deploy | Drones stay docked | Weaker base bolt; deployed forms stronger; deploy refunds charge on recall |
| Leader becomes an unkillable fountain | Stack holders never die | Lower plating share (50% → 35%); lower the cap; Frame double-strip |
| Steals feel unfair at latency | "I didn't get hit" | Lunge telegraph; parry window; server-side blade rewind like hitscan |
| Chip noise is unreadable | Players stop noticing spills | Higher chip denominations (fewer, bigger chips); spill merge |
| Lift camping | One player holds the deck | Banking requires staying put; Wardens are countered by bats, rockets and pads; more pads |
| Projectile bolts feel mushy | Missed shots that "should" hit | Faster bolts; larger radius; lag-compensation tuning |
| Cycle too complex for the first map | Players ignore water | Ship M7 last; Lift alone is a full game |

---

## 15. Open questions for you

- **Q1. Ring-outs.** Should a launch into flood water or off the map be lethal, Smash-style? I excluded it to keep deaths intentional. Pins are the softer version - off map should prob be lethal smash style but flood on map prob shouldnt be 
- **Q2. Chip toss in FFA.** Should dropping chips on purpose exist outside Crews (bribery and bait)? YES IT SHOULD 
- **Q3. Lunge assist strength.** How generous should the lunge cone be? It is the main lever between "approachable" and "honest. - idk this is a playtest tuning thing - what makes most math sense and i will play and tune from there 
- **Q4. Names.** "Lift", "Frame", "Cycle" and the module names are placeholders. Naming is part of identity, so pick freely.
