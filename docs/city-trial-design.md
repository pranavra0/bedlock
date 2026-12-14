# Bedlock • Five minutes to become a local legend

Design proposal for Paradiso, based on build 9967f0d. The rules below are experiments. The observations are from the current game. [Round data](balance/paradiso-experience.csv) covers 32 bot runs.

## The promise

**By the end of a round you should be able to point at a place you couldn't reach, a player you recognize and a ridiculous thing you did to get past them. Then the final should let you show off one of those things.**

On the first lap I run up the bank under the Exchange. I see someone sail through a broken window three floors above me and empty a string of gold patches. I want to do that. On my next pass I have a Keel. I still can't fly up there. But I can turn the spillway into a runway, shoot the hanging cache through the window and surf the falling loot. I hear that pilot's jets again. This time I know where they'll land.

That is a successful match even if I finish fifth. The design problem is how often the game produces that sequence, how clearly it communicates cause and effect and how often a different answer works next time.

## What transfers from City Trial

| Observed design | Bedlock translation |
| --- | --- |
| [Sakurai describes designing Skyah](https://www.nintendo.com/au/news-and-articles/kirby-air-riders-development-insights-with-masahiro-sakurai-part-2/) around acquisition rate, contact frequency, jumps and the balance of exposed and protected routes. | Measure the island in seconds between decisions. A tunnel buys privacy. A roof buys information. A plaza buys a choice of prizes at the price of being seen. |
| [Skyah's rails, rings and landmarks](https://wikirby.com/wiki/Skyah) tie traversal to resources. [Patch mechanics](https://wikirby.com/wiki/Patch) include partial automatic awards, rewards for interactions with scenery and retained progress when changing machines. | Reward the successful move at speed. A spill remains a contested opportunity. Let the player try a new rig without destroying the reason to try it. |
| [Copy abilities](https://kirby.mtwildwood.net/copy-abilities/) range from proximity reactions to charge attacks to full movement transformations. [Rider specials](https://wikirby.com/wiki/Special) have a separate meter that builds over time and in fights. | Give everyone a dependable signature play and frequent disposable surprises. A temporary power should often change the move the player was already about to make. |
| [City Trial](https://www.nintendo.com/us/gaming-systems/switch-2/featured-games/kirby-air-riders/city-trial/) couples exploration, theft, swaps and events. [Stadium selection](https://wikirby.com/wiki/City_Trial) often offers four choices. | Let players express what they think their build is good at. Eight people need enough opposition, so keep one shared final and give the room a choice. |

A crucial translation problem is attention. An auto-propelled rider can steer toward a prize while attacks happen nearby. A Bedlock pilot is already spending two hands on movement, altitude, camera and aim. If obtaining a reward requires turning around, reading text and walking back, the exhilarating part ends right when the game should be celebrating it. **Design for passing through.** Keep precision aim for decisions with real stakes. Make the payoff from moving well hard to miss.

## A round you can read

| Time | What the pilot should be thinking | What the world does |
| --- | --- | --- |
| 0–15 s | Which way looks good? | See two exits from the spawn. A low line has a gun and a breakable. The high line has a conspicuous rig and a stat trail. Both reveal a rival's path without giving a clean spawn shot. Mirror opportunity, vary the contents. |
| 15–45 s | What can I do with this? | A trail can earn a first three-stack trick. The next bend gives a safe opportunity to use it. A temporary power sits before its ideal terrain. See a rival cross the same space on another line. |
| 45–120 s | Do I cut them off or keep growing? | Several routes intersect at a moving public prize. Its wake leaves useful scraps. A player avoiding the crowd can raid an abandoned district. The first rig swap should feel affordable. |
| 120–210 s | I can break this route now. | New lines become reachable with speed, height or a useful power. Players hauling rare parts or making loud moves are identifiable. An event briefly reverses which routes are valuable. |
| 210–270 s | What would my build win? | Reveal two contrasting final candidates in the world and HUD. Show one relevant physical feat for each. Players can still pivot, chase a missing trick or deny a rival an upgrade. |
| 270–300 s | Can I get away with one more thing? | Resolve the choice, point to two plausible last upgrades, keep all ordinary loot alive. Leave time to try the prize before the transition. |
| Final | Watch what I built. | A short showcase highlights a feat each pilot actually performed. The first obstacle or confrontation offers a recognizable version of something practiced on the island. |

These times are pacing hypotheses. Players can skip every prompt. No scripted winner, compulsory tutorial, unearned stat grants or predetermined build.

## Make the island feel inhabited

**First establish whether players can see one another, then decide how much help they need to aim.** The current [opponent marker](../apps/client/opponent-view.ts) is a world-space diamond 0.21 units across with a 0.48-unit health rail. At 720p, 70° vertical FOV and 50 units straight ahead that's about 2.2 pixels and 4.9 pixels respectively, before occlusion or speed FOV. The [island map](../apps/client/island-map.ts) tracks prizes and carriers but doesn't plot ordinary movement as a field of rivals. Bots check clear sight in every direction out to 65 units and can fight inside 49. A mouse player gets one view.

| Situation | What to communicate | What to withhold |
| --- | --- | --- |
| Across a ravine | A visible moving pilot gets a stable 10–14 CSS pixel seat glyph with dark backing, shape plus color, and a short rig-specific wake. Keep an unbroken outline against foggy backgrounds within legal visibility. | Health text, a name wall, and anything behind solid cover. Fog events must shorten these cues too. |
| On an intercept | For the nearest two visible threats, show up/down and closing motion. In the near field move the marker above the head, reveal health on focus or damage, preserve the body and wind-up. | Stacking markers on the crosshair. Avoid easy tracking through walls. |
| Outside the view | A loud dash, traversal launch or incoming power produces directional audio and a brief broad edge cue. A map ripple marks the last public action by district, then fades. | Silent movement, a continuous precise bearing or a target lock. |
| Somebody worth chasing | Repeat their glyph on the rig wake, kill feed, recent exchange, bounty and final card. Public objectives can mark carriers under explicit rules. | A permanent locator on the strongest player. |
| Scoped or overwhelmed | Keep the reticle, imminent danger and the focused rival. Fade ambient loot labels. Provide shape and non-audio equivalents, reduced motion and a clutter toggle. | A scope that hides the incoming attack or a hit flash that obscures the next move. |

Use one batched overlay with a fixed cue budget, screen separation, occlusion checks and hysteresis. Measure at 720p and wide aspect ratios, stationary and at full speed. A previous browser profile exceeded its draw budget. Avoid adding a handful of meshes per player. Test first with no extra map information. If the body was never visible, a larger glyph cannot solve that.

### The first district to rebuild

Start with **Exchange, Plaza and the ravine approaches**. This is a proposed greybox, not a claim about existing sight lines. Walk the actual paths both ways before moving geometry.

- **High line** • An exposed launch lip shows the next rooftop cache through a wide opening. One ordinary jump falls short but lands in a useful middle lane. A Sky Step or well-timed swing clears it. Reaching the top reveals a second route immediately.
- **Middle line** • Two opposing balcony exits look across the plaza for about two seconds at ordinary speed before their paths cross. A suspended crate can be shot down from either side. Its landing spot is accessible from below. No long sight line into a spawn.
- **Low line** • A sheltered bank feeds a slide ramp. Its exit faces the cache landing. A ground build can reach it first, a pursuer can predict the exit, and a losing pilot can duck into a side tunnel.
- **Return** • All three lines reconnect to another district without a U-turn. From every reward, frame another opportunity. Keep one genuinely quiet route. If a lap is always optimal, change the restock rhythm and the prize's destination before adding more loot.

With eight pilots, concentrate *attention* through shared views and timed crossings before shrinking the island or adding a dozen bots. Seeing somebody choose a different route counts even when nobody fires.

## Scaling • let the player change the map with their build

The [current stats](../packages/content/patches/pilot.ts) are already large. One Stride takes the run multiplier from 0.80 to 1.02, a 27.5% relative gain. Three Thrust take the speed headline from 0.72 to 1.35, but acceleration only gains 0.30 of base and fast steering pays a cost. Short broken paths can hide that speed. A player can gain seven separate stats and still have zero three-stack tricks. A random lost patch can switch off the one they discovered. Swapping a rig can shed overflow, and Comet's four-Drone cap prevents ordinary progression to the six-Drone gun form.

**Separate the things a pilot learns from the power a rival can steal.** Test the following changes one by one.

1. **Make the third pickup intentional.** Replace a few mixed pairs with visible three-pickup lines ending in a demonstration. A Sprint line ends before a long bank, Lift before a split-level shortcut, Edge before hanging targets. Two mutually exclusive lines share an entrance. Keep mixed clusters elsewhere. Once a player has two, give matching nearby pickups a distinct outline and two-note anticipation cue. The third resolves the phrase, names the action and shows its input once.
2. **Make the move survive the next hit.** Prototype learning the first three-stack move for the round. Live counts still govern strength, cost, duration and higher forms. Let a lost third Drone reduce rate and magazine while retaining the learned second form. If collecting every trick becomes optimal, keep only the first earned specialty protected. Test both loss and theft incentives. Never display a locked move as available.
3. **Make rigs an experiment.** Store earned stacks separately from the active rig's effective cap. Show a preview at a stand, with the biggest gain and loss expressed in moves. Swap deliberately when already equipped. Restore dormant counts on switching back, never duplicate them as physical loot. Clear the preview quickly at speed. Rigs should be common enough to decline one. Keep Seraph rare.
4. **Pay immediately for good movement.** Smashing a small crate at speed should secure its first positive patch and send the rest ahead. A successful plunge through a cache or a difficult aerial ring can do likewise. Route existing rewards to the pilot, don't also spawn them. Reserve negative loot for situations with visible warning and room to dodge. No blind penalty inside a successful speed line.
5. **Test loss at the moment it hurts.** Compare today's damage leakage against a capped leakage rate in a separate branch. A pilot carrying 20 patches currently pays one per 22 eligible damage, versus 55 at eight. Separately compare keeping the rig on ordinary death against the existing reset. Keep a visible prize for a challenger. Prevent repeated long-range chip from farming free progression. A decisive launch or parry can secure one stolen patch immediately, with the rest available to whoever follows the arc.

### What power should feel like

Measure on the same course with a fresh pilot, three chosen stacks and a late build. Record what route becomes possible, wall contacts and time to regain control. Compare a skilled pilot taking the ordinary route with a novice taking the unlocked shortcut. Both should have a race.

| Stat | What I can do at three | What grows after that | What a rival sees |
| --- | --- | --- | --- |
| Lift | Sky Step onto the second roof | Chain height into a long glide | A second takeoff ring |
| Thrust | Sonic Boom through a crowded opening | Cross a gap without landing | A wake before the pressure wave |
| Turn | Reverse a chase around a pillar | Change lines later at higher speed | A hook-shaped trail |
| Stride | Sprint from the spillway onto a bank | Carry speed across a second slide | Skates scoring the ground |
| Weight | Crater onto a cache from above | Scatter a wider crowd and resist a shove | A marked landing point with room to escape |
| Edge | Moon Cutter across a gap | Threaten several targets on one line | A readable arc with a parry window |
| Drone | Transform the weapon in hand | A second change in firing behavior | A different gunbot silhouette and report |

These are acceptance scenes for existing mechanics and proposed refinements. A higher HUD number alone doesn't pass. At high speed keep the camera horizon stable, preserve steering authority and use near-ground texture, passing posts, pitch and wake length for speed. Avoid stacking more FOV, recoil and hitstop on a player trying to track a moving target.

## Powers • a reason to improvise every few seconds

Give the pilot three things to remember. **My rig changes how I move. My gun changes how I fight. My temporary power changes what I want to do right here.** Keep the current movement, fire, melee and deploy controls. A rare global event can interrupt that rhythm. Don't add a second hotbar.

**Frequent layer.** Place powers *before* opportunities. Empty slots scoop a power automatically. Crossing a different power while loaded shows a quick swap prompt, so a valuable charge isn't lost accidentally. Tapping deploy should give a useful result in the direction of travel. Aiming enables a more ambitious play. The best casts effectively pay for the next cast by moving you into another opportunity.

**Dependable layer.** Prototype a rig signature on the existing movement action. Charge by traversing a difficult line, breaking a cache or surviving a contest, with a small passive floor. A clearly indicated next qualifying dash can spend it on deliberate input. Kite converts a dive into a climbing escape, Keel rides up a bank, Anchor releases stored motion, Tether swings past a second corner, Comet leaves a slipstream anyone can ride. Start with **one** rig and test whether its existing milestone already supplies enough excitement. Avoid meter bookkeeping if it does. Keep the Prism as the rare shared spectacle.

**Price the cast honestly.** The [gunbot](../packages/shared/combat/drone.ts) usually leaves the shoulder to cast, and [shooting requires it docked](../packages/shared/combat/weapons.ts). A player who finally got a good gun has a reason to avoid the toy. Try instant return after releasing a short independent effect. Keep the gun committed when the player has genuinely become the effect, such as Wheel or a guided Goose. Let a player exit a transformation early, carry legal momentum and clearly hear their gun come back. Compare cast frequency and successful follow-up actions against the present rule. Preserve readable vulnerability on powerful casts.

| Power | Place it before | The play to encourage | A rival's answer |
| --- | --- | --- | --- |
| Twister | A junction with two altitudes | Sweep a loot trail back through a pursuer | Cut across its return |
| Big Wheel | A banked road | Ride a wall, break a crate, bail onto a roof | Take the high cut or bait an overshoot |
| Frostbite | A downhill hairpin | Lay a slide lane through a fight | Use the same ice or jump the front |
| Magnet | A field of scattered prizes | Pull a fan of loot into a moving line | Arrive first or knock the collector sideways |
| Meteor | A high overlook | Turn altitude into an opening at the landing | Dash out, then contest the scattered loot |
| Dodgeball | A tunnel mouth | Bank a giant ball around a corner and chase it | Bat it back |
| Boombox | A crowded bridge | Time the last blast to clear a crossing | Leave the cone between beats |
| Firebird | A long visible gap | Trade steering room for a spectacular crossing | Dodge perpendicular to its trail |
| Spike Ball | A split route | Close a shortcut temporarily or use the bounce | Take the other line or exploit the bounce |
| Wild Goose | A safe overlook | Scout a moving prize and scatter its escorts | Pressure the exposed pilot |
| Railgun | A long lane with lateral cover | Read an exit and time the charged shot | Recognize the wind-up and change lines |

### Shooter feel

Let the pistol stay dependable at all speeds. Give every found gun a traversal story even without a victim. Shotgun kick buys a second jump. A launcher scatters a cache across a courtyard. The SMG sustains a slide through a row of breakables. A sniper can pluck a suspended prize from another route. Build on [existing forms](../packages/content/weapons/pilot.ts) before adding weapons. Keep the strongest effects conditional on timing or geometry. Verify ordinary gun duels still reward tracking.

At full speed test a small forgiveness radius on **breakables** first. Make a miss understandable with a muzzle obstruction cue and a clear impact. Preserve hip-fire peripheral vision. Reserve high magnification for deliberate long shots. Compare time to reacquire a crossing pilot after zoom, after a heavy hit and after firing from cover. Give hard impacts a short, directional response. Avoid freezing the camera on every automatic hit.

## Give a chase a beginning and an end

**A rival should be someone whose plan you can interrupt.** A pilot takes a relic, a nearby player sees the departure line, a third hears the landing. The carrier can duck into cover and choose an exit. The pursuer can race to the exit instead of chasing a dot. A bystander collects the spill. After separation the game stops signaling unless another public action occurs. Credit a clean getaway, a steal and a return encounter in the feed. Keep the same glyph when the rival comes back.

**Bots should visibly want things.** The [planner](../packages/shared/match/bot.ts) currently passes up other rigs once equipped. Most casts depend on having a combat target. Magnet, Firebird and Railgun lack matching deployment decisions. A bot can spend a long time carrying a power it will never use.

- First replay seeds 5 and 6, seat 4, starting near x −104 and z −86. Trace positions, elevation, edge choice, blocked goals and distance to the next useful destination. Check moving loops as well as stationary stalls. Replay seed 4 seat 1 for comparison. A slow pilot can be waiting intentionally. A fast pilot can be trapped.
- Teach opportunity recognition before improving aim. Use Magnet for scattered prizes, Firebird for a crossing with a safe exit and Railgun on a predictable visible line. Respect the same fog, warning and public information as people. Track wasted charges and completed follow-ups.
- Give each bot a short-lived plan recognizable in movement. A collector wants a third stack, a daredevil wants a launch route, a hunter wants to intercept a public carrier and a scavenger follows a fight to its debris. Let opportunity override personality. Commit across a turn, abandon on failed progress, change plan after a big find. No privileged target tracking.
- After an exchange, sometimes take the loot and leave. Preserve an escape route and a reason to meet again. Evaluate opponents by asking a spectator what one was trying to do.

### Events as invitations

Use the [existing event catalogue](../packages/content/match/events.ts). For each event specify the early tell, the tempting move, the counter-route and the aftereffect. A convoy shows its destination before it arrives, exposes a moving target and leaves a line of salvage. A meteor shower shows a safe side and a dangerous rich side, then leaves a traversal opening. A Bell calls nearby pilots to a crossing and makes a quieter district worth raiding. Keep one headline invitation at a time. Regular supplies can be local background rewards. A spectacular event is successful when someone changes plans because of it.

### Finish the story

Keep the five [current finals](../packages/content/match/finals.ts). At 90 seconds left, pair a movement test with a contact or collection test. Give everyone one optional preference while moving. Prototype a seeded draw weighted by preferences with a guaranteed chance for either option. Explain the odds visually. Resolve at 30 seconds left. Compare against the existing single reveal with a minute left. Avoid splitting an eight-person room or awarding victory by patch total.

- Gate Run echoes the launch and banking lines. Long Drop echoes controlled descents. Salvage Rush echoes choosing a safe stack or a high prize. Sumo echoes the bridge shove. Last Stand echoes a crowded cache fight with collapsing cover.
- Show what carries over before the choice. Today [final setup](../packages/shared/match/final.ts) clears equipped abilities outside Last Stand. Make temporary powers clearly expendable, and signal a last chance to spend them. Preserve the movement identity pilots have learned. Check each final for at least two plausible ways to succeed.
- End with a short recap using observed events, such as the biggest gap crossed, a three-way steal or the rival who interrupted a streak. One action to requeue. The useful question is whether the player already has an idea for the next run.

## Evidence and how to challenge it

[Raw observations](balance/paradiso-experience.csv) from four full Paradiso matches, eight Normal bots, 300-second scrambles, Sumo forced, no dealt rigs. Each row is a player-round. Regenerate with [the observer](../scripts/balance/experience.ts) from the repository root.

```sh
node --import tsx scripts/balance/experience.ts 4 5 6 7 > /tmp/paradiso-experience.csv
```

| Observation | Result | Implication to test |
| --- | ---: | --- |
| Live half-second samples | 18,525 | Samples within one round are correlated. Compare games and individual trajectories. |
| Any living rival within 50 units | 42.8% | More than half of samples have no nearby encounter available within this radius. |
| Also a clear torso line | 12.4% | Roughly 71% of nearby opportunities have terrain between the pilot and every nearby rival. Try crossings and windows. |
| Also within a 45° half-angle aim cone | 10.6% | This is an opportunity proxy. It excludes distant silhouettes and doesn't represent rendered visibility or awareness. |
| Median longest gap in that cone | 107 s | Two player-rounds have no nearby sample at all, both seat 4. Don't extrapolate that gap to humans. |
| Ability equipped / field gun held / rig equipped | 51.0% / 33.4% / 15.3% | Access, ownership and use are different questions. A held gun can be empty. |
| No observed rig / no cast cue | 17 of 32 / 12 of 32 | Too many bot rounds miss core toys. Investigate routes and behavior before inferring human scarcity. |
| Median cast cues per pilot | 2 | Across all four rounds, 62 cues. Wheel 17, Twister 12, Frostbite 10, Boombox 10, Dodgeball 7, Meteor 3, Spike Ball 2 and Goose 1. |
| Average positive stacks at 60 / 120 / 180 / 240 / 300 s | 6.6 / 9.2 / 11.2 / 12.5 / 13.8 | The last minute added about one stack on average. Track time with an interesting move and its use, too. |
| Time at 20+ positive stacks | 10.9% of live samples | Half of pilots never reached 20 in a sample. Twenty is a diagnostic threshold, not a definition of fun. |
| Speed under one unit/s | 27.2% of live samples | Audit movement before drawing conclusions about island density. |

CSV counts use live half-second samples for alive, near, clear, view, has (ability), gun, rig, stuck (low speed only) and hi (20+). Peak is the highest sampled positive stack count. First is elapsed seconds to a qualifying view or zero if absent. Longest counts live seconds without one and pauses across deaths. Casts count ability cast cues from the event stream every tick. Columns t30 through t300 are balance harness roster snapshots, including dead pilots. The probe uses terrain rays at 70% of body height, no camera offset, fog, screen clipping or attention model. Bots can acquire targets behind them. The probe cannot establish human behavior, causality, or equivalence to another game's telemetry.

## Build order and decision rules

**First playable slice** • Take one district, two rigs (Keel and Kite), two powers (Twister and Frostbite), a visible cache and the existing roster. Keep the rest of the island open. Give the player a reason to watch someone cross overhead, a way to follow, a way to steal the payoff instead, and a reason to come back stronger. Author a two-minute practice route through the same space. Do not start by adding a new map, stat tree or more effects.

| Order | Isolated comparison | Provisional success signal | Stop or revise when |
| --- | --- | --- | --- |
| 1 | Repair bot stalls and missing deployment policies, then freeze that baseline | Repeated isolated seats get useful routes. Each power can be spent in a constructed opportunity. | Better numbers depend on privileged information or higher aim accuracy. |
| 2 | Current marker vs screen-size floor on identical recorded crossings | People can identify direction, height and imminent attack in four of five short clips. | Cover leaks, clutter or lost frame budget. |
| 3 | Current layout vs the three-line crossing with equal loot | Median longest dry gap falls below 45 live seconds. Human players can still evade a chase. | Every route funnels into one continuous fight. |
| 4 | Random pairs vs deliberate three-stack trails, then separately test learned moves | Most testers use a new move within a minute and repeat it intentionally. | Everyone uses the same opener, or the leader becomes uncatchable. |
| 5 | Current commitment vs early gunbot return for one short cast | More intentional casts and follow-ups. Aim for one interesting power play every 30–45 seconds. | Powers become automatic spam or erase counterplay. |
| 6 | Single final reveal vs two candidates | Players can explain why they picked a contest and how they adapted. | The menu interrupts play or one event always wins. |

Run each candidate on the same seeds and then fresh seeds. Record losses as well as wins. RNG consumption changes when loot changes, so a shared seed doesn't guarantee identical events. Keep a separate combat final and movement final in the confirmation set. Do not tune toward a single combined score.

**Human test** • Start with four pairs of players, fill the room with bots, and alternate A/B order by pair. Use unfamiliar and experienced players. Keep sensitivity and loadouts fixed for the short comparison. For the full-round comparison allow free choice. Capture what they actually do before asking what they think. Mark the first sighting, first voluntary detour, first successful new move, first meaningful loss and first time the same rival returns. Count voluntary immediate rematches after the scheduled games. Ask “What did you see that changed your plan?”, “What could you do at the end that you couldn't do at the start?” and “What would you try next?” An unprompted, specific answer is stronger evidence than another five patches.

For a direct reference comparison, have players familiar with City Trial play one ordinary round of each in alternating order. Use the same questions and mark events per minute of active play. Compare surprise, readable opportunities, memorable rival encounters, ability use and desire to replay. Separate controller familiarity from the experience of growth. Only call it parity when players repeatedly describe equally compelling reasons for another run.
