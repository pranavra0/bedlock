# Bedlock — Game Design & Technical Specification

*Version 0.2 · SideArms-inspired pivot · 30 November 2026*

Status: proposed replacement for v0.1. Repository baseline: [`51cc47d`](https://github.com/pranavra0/bedlock/commit/51cc47d1c257681ebacba86243603ec72948d6bd). Keep the current Patron mode in an archived branch/tag or isolated legacy mode; this document governs the new main game. All numeric tuning below is proposed for Bedlock, not recovered SideArms data.

## 1. Game overview

| Property | Specification |
|---|---|
| Genre | Third-person movement arena shooter / asymmetric boss battle |
| Platform | Desktop web browser |
| Engine | Three.js, TypeScript, Rapier, Colyseus |
| Players | 8 initially; one human and seven bots by default |
| Match duration | Target 5–8 minutes including the boss phase |
| Perspective | Over-the-shoulder third person |
| Progression | Collect upgrade chips, earn credits, equip secondary weapons |
| Objective | Earn the mech, survive its assault or defeat it with the other pilots |
| Art direction | Minimal stylized anime-industrial science fiction, cel shading and atmospheric scale |
| Distribution | Free browser game; no persistent power progression |

Each player controls a small, agile android accompanied by a floating weapon drone. Rocket propulsion, shooting, sword attacks and terrain interaction are the core verbs. During the first phase, players compete for upgrades and weapons in a shared arena. The most upgraded player becomes a giant piloted mech for a timed finale; everyone else becomes a team trying to destroy it.

This is an independently implemented spiritual successor to SideArms, not an official revival. Do not copy proprietary code, meshes, textures, sounds, names, maps or UI artwork. Retain Bedlock as the working name until a separate naming decision is made.

## 2. Design pillars

1. **Movement is the game.** Propulsion and collision should create interesting routes, surprising launches and midair changes of direction. Even an empty arena should be fun.
2. **Three readable combat verbs.** Shoot with the drone, strike with the sword, reposition with rocket boots. Mastery arises from interactions, not many hotkeys.
3. **Immediate action.** One click from the menu to an offline match. No economy management while moving, lengthy pregame or long respawn waits.
4. **Visible progression.** Upgrades make a pilot harder to kill; weapons change encounters; earning the mech is a tangible reward. No permanent gameplay power.
5. **A changing social objective.** Rivals become allies in the finale, creating a clear climax and different tactical problems for the mech and the pilots.
6. **Simple art, immense world.** Small, expressive characters in a spacious world of large industrial forms and distant landmarks. Readability first.

## 3. Historical reference and uncertainty

SideArms was a 2019 browser shooter by Blue Wizard Digital. The studio's [December 2019 announcement](https://bluewizard.com/introducing-sidearms/) confirms the solo-to-mech mode and team battles; its [IndieDB entry](https://www.indiedb.com/games/sidearms) identifies the anime-inspired pilots and companion drones. A surviving [game guide](https://iogames.space/SideArms) documents the controls, aerial movement, sword, upgrades, loot, purchasing, bounties and mode rules. Game portals [report it unavailable](https://www.gameflare.com/embed/sidearms-io/); the precise shutdown date and cause are not established here.

The original's exact physics, fuel model, weapon list and statistics, round timers, mech controls, damage values, spawn logic, credit retention and tiebreakers are not established by these sources. Do not invent claims about them. The requirements below are independent design choices that capture the documented experience; tune them against surviving footage and actual playtests.

Visual references: [2019 screenshot gallery](https://www.indiedb.com/games/sidearms/images), [2019 short clip](https://www.indiedb.com/games/sidearms/videos), [2019 player footage](https://www.youtube.com/watch?v=_uZuPMF5a6U), [2021 gameplay](https://www.youtube.com/watch?v=dLCjuPub8IA). These links are reference material, not assets to extract. Footage was located, not frame-by-frame measured in this research. The supplied Boltfront images supplement the atmosphere target; ignore their trooper design and UI.

## 4. Match flow

### 4.1 Main mode: Mech Battle

- Start with eight pilots, equally equipped and scattered across an open arena. In solo, bots occupy the remaining configured seats. No bases or factions with permanent territory.
- **Free-for-all (240 s):** kill, gather chips, take supply drops, buy weapons when dead and respawn. A public ranking tracks currently held chips; tie-break information is visible. Every pilot can contest the lead until the transition.
- **Transition (5 s):** choose the connected eligible pilot with the most held chips. Ties: kills, then least deaths, then a seeded stable order. Announce the selected pilot, cease friendly damage, clear projectiles, and respawn the other pilots with full health at distributed assault positions. Preserve held chips and purchased weapons. Give everyone a short spawn shield. Award the mech even if its pilot was waiting to respawn.
- **Mech battle (120 s):** the selected player controls the mech; everyone else cooperates against it. The mech wins by surviving until the timer expires; pilots win by destroying it. Pilots respawn after 3 s during the finale, rather than spectating. End the round immediately if the mech is destroyed. Track pilot damage to the boss and mech kills for the result screen.
- **Results (8 s or skip):** show winner side, pilot selection, kills/deaths, chips and boss damage. Restart immediately in solo. In multiplayer, reuse room membership and offer rematch. Reset all match power.

Rules must be configurable. No last-survivor requirement, sudden-death circle, base protection period or mandatory idle farming. If the human fails to qualify for the mech, the boss fight must still be enjoyable. The mech player gets a different challenge, not a guaranteed victory.

For fewer players, scale boss health using the number of opposing pilots at phase start, with a minimum health floor. Resolve pilot disconnects by bot takeover where practical; if a human mech disconnects, AI takes control or the match terminates with an explicit result if takeover fails. A zero-opponent solo practice session is not a scored match.

### 4.2 Secondary modes

- **Practice:** shooting targets, traversal obstacles, freely select weapons, toggle bot opponents, spawn/control the mech, reset position. Keep the existing sandbox available through this mode.
- **Deathmatch:** optional short FFA using the same pilot rules, no boss phase.
- **Team Battle (later):** two teams, timed score race. Base kill points plus a bounded bonus for high-upgrade or high-bounty opponents. Friendly damage off. Defer MVP voting and social features until the main mode is fun.

## 5. Arena design

The initial arena is a single, open industrial site: concrete platforms, steep banks, angular supports, large cylindrical machinery, overhead bridges, scattered cover and surrounding terrain. The geometry is designed around propulsion, not a city block layout. The intended experience is freedom and rapid changes in altitude.

Initial playable footprint: approximately 180 × 180 m; vertical span 35–50 m. Start with a compact combat core and longer outer flanks; tune to encounter frequency. Respawn points must avoid immediate enemy sightlines and active explosion hazards. No required long walk to action. A player should typically encounter an opponent or useful loot within 10–20 seconds of spawning.

Provide three types of route: ground-level fast circulation, slopes/angled structures that convert boost into lift, and elevated platforms reachable with fuel management. At least two approaches to any important perch or loot location. Cover should interrupt long sightlines without reducing the map to corridors. Use broad ramps and sloped terrain as launch surfaces, not decorative dead ends. Clearly show out-of-bounds edges; falling is a normal death and cannot strand a player.

The mech must fit on connected ground-level routes, have space to turn, and be visible from several attack elevations. The arena includes high ground advantageous to pilots but no permanent invulnerable sniper position. No destructible architecture in the MVP.

The visible world extends far beyond the arena: a quarry or industrial valley, enormous retaining structures, distant gantries, hills, cooling towers or large machinery. These are inexpensive visual-only scenery with no collision or simulation. Use distance haze and parallax rather than enormous playable distances.

## 6. Movement

Replace the main mode's stamina-charge dash with rocket propulsion. Preserve fixed ticks, capsule sweeps, ground normals, coyote time, buffering, collision robustness and snapshot/replay support from the current controller. The goal is a loose, responsive low-gravity controller, not a conventional sprint or jetpack that only goes up.

| Parameter | Initial Bedlock tuning |
|---|---:|
| Ground run speed | 8 m/s |
| Gravity | 12 m/s² |
| Jump launch vertical speed | 7 m/s (approximately 2 m jump) |
| Rocket fuel capacity | 100 |
| Fuel consumption while boosting | 40/s |
| Refuel delay after boost | 0.5 s |
| Ground refuel | 35/s |
| Air refuel | 8/s |
| Boost acceleration | 34 m/s² |
| Horizontal speed soft cap | 24 m/s |
| Absolute safety speed cap | 42 m/s |
| Jump buffer / coyote time | 100 ms each |

These are starting values, not original game constants. Store in a mode-specific tuning module.

**Rocket boots:** holding Shift applies thrust in the requested movement direction with controlled lift. When no direction is pressed, use facing with upward bias; use a defined pitch/lift mapping that permits rising up a wall and lateral dodging without requiring precise camera angles. Release ends thrust immediately; velocity persists. Fuel drains only on accepted boost. Allow quick redirects by thrusting against velocity, with finite acceleration. Refuel after a short delay. Expose a readable fuel meter and low-fuel cue.

**Slope launches and surface interaction:** use collision normals to project ground-directed motion tangentially along ramps; allow release from convex edges to carry vertical momentum. Rocket-assisted surface contacts may redirect velocity and gain elevation. Do not multiply speed on every collision or create uncontrolled repeated bounce loops. Tune with recorded input traces and labeled test ramps.

**Sword movement:** an aerial slash briefly brakes momentum and grants the player an opportunity to change direction. A charged aerial attack instead commits to a downward plunge; on impact, resolve bounded area or direct damage and a recovery window. Do not let repeated attacks create infinite flight. Use collision sweeps for the plunge.

**Existing mechanics:** retain slide, mantle and wall jump as configurable experiments, not required inputs in the first SideArms-style mode. Disable separate air-dash charges, double jump and item grappling by default; evaluate whether any improve rocket movement without diluting it. Keep legacy tests and tuning for the archived ruleset.

**Feel gates:** standing jump, uphill boost, wall climb, ramp launch, aerial reversal, sword brake and plunge are all independently reproducible. No movement animation drives physics. No clipping, wall sticking, infinite speed or invalid state on death, teleport, boost depletion or phase transition.

## 7. Controls and camera

| Input | Action |
|---|---|
| WASD | Move / steer |
| Mouse | Look and aim |
| Space | Jump |
| Shift | Rocket boots (hold) |
| Left mouse | Fire current drone weapon |
| Right mouse | Aim / tighter camera |
| F (tap) | Sword slash |
| F (hold airborne) | Plunge attack |
| R | Reload |
| E | Switch primary / secondary weapon |
| G or backtick | Drop secondary weapon |
| Tab | Scoreboard |
| Esc | Pause solo / menu online |
| F2 / F3 / F4 | Bot debug / restart solo / inspect bot (development) |

Keep shoulder swap and FOV/sensitivity controls. Add remapping later. Eliminate active item hotkeys and shop interaction while alive in the main mode. Pickup behavior is automatic when appropriate; a filled secondary slot requires a swap confirmation or deliberate drop, never silently destroys a weapon.

Camera is stable, collision-aware, a little farther from the pilot than a tactical shooter, and shows the whole readable silhouette and drone when not aiming. Smooth camera movement without delaying aim. Optional modest speed FOV and recoil, no aggressive camera roll or shake. Preserve crosshair-to-world target then weapon-origin obstruction validation. Drone presentation and camera must agree on the shot origin; the camera cannot grant shots through cover.

## 8. Combat, weapons and the gunbot

All pilots start with a standard automatic gun, a sword and an empty secondary slot. The gun is carried by a hovering companion beside or behind the pilot. The drone is a visual and aiming attachment, not an autonomous turret or a separately damageable entity in the MVP. It follows the pilot at a stable offset, turns toward aim and animates recoil/reload. Use an authoritative deterministic anchor for weapon origin, independent of the cosmetic follow spring. Do not create a second damage source from the drone.

### 8.1 Pilot health and damage

Base health 100; no default shield or armor layers. Hitscan weapons support headshot multiplier (initially 1.35×), range falloff, spread, recoil, ammo and reload. Projectile weapons have swept collision, splash falloff, knockback and bounded self-damage. Explosions can disrupt a pilot's trajectory; displacement should be recoverable through skill. Target actual combat TTK of roughly 2–5 s against an unupgraded opponent, including missed shots and movement. Tune rather than assuming ideal stationary DPS represents a real fight.

### 8.2 Starting weapon catalogue

All values are prototype values. Do not overproduce guns before their handling differs meaningfully.

| Weapon | Role | Damage | Rate | Magazine | Reload | Shop price |
|---|---|---:|---:|---:|---:|---:|
| Rifle | Reliable automatic primary | 9 | 8/s | 24 | 1.6 s | Default |
| SMG | Mobile close-range | 6 | 12/s | 32 | 1.5 s | 120 |
| Shotgun | Close burst | 7 × 8 pellets | 1.2/s | 6 | 2.0 s | 150 |
| Precision rifle | Ranged burst | 42 | 1.1/s | 5 | 2.1 s | 200 |
| Rocket launcher | Splash / displacement | 55 direct maximum* | 0.9/s | 3 | 2.2 s | 200 |

*Rocket damage is capped at 55 for a direct hit including splash; indirect damage falls with radius. Initial radius 3 m. Rockets are finite-speed projectiles with clear silhouettes and warning sounds. No stacking direct and splash accidentally.

Each weapon defines delivery mode, damage, range, fire interval, spread, recoil, magazine, reload, projectile properties, model, animation and audio IDs. Keep balancing data separate from implementation. Reloads and weapon switches have explicit authoritative transitions. Ammunition state belongs to each slot. Infinite reserve ammo for early tests; magazine and reload still matter. Add reserve pickups only if proven necessary.

### 8.3 Sword

Tap: quick close-range arc, initial damage 30, range 2 m, repeat interval 0.55 s. Use a swept volume and line-of-sight check, not a camera-only ray. A target may be struck once per swing. Air tap also performs the movement brake. Hold airborne: after a short 0.25 s windup, dive with downward speed around 25 m/s; impact can hit for up to 60 damage in a small readable radius, with recovery and fuel/velocity limits. Starting values only. A plunge that misses must expose the attacker.

The sword is not a separate class, has no inventory cost and is always available to pilots. Disable the old parry system in the new default mode until playtesting establishes a need. Bots and humans use identical validation and attack windows.

## 9. Economy and upgrades

Use one match currency, **credits**, plus collectible **upgrade chips** that are not spendable. No Souls, Essence, Relics, tier trees, eight-slot builds or passive base income in the new mode.

| Event | Initial reward |
|---|---:|
| Starting credits | 100 |
| Normal kill | 50 credits |
| Death stipend | 25 credits |
| Streak bonus | +10 per consecutive kill, capped at +50 |
| End another player's streak | +20 per streak kill, capped at +100 |
| Supply credit pickup | 25–50 credits |

The pilot's streak resets on death; display bounty only when meaningful (start at 3 kills). Credit rewards are server-calculated. Prevent abuse via repeat-victim reward reduction if needed; do not punish normal low-population bot matches.

**Upgrade chips:** each held chip grants +10 maximum health; initial cap 15 chips (250 HP). Collecting a chip increases current health by the same amount, bounded by max. On death, drop approximately one-third of held chips (rounded up), retain the rest; clamp current health to the recomputed maximum and respawn full. Rank by held chips, not lifetime collected. This keeps the leader contestable. Freeze chip progression in the finale; do not give mech durability a runaway multiplier based on pilot upgrades. Chip gain, loss, cap, death ordering and collection races require tests.

**Shop:** between lives, allow a player to purchase or replace their secondary; credits spent are not refundable by default. Purchases made during respawn delay do not extend it. Give a short optional loadout window in solo practice only; online players should not wait for a menu. Keep purchased secondary through ordinary death unless dropped or replaced; define whether a looted secondary persists the same way (initially yes). At reset, clear credit, chips, streak, weapons and cooldown state. No purchases during the boss phase unless explicitly enabled later.

## 10. Supply drops and field loot

Destroyable supply capsules descend or arrive visibly at distributed valid sites during FFA. Their role is to pull players into fights and offer a path to upgrades without killing. Use simple animated descent, an arrival cue and a readable destructible shell. Initial cadence: one capsule every 12 s, max three active; damage threshold 60 HP; breakup deals small, clearly telegraphed splash damage if enabled. On destruction scatter a seeded selection of 2–4 chips, one possible secondary weapon, and a credit or healing pickup. All values and odds are data-driven.

Ordinary player deaths also create dropped chips at a reachable location. Place pickups using ground casts; reject positions inside solids or beyond boundaries. Auto-pickup within a short radius, validated by server. Pickups expire after a configurable lifetime, with clear visual differentiation between chips, credit, health and weapons. No random loot may grant permanent stats. A supply capsule cannot spawn on top of a player or in an unreachable void.

## 11. Mech system

The mech is the round's central spectacle and its own playable movement/combat profile. It is much taller and heavier than the pilot, with clearly visible weapons and a different silhouette; use an existing licensed model before custom modeling. No full vehicle simulation, building destruction or detailed physical rig in MVP.

| Property | Initial prototype |
|---|---:|
| Height | 6–8 m |
| Ground speed | 6 m/s |
| Health | max(600, 450 × opposing pilots) |
| Phase timer | 120 s |
| Primary | Heavy automatic weapon with heat / cooldown |
| Secondary | Telegraphed explosive volley, 8 s cooldown |
| Mobility | Short heavy directional boost, 6 s cooldown |
| Close defense | Ground shockwave, 10 s cooldown (optional after first playtest) |

The mech is large enough to hit, threatening enough to demand coordination, and vulnerable to attacks from several directions. Its health is not simply a larger pilot's health stat. All attacks expose clear windups, firing origins and cooldowns. Avoid unavoidable arena-wide attacks or one-shot spam. A pilot should have a chance to disengage using fuel; a mech should have tools to clear nearby opponents and pressure distant perches.

Controls reuse familiar inputs: WASD, mouse aim, LMB primary, RMB secondary, Shift boost, F close defense if implemented. No extra complex hotkey bar. Camera pulls back and rises, with geometry collision checks. Boss HUD prominently shows health and phase time for all players. Mech pilot sees heat/cooldowns; attackers see boss location and confirmed damage. Track boss health and kills server-side. Mech cannot pick up pilot chips, shop, respawn or switch back voluntarily.

Implement transformation as an authoritative entity/profile transition. Preserve player identity, score and ownership while replacing collision dimensions, movement, combat profile, presentation and AI policy. Increment state revision so stale pilot rewind cannot damage the mech or vice versa. Ensure safe placement and camera reset. Test selection, ties, phase-boundary damage, disconnect, boss death, timeout and rematch state cleanup.

## 12. Bots and offline development

Play starts the same ruleset locally against 1–7 bots, seven by default. Reuse the existing in-browser authoritative-session path; no external server, account or network required. Preserve seed, difficulty, speed, restart, bot inspection and route debug. All AI decisions execute through the same movement/combat/purchase/pickup command interface and obey cooldowns, fuel, line of sight and budgets.

Adapt the existing bot perception and navigation framework, replacing Patron siege/defend/repair intents with patrol, pursue, disengage, collect chips, contest capsule, seek health, choose weapon and position. Use weighted utility goals with hysteresis rather than every bot choosing the same nearest target. Bots fight each other. Navigation edges should encode jump, boost, slope launch and drop requirements; use simpler alternate routes when fuel or execution skill is insufficient. Update tactical decisions at 5–10 Hz and movement commands at simulation rate.

Difficulty changes aim error, reaction delay, burst discipline, resource planning and traversal competence, not damage or secret information. Contacts decay after lost visibility; use shared observable cues. Bots should be able to earn the mech and use its profile. During the boss phase, pilot AI spreads out, alternates ranged and close pressure, uses cover and retreats when injured; mech AI prioritizes groups, vulnerable pilots and repositioning.

Run deterministic all-bot matches with different seeds and difficulty. Track kills, loot collected, fuel usage, stuck events, boss selection distribution, boss damage, wins, time to finish and falls. Do not force balanced results through cheating; adjust tuning. Human can spectate a seeded all-bot match from debug tools. For public multiplayer later, bots can fill empty slots with explicit labels.

## 13. Character and asset direction

One artist-made stylized humanoid/android base mesh, shared skeleton and material set. Small, slightly exaggerated proportions, readable head and hands, simple clothing or armor, modest rocket boots and sword silhouette. Keep the player nimble and approachable rather than a detailed military trooper, bulky cyberpunk hero or generic box robot. Neutral base clothing with one or two color panels. Eight colors or identifiable player accents; no emissive outline on the whole body by default.

The companion drone is a simple floating mechanical object with a distinct weapon attachment and a readable front. A gunbot is an essential part of the pilot silhouette. The mech contrasts with the small pilot: broad simple masses, visible locomotion joints and weapon mounts. It should be exciting through scale, animation and silhouette, not ornamentation.

Asset-first approach: browse artist-made packs from [Quaternius](https://quaternius.com/), [Kenney](https://kenney.nl/assets), [Poly Pizza](https://poly.pizza/) and other compatible libraries. Evaluate the actual preview and rig before choosing a pack. Use Blender only for necessary retargeting, simplification, recolor, attachment bones or export. Quaternius animation packs or Mixamo are candidates for licensed motion clips. Do not ask a coding agent to sculpt detailed characters procedurally or generate a final mesh from text. Use an intentionally simple placeholder until a suitable asset is available.

GLB/glTF is the runtime format. Normalize units, axes, bind poses, material slots, scale and origin. Document asset URLs, author, license, modifications and redistribution conditions in an asset manifest; only commit distributable assets to the public repo. If raw asset redistribution is prohibited, keep it out of Git and provide permitted acquisition instructions. Original game media is reference only.

## 14. Animation and feedback

Drive animation from simulation state; no root motion authority. Shared rig and controller for humans and bots. Minimum clip set: idle, forward/back/strafe run, jump, fall, land, boost pose, sword slash, plunge, hit reaction and death. Blend locomotion according to horizontal velocity and facing. Use procedural lean and additive head/torso aim within limits. Render weapon handling via the drone rather than pretending the pilot grips a floating weapon. Drone hover, aim tracking, recoil, weapon swap and reload are reusable presentation states. Mech needs idle, walk/turn, attack, boost and destruction reactions; its footsteps and weight sell scale.

Use animation events for cosmetic sound/effects only; actual hit windows, cooldowns and state transitions originate from simulation. For reconciliation, avoid replaying one-shot effects; interpolate remote motion and reset discontinuities at spawn or transformation. Pool impacts, debris and trails. Every boost and slash must read clearly even with effects set to Low. Character animation quality matters more than adding more effects.

## 15. Environment, lighting and visual rules

Target SideArms' approachable stylization and oversized surroundings, interpreted through the natural daylight and atmospheric depth of the supplied references. Keep the post-cleanup repo's neutral baseline. No return to purple-and-yellow occult art. The world is a simple science-fiction industrial landscape, with a mild anime influence and a sense of openness. Use art direction through geometry, proportions, composition and color before shader tricks.

### 15.1 Palette and composition

- Neutral concrete, chalky stone, muted steel, dusty olive and ochre earth, charcoal recesses, pale blue sky. Example palette: concrete #B4B4AA, steel #777F82, earth #A79A78, foliage #67795E, shade #555D66, sky #A8C5DD. Tune in a look-development scene; these are not a forced grade.
- Saturated color belongs to players, pickups, warnings, weapons and the boss; do not saturate the environment uniformly. Use value and shape in addition to hue. Avoid ubiquitous colored trim.
- Large simple volumes, open sky, long sightlines punctuated by cover and massive distant structures. Detail in selected authored modules, not random vents and neon rectangles on every surface. Distant terrain and architecture should dwarf the pilot and mech.

### 15.2 Rendering

| Element | Approach |
|---|---|
| Lighting | One directional sun and restrained ambient fill; 2–3 soft-edged toon bands; grounded contact shadows |
| Rim | Thin directional light on sun-facing silhouettes; no universal emissive Fresnel halo |
| Haze | Distance/height-aware fog matching sky; stronger beyond playable range; no loss of combat readability |
| Outlines | Optional thin toon outline on characters after A/B testing, off on most environment |
| Sky | Simple gradient or licensed stylized sky; a few large cloud masses, no visual clutter |
| Surfaces | Flat matte materials, selective vertex variation, lightly weathered broad regions; no noisy high-frequency textures |
| Post | Neutral grade; selective bloom only if needed for an actual emissive source; grain, vignette, aberration and decorative particles disabled by default |
| Scale | Instanced distant scenery, layered terrain, haze and silhouette; no gameplay collision outside arena |

The existing `EnvironmentKit`, shared palette/materials, atmospheric and post modules are the foundation. Imported assets must inherit a common shading treatment while preserving author textures where appropriate. Build with the existing batching system or suitable glTF instancing. Use a single canonical look-dev scene with pilot, drone, mech, terrain, concrete and steel in one view. Inspect several actual gameplay viewpoints, including upward and downward views. Capture comparison screenshots, not just a hero render.

### 15.3 Anti-slop rules

No unnecessary fictional brands or place names, marketing copy, glowing edge strips, arbitrary floating shapes, overdesigned HUD, noisy procedural greeble, thick outlines around everything, aggressive screen effects or gratuitous fantasy lore. No decorative atmosphere that masks threats. Allow tasteful purposeful effects: directional exhaust, sword arc, impact, smoke from damage and clear rocket trails. Keep the UI like a professionally unfinished development build even when the world gains art.

## 16. Interface and audio

Menu: Play, Practice, Multiplayer, Settings. Play requires no setup by default. Pause and restart locally; online menu never pauses the room. Use plain typography, sparse labels and functional spacing. No themed panels or invented terminology beyond the essential game nouns.

Pilot HUD: crosshair, HP/max HP, fuel, ammo/reload, weapon slot, chips, credits, phase time, compact ranking/bounty indicator. Show selection notice and mech health in finale. Death view: respawn timer, killer, small weapon purchase menu. Results: winner side, selection, kills/deaths, chips and damage to mech. Scoreboard exposes relevant public stats; do not reveal enemy precise location or private credit balance. Minimap is optional; prefer simple direction markers and visible world landmarks. Retain toggleable movement, network and AI debug overlays.

Audio: distinguish footfalls, boost thrust, fuel exhaustion, reload, each weapon, sword windup/impact, chip pickup, capsule arrival, bounty change, transformation, mech steps/attacks and boss damage. Prioritize positional cues. Ambient wind or industrial hum should be quiet. Use licensed or original audio and avoid permanent intrusive music. Provide independent master/effects/music controls and optional camera shake reduction.

# Technical specification

## 17. Existing technology and migration

| Layer | Retain / adapt |
|---|---|
| Rendering | Three.js, existing environment modules, replace primitive actor presentation when assets chosen |
| Physics | Rapier, existing kinematic capsule and fixed clock |
| Shared simulation | TypeScript gameplay-only modules; deterministic ticks and restorable snapshots |
| Networking | Colyseus, existing input sequencing, prediction, reconciliation, interpolation and bounded rewind |
| Offline | Existing local authoritative session, same commands and snapshots |
| Testing | Vitest and Playwright, existing movement and legacy regression tests |
| Build | Vite; browser-only solo, Node.js server for online |

Current baseline inspection: `apps/server/match.ts` contains the Patron rules (`RelayMatch`); `apps/server/scrim.ts` provides `ArenaSession`; `apps/server/bot.ts` and `bot-navigation.ts` provide AI and routing; `apps/client/main.ts` and `scrim.ts` implement local and online entry points. `packages/shared/combat/arena.ts`, `movement/controller.ts`, and their tests provide reusable simulation. `packages/shared/items` and `effects` have reusable modifier/effect primitives, but the old loadout is not the new player-facing progression. `packages/content/maps/vesper.ts` and navigation data are an old mode map, not the required new arena. `ENVIRONMENT_STYLE.md` is now neutral and utilitarian. `apps/client/rendering.ts` still uses placeholder character geometry. Source reviewed; build and tests were not independently executed for this spec.

Do not rewrite the engine or duplicate movement/physics for bots. Isolate legacy game rules before replacing the default flow. Extract shared interfaces incrementally; keep meaningful tests. Archive the v0.1 document, map and mode as desired. Remove old mechanics from the new mode UI rather than allowing them to leak into the design. Avoid maintaining two full product experiences long term.

Suggested module boundaries (adapt naming to existing code):

```text
packages/shared/
  movement/       # pilot/mech tuning, rocket forces, snapshots
  combat/         # weapon state, hits, projectiles, sword, vitals
  match/          # mode rules, economy, loot, selection, phase state
  effects/        # shared impulses and damage primitives
packages/content/
  maps/           # collision/render descriptors and navigation
  weapons/        # weapon data and presentation IDs
  balance/        # mode-specific tuning and drop tables
apps/server/
  match/          # session, authoritative mode controller
  bots/           # pilot and mech policies, navigation
apps/client/
  animation/      # shared rigs, clip blending, actor views
  environment/    # existing palette, material, kit and atmosphere
  ui/             # pilot HUD, shop, ranking, boss and results
assets/           # only licensed, distributable files + manifest
```

Move code only when the refactor improves a concrete boundary; do not undertake a directory rewrite as a milestone.

## 18. Simulation and data model

Use a 60 Hz fixed step. Tick ordering must be explicit: validate and consume inputs; update phase/timers and respawns; collect bot decisions; compute movement and weapon/sword state; resolve collision; process validated hits and projectiles; apply damage and deaths; drop and collect loot; award economy; evaluate victory; publish events and snapshots. Ensure simultaneous actions have a documented, stable resolution policy with no fixed-seat lethal advantage. Never let a damage event resolve twice.

Movement snapshot extends existing state with propulsion fuel, delay, boost state, sword brake/plunge state and profile ID. Entity state includes ID, seat, role, revision, pose, vitals, weapon slot states, active weapon, streak, credits, chips, life state and respawn timer. Separate public snapshots from private owner data. A match contains phase, tick, seed, eligible seats, pickups, supply capsules, boss ID and health, result and reset state.

Weapon definitions are data, not separate hardcoded controllers. Use common hitscan/projectile/area effect primitives, deterministic seeded spread, bounded lifetime and object pools. Define damage source and ownership for self-damage, kills and chip loss. Ensure hitboxes match gameplay pose and role, never the exact visual animation mesh. Use typed events (fire, reload, boost, slash, plunge, hit, kill, death, pickup, supply destroyed, purchase, phase changed, mech selected, boss damaged, match finished). Preserve existing prediction event deduplication. Record sequence/revision and reject stale inputs after respawn or transformation.

## 19. Networking and authority

Server owns movement acceptance, damage, ammo, inventory, fuel, drops, shop, upgrades, phase, selection, mech and victory. Clients send input commands and validated shop requests, never balances, targets as confirmed hits, damage or positions. Client predicts local movement and cosmetic actions; reconcile from snapshots, replay unacknowledged commands and interpolate remote actors. Rewind only validated past poses within the configured maximum, never across different life/profile revisions. Projectile spawning and collisions are authoritative; do not use unlimited lag compensation for explosives.

| Parameter | Target |
|---|---:|
| Simulation | 60 Hz |
| Snapshot rate | 20–30 Hz |
| Interpolation buffer | 100 ms |
| Max hit rewind | 150 ms |
| Players | 8 initially |

Reject malformed, nonfinite, replayed or excessive commands. Prevent duplicate purchases, chip pickup races, post-death attacks, impossible shot origins and unauthorized role changes. Keep bots inside the same session rather than requiring seven WebSocket clients in solo. Offline and online mode must execute the same rules and balancing data; offline speed/pause only changes stepping, not mechanics.

## 20. Performance and accessibility

Target 60 FPS at 1080p with eight pilots or one mech plus seven pilots on representative desktop hardware. Approximately 200 draw calls as an initial budget; profile rather than assume. Limit shadows to useful play space; cache static shadows; instance props; use low-poly meshes, simple collision, compressed assets where useful, bounded particles, low-allocation simulation and shared materials. Reuse character assets but clone skeletal state per actor. Keep costly post effects optional. Quality settings must preserve gameplay silhouettes and cues. Measure frame time, physics, AI and draw calls in debug overlay. Test input and aim at variable render rates; offer colorblind-safe icons, adjustable sensitivity/FOV, volume and reduced motion.

## 21. Development roadmap

### P0 — Pivot and preservation

Archive old spec and Patron mode at the current commit; establish this as the default design. Extract mode-specific rules, preserve tested primitives and offline/online connection paths. Write an explicit migration checklist. Make a compact movement/weapon test map and add tuning controls. Do not start a 40-item expansion.

### P1 — Pilot experience (next implementation milestone)

Deliver the low-gravity rocket controller, fuel, ramp launches, aerial sword brake/plunge, a floating drone with authoritative shot origin, primary/secondary switching, weapon definitions, and one human versus bots in a short FFA on a new purpose-built graybox. Keep practice and instant restart. Add deterministic movement/combat tests, bot navigation and a minimal HUD. Reuse current placeholders only until the pilot experience works. Acceptance: moving and fighting is satisfying without any match progression; bots can chase, dodge, traverse and defeat one another; all new mechanics reconcile correctly.

### P2 — Complete competitive loop

Add chip gain/loss, health scaling, credits, respawn shop, streaks/bounties, supply capsules, loot and timed FFA ranking. Implement one round with actual combat and resource contention. Acceptance: no idle income or legacy Patron UI; human and bots can earn progression through fighting or loot, deaths matter without eliminating anyone, and late players can contest the lead.

### P3 — Mech finale (first complete game)

Implement authoritative selection, playable mech profile, pilot cooperation, health/attacks, timeout, results and replay. Bots must play both roles. Use a simple readable temporary mech. Acceptance: one human can independently win as either role; bots can complete rounds without human intervention; online rooms and rematches run the identical rules. Test phase boundaries, ties and disconnects. Finish P1–P3 in order; avoid a cosmetic-only milestone until this loop exists.

### P4 — Asset-first visual slice

Choose one licensed humanoid, one drone, one mech, a small weapon set, reusable industrial props and motion clips. Replace placeholder presentation using GLB animation/attachment pipeline. Refine natural cel lighting, rim, contact shadows, haze, scale and map composition. Maintain the plain UI and performance. Acceptance: actual gameplay screenshots from several angles look intentional and cohesive; no new generic branding or heavy post effects; assets have documented licenses.

### P5 — Balance and content

Playtest FFA and boss roles repeatedly. Tune fuel and slope geometry, weapon roles, chip economy, boss health, duration and bot skill. Add a second arena only after the first is enjoyable. Add Team Battle if warranted, then limited cosmetic customization and audio polish. Improve matchmaking and mixed human/bot rooms.

### P6 — Release readiness

Reconnection, room lifecycle, exploit hardening, accessibility, performance checks, deployment, monitoring, optional profiles and cosmetic unlocks. No account requirement for offline play. No ranked ladders or monetization until core play is validated.

## 22. Testing and acceptance

- Unit tests: fuel depletion/recharge, slope projection and speed limits, sword brake and plunge, fixed-step replay, obstruction/aim validation, reload/switch/drop, projectile splash caps, chips on death, simultaneous pickup, credits and shop, bounty caps, phase/selection tie, mech collision/profile switch, boss death and timeout, rematch cleanup.
- Bot integration: multiple seeded complete matches at Easy/Normal/Hard, boss selection and both role outcomes, meaningful combat and pickups, bounded stuck/fall rates, no AI privilege. Include one inactive human and all-bot runs. Avoid assertions that merely wait for the timer.
- Network integration: two and eight clients, 120 ms simulated RTT, input spam/replay rejection, bounded rewind, transform across latency, disconnect and rematch. Verify state is equivalent between local and online commands.
- Browser integration: click Play with no server; move, boost, shoot, use sword, collect, buy, die/respawn, switch to mech or fight it, finish and restart; verify practice and online entry. Inspect actual game from ground, air and mech camera. Capture visual checkpoints and performance evidence; a passing build alone does not validate feel.
- Run `npm test`, `npm run build`, and `npm run test:browser` with the existing documented setup. Report actual test results and limitations, not claims of success from code inspection. Maintain README launch instructions and update `ENVIRONMENT_STYLE.md` with the chosen visual rules.

## 23. MVP exclusions

No Patrons, base sieges, passive Souls economy, MOBA lanes, eight-slot builds, ability item catalogue, permanent elimination or shrinking battle royale circle in the new main mode. No story campaign, complex classes, elaborate perk trees, full rigid-body mech physics, destructible city, cosmetic store, seasonal pass, ranked matchmaking, procedural open world or elaborate cinematic intro. Historical SideArms cosmetics, emotes, challenges and seasonal rewards are deferred; the studio's [October 2019 announcement](https://bluewizard.com/celebrating-our-sidearms/) establishes they existed, not that Bedlock needs them at MVP.

## 24. Definition of success

- One click starts an enjoyable game without requiring another person or server.
- Traversal itself is rewarding; boost direction, terrain and sword moves allow skill expression.
- The floating drone, pilot and sword are immediately recognizable and animate clearly.
- Combat, loot and respawns keep the player in the action; earning the mech feels like an achievement.
- Fighting as the mech and fighting against it are equally compelling; the phase change gives a memorable climax.
- Bots produce credible competition and a human can repeatedly playtest both sides.
- The environment looks vast without simulating a vast world. Art is simple, coherent and naturally lit.
- Players want to restart immediately because the movement and fights are fun, not because of a progression grind.

**Central principle: master movement, win the right to become the boss, then survive the players you just defeated.**

## Appendix A — Repository migration summary

| Existing capability | New treatment |
|---|---|
| Fixed-tick movement, kinematic collision, snapshots | Keep; extend with rocket fuel and role profiles |
| Dash/slide/wall-jump/mantle | Keep as legacy/experimental tuning; replace default dash with propulsion |
| Combat arena, camera, rewind, vitals | Reuse; simplify pilot combat and add secondary/projectiles/sword |
| Item modifiers/effects | Keep useful internal primitives; remove old item UI and progression from main mode |
| Patron, shops, resources, zone | Archive legacy; replace with deathmatch loot, credits, mech phase |
| Eight-seat Colyseus session | Keep; use new mode controller and role state |
| Local solo path, AI and debug | Keep; adapt goals, navigation and boss roles |
| Industrial environment kit, palette, post | Keep; compose new arena, choose natural colors |
| Primitive humanoid | Temporary; replace with licensed GLB rig and animation |
| Vitest/Playwright | Keep useful coverage; add new rule suites and browser path |

## Appendix B — Research provenance

- [Blue Wizard Digital, Introducing SideArms (1 Dec 2019)](https://bluewizard.com/introducing-sidearms/): developer confirmation of rocket movement, drone, asymmetric mech finale and Team Battle.
- [SideArms game guide, IO Games](https://iogames.space/SideArms): detailed public controls, strategies, loot and progression. Mirrors contain the same description and should not be treated as independent corroboration.
- [SideArms, IndieDB](https://www.indiedb.com/games/sidearms): release year, developer, platform, theme and media archive.
- [Blue Wizard Digital, Celebrating our Sidearms (1 Oct 2019)](https://bluewizard.com/celebrating-our-sidearms/): beta-season cosmetics context.
- [Gameflare archived listing](https://www.gameflare.com/embed/sidearms-io/): unavailability notice and controls; does not establish exact shutdown date or reason.
- [Bedlock source at 51cc47d](https://github.com/pranavra0/bedlock/tree/51cc47d1c257681ebacba86243603ec72948d6bd): repository audit baseline; prior uploaded v0.1 specification supplies the technical constraints and earlier design.

Historical mechanics are summarized in section 3 and the research discussion; design specifics elsewhere are explicitly proposed for Bedlock. No access to the original game binary, server, implementation, exact tuning or frame-by-frame footage measurement was established. Treat these as research gaps, not claims of fidelity.
