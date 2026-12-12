# Character and entity sauce: idea space

This is a companion to `docs/impact-language-plan.md`. That plan covers hits and momentum. This one covers the small things that give each pilot, drone, rig, pickup and projectile its own character. Bedlock is ridiculous, over the top and risqué, so every entity should look like it's having a great time.

The ideas are grouped by layer. **★** marks my picks for the first wave. Everything here is presentation only: no snapshots, no hashes. The exceptions are flagged.

## What exists today

- **Pilot animation.**
  - Eleven sourced clips (`Idle_Loop`, `Jog_Fwd_Loop`, `Sword_*`, `Hit_Chest`, …) play smoothly at 60 fps through an `AnimationMixer` in `rendering.ts`.
  - `swordPoses` already samples clips at a few chosen times: load, contact, follow-through.
- **Faces.** Eight drawn expressions (`face.ts`). In combat only three are used: fierce on a swing, shock and squint when hurt.
- **Springs.** `SpringChain` exists and drives some accessories and a rig part. Hair and most garments are rigid.
- **Drone.** The drone has one idle clip, with the gun parented to it.
- **Pickups, projectiles and rigs** mostly move rigidly. The goose has googly eyes, and the wheel has lean and squash.

---

## 1. Animation style: stop motion, pose to pose

### ★ 1.1 Stepped poses ("on twos")
- Pilots' skeletons update at a held cadence: 12 fps by default, 8 fps for idles.
- The world position, the camera and the effects stay at 60 fps. Only the pose snaps. This is the Spider-Verse rule: if the root steps too, the result reads as lag, not style.
- The cadence is tunable by state:
  - idle on threes
  - run on twos
  - an attack's contact frame on ones, as a single snap
  - big moments (parry, KO) on twos, plus held key poses
- Remote pilots step too. Each pilot's step phase is offset so the crowd doesn't tick in unison.
- **Side benefit:** the mixer and skinning only update 8–12 times a second per pilot, which is a real CPU saving with 8 pilots.

### ★ 1.2 Moves as pose lists
**This is what makes development easier.**
- A move becomes a list of `{ pose, hold }` entries. Each pose is a `{ clip, time }` sample from the clips we already have, or a hand-authored table of bone rotations.
- Once stepped, nothing needs in-betweens. A new attack, taunt or reaction is 3–6 poses and some hold counts, not a mocap clip.
- `swordPoses` is already halfway there.
- Authoring loop:
  - a pose sheet on the lookdev page: a grid of numbered poses
  - `look-shots` captures the sheet
  - tune the numbers until it reads
- A small `poses.ts` table holds the library.
- Blender is optional, for poses that no existing clip contains.

### ★ 1.3 Smear frames and multiples
- On the frame between two distant poses, stretch the fastest bones' vertices along their velocity, so a single frame looks like a long limb.
- For katana and kick arcs, draw 2–3 ghost copies of the limb or blade along the swing for one frame. These are classic cartoon multiples, and cheap with stepped poses because you know exactly which frame is the gap.

### 1.4 Squash and stretch on the whole pilot
- Use the `lean` group, keeping volume:
  - stretch on take-off and jet ignition
  - squash on landing
  - a wobble on recovery
- One frame of extreme stretch on a dash start.
- Gate it hard so it never makes pilots look short or fat in normal play.

### 1.5 Hold the peaks
- At the top of a jump, the furthest point of a launch, the end of a parry and a KO, hold the pose for 3–6 frames while the world keeps moving.
- Anime timing is mostly holds.

### 1.6 Flight poses with attitude
- Jet flight picks a pose from speed and direction:
  - superhero dive at speed
  - lounging on your back when flying away from the camera
  - cross-legged "meditation" hover when drifting
  - surfing stance when sliding off ramps
- These sell the momentum better than one `Jump_Loop`.

### 1.7 Hero landing
- Landing from height plays a three-point hero landing:
  - a crack ring on the ground
  - hair settles last
  - the stand-up is delayed by 2 held frames
- Cancel it on any input so it never costs control.

---

## 2. Reactions and dying

### ★ 2.1 Directional hit reactions
- Six poses: front, back, left, right, up, down, chosen from the hit direction.
- Heavy hits add a spin. Clips no longer decide this; the pose library does.

### 2.2 Ridiculous launches
- A launched pilot tumbles spread-eagle, with a dazed expression and hair streaming.
- At a big enough launch, they cartwheel like a thrown doll.

### ★ 2.3 Sumo ring-out twinkle
- A pilot knocked off the Sumo stage, or out of bounds, flies off into the distance and blinks out as a twinkling star with a "キラーン" sound.
- It's an iconic anime gag, and it fits the Sumo final perfectly.

### 2.4 Death
- The ragdoll exists already. Make it absurd:
  - launch overshoot ×1.5
  - a bounce
  - one held frame at the top
  - `ko` swirl eyes
- Optional and ridiculous: the pilot's patches pop off and scatter as cards.

### 2.5 Stagger
- Stun stars exist. Add a woozy pose cycle with stepped wobble, swirl eyes, and the drone (§5) fanning its pilot.

---

## 3. Personality in idle and movement

### ★ 3.1 Idle fidgets
After 2–4 s idle, pick from a fidget set:
- twirl the floating katana
- check your nails
- stretch
- adjust the harness strap
- pat the drone
- yawn
- fix your hair (springs bounce)

Each is a 3–5 pose list, so it's cheap to make many.

### 3.2 Attitude
- A cosmetic choice in the pilot editor: Cool, Cocky, Cute, Feral or Lazy.
- It picks the idle set, run style, landing, taunts and default expression.
- Five attitudes from one pose library give a lot of personality per hour of work.

### 3.3 Run styles
- Sprint, ninja run with arms back, prance, swagger walk.
- Chosen by attitude, or by speed band.

### 3.4 Looking at things
- Heads and eyes track the nearest threat, an incoming projectile or a pickup.
- Pilots glance at their killer.
- A pilot being looked at by many others gets a small "!" over their head.

---

## 4. Faces and expressions

### ★ 4.1 Use all eight expressions, driven by events

| Moment | Expression |
|---|---|
| Parry success | smug, plus a sparkle glint ✦ in one eye |
| Whiffed attack | shock, plus a sweat drop |
| Low health | squint, plus sweat |
| Kill | happy or smug, held 1 s |
| Stagger, KO | swirl `ko` |
| Charging | fierce |
| Being launched | shock |

### ★ 4.2 Manga symbols
- Small drawn sprites that pop beside the head with a stepped bounce:
  - 💢 anger vein (when hit by the same pilot twice)
  - 💧 sweat drop
  - ✦ sparkle
  - ❗ / ❓ (spotted, confused)
  - ♪ (idle hum)
  - 💤 (long AFK)
  - ♥ (healed, or a perfect parry)
- Draw them to match the face's line style. No emoji fonts.

### 4.3 Eye trails
- At high speed, or when charging a heavy, the eyes leave a short light streak in the pilot's seat colour behind the head.
- Very anime, and cheap: a ribbon from the face card.

### 4.4 Blush and effort
- Blush and effort lines during a heavy charge, while hanging on a tether, and in taunts.

---

## 5. The shoulder drone as a sidekick

Today the drone is a prop. It should be a character.

### ★ 5.1 A screen face
- A small emissive panel on the drone shows a kaomoji face that reacts:

| State | Face |
|---|---|
| Idle | `•‿•` |
| Firing | `>_<` |
| Kill | `^▽^` |
| Pilot hurt | `;_;` |
| Pilot KO | `x_x` |
| Reloading | `-_-` |
| Parry | `✧▽✧` |

- Drawn on a canvas atlas, like the face cards.

### 5.2 Cartoon recoil
- The gun stretches forward on the shot, snaps back squashed, and the drone bobs.
- Shotgun recoil kicks the whole drone back a hand's width.

### 5.3 Oversized brass
- Each shot throws a chunky toy shell casing that bounces with a clink and lingers 2 s on the ground.

### 5.4 Behaviour beats
- High-fives the pilot's raised hand on a kill.
- Spins on pickups.
- Hides behind the pilot's head at low health.
- Fans a staggered pilot.
- Looks around when idle.

---

## 6. Projectiles, pickups and props

### 6.1 Bullets
- Stretched toy tracers that squash on impact.
- SMG tracers jitter in width.
- A sniper shot leaves a hairline that holds for 1 s.

### 6.2 Rockets
- Wobble in flight, trailing **discrete** round cartoon puff balls that pop away, not a smoke sheet.
- Bonus: a tiny angry face on the warhead.

### 6.3 Pickups
- Idle bounce with squash.
- Picking one up stretches it toward the pilot and sucks it in with a "ぽん" sound.
- The pilot does a 2-frame "got it" pose.

### 6.4 Crates
- Pop into a few chunky planks, with stars and a bounce, not a shatter.

### 6.5 Rigs
- Squash and stretch on landings.
- The Boombox speakers pump to its own beat.
- The Wheel wobbles like jelly when it bumps into things.
- Every rig gets googly eyes or a face, the way the goose already has eyes.

### 6.6 Toy props
- Paradiso toys a pilot brushes past wobble on a spring.
- The Sumo stage dents and wobbles when someone hits it.

---

## 7. How the character renders

### ★ 7.1 Two-tone outline
- An outer contour in the pilot's seat colour, with the inner contour in dark ink.
- It's distinctive and readable: you can tell who is who at 60 m.
- The ink line then does the reactive tricks:
  - **Ripple:** swells outward from the hit point.
  - **Speed taper:** thin on the leading edge, thick on the trailing edge.
  - **Charged:** the outer line brightens and pulses when a patch or parry is ready.
  - **Damage:** the contour roughens at low health.

### 7.2 Hair shine
- The sculpted hair gets an anime "angel ring" highlight that slides with view angle and flashes white on a dash.

### 7.3 Glints
- Glossy parts (boots, harness buckles, the katana) get a 4-point star ✦ when the sun catches them.
- Every katana draw ends with a glint along the blade.

### 7.4 Backlit moments
- During a parry hold and a kill-confirm, the pilot briefly renders as a dark figure with a hot seat-colour rim, as if lit from behind by the blow.

### ★ 7.5 Clothes as armor
- An armor break pops a garment layer off as a physics piece, with a pose flinch, a blush and a 💢.
- At low health the remaining layers get torn-edge alpha masks.
- This stays within the agreed fan-service tier on clearly adult pilots.
- **Network:** the armor value is already in snapshots, so no new data is needed.

---

## 8. Taunts, emotes and moments

### ★ 8.1 Taunt key
- A wheel of 4 taunts, each a pose list with an expression and a sound:
  - peace sign with a wink
  - hair flip
  - a pin-up pose
  - "come here" beckon
  - a butt-slap taunt
  - drone confetti pop
- Taunting is fully interruptible, but it leaves you standing still, which is its own risk.
- **Network:** needs a small `emote` event in the protocol, relayed by the server.

### 8.2 Kill-confirm pose
- The killer gets an automatic 0.4 s cool pose:
  - blade flick
  - drone salute
- Only if they're grounded and not in combat.

### 8.3 Match end
- Victory and defeat poses on a lit stage.
- One manga-panel replay of the final KO.

---

## What I'd avoid

- **Constant line boil.** Keep it for big moments only.
- **Halftone screen-tone over everything.** Too inky. It's possibly fine in stagger shadows only.
- **Persona-style diagonal cut-ins.**
- **Stepping the root motion or the camera.**
- **Emoji fonts for symbols.**

## First wave, in order

1. **Stepped poses and the pose-list system (1.1, 1.2), with smears (1.3).** These change how everything moves, and make all later animation cheap to add.
2. **Faces and symbols (4.1, 4.2), plus the drone screen face (5.1).** They're cheap, and they add a lot of personality.
3. **Two-tone reactive outline (7.1).**
4. **Directional reactions, the ring-out twinkle and idle fidgets (2.1, 2.3, 3.1).** All are pose lists once step 1 exists.
5. **Taunts (8.1)**, which need the emote event, and **clothes as armor (7.5).**

This is an art pass: screenshots and an `npm run build` per step, existing tests run, no new tests unless protocol changes (taunts) require them.
