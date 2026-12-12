# Impact language plan

Bedlock's hits, dashes and launches should look over the top: big, fast and heavy. The point is not an ink or brush look. The point is that every blow reads as larger than life, and everything that moves reads as carrying momentum, built from cheap effects.

Reference: CHRONO PUNK (Steam app 5081550) reveal trailer and store shots. We take its principles. We keep Bedlock's bright Summer Punk palette and its patches, and we don't copy its dark teal look.

## What the reference does

These come from the shots the user shared, checked frame by frame against the trailer.

1. **Spikes, not glow.** A contact is a burst of long, tapered white needles. Their lengths vary a lot: a few are long, most are short. They are hard-edged and opaque, with almost no bloom.
2. **Lines that cross the screen.** Two to four hairline streaks run straight through the contact for several metres, along the line of the blow and across it. They last a few frames. They are the cheapest way to make a hit feel bigger than the people in it.
3. **Flecks.** Dozens of small white dashes and chips spray along the blow and spread over an area much larger than the bodies. They hang for a moment, then fall. This adds scale and lingers after the hit.
4. **Solid crescents.** A swing leaves a big, crisp, leaf-shaped blade of colour, often taller than the character, angled to the swing's plane in the world rather than turned to face the camera.
5. **The body goes white.** For a few frames the victim renders as flat white with only its contour. Then the colour floods back.
6. **Afterimages.** Two or three translucent single-colour copies of the attacker's pose trail along the strike.
7. **Ground rings.** A flat ring expands on the floor under heavy contacts and landings.
8. **One hot accent.** Everything is white plus one hue: the attack's colour. The world colour never competes with it.
9. **Themed debris.** In Chrono Punk, gears fly out with the flecks. It's a small touch that ties the effects to the game's world.

The timing is the same for every element:
- Full size on the first frame.
- Hold for 2–4 frames.
- Snap off, or break into flecks.
- Nothing fades out slowly as a glow.

## Where Bedlock is today

- `apps/client/anime-impact.ts` draws melee arcs as smooth additive shader rings that face the camera, plus glow rings, glitter flares, katakana, focus lines and the impact frame. They read as soft light, not as a blow.
- **Gun hits on other pilots draw almost nothing in the world.** `AnimeImpact.event` returns early for hits that aren't melee unless they kill. All you get is the hitmarker, the hurt flash and a 0.02 s hitstop, even though shooting is most of what pilots do.
- `combat-view.ts` `Pulse.hitStar` is a small octahedron burst (0.5–1.5 m) used for abilities, bounces and the tether.
- `speed-lines.ts` always converges on the centre of the screen, not on where the pilot is actually heading.
- `wake-view.ts` draws coloured ribbons behind pilots. Dashes, jet bursts and tether releases leave nothing behind in the world, so there's no sense of departing from a place.
- When a pilot is knocked back, nothing shows the path they were thrown along.
- Most effects are 1.5–3.5 m across, which is the size of a body. Nothing is bigger than the fight.

## Rules

- **Shapes first.** Use normal blending with an opaque white core and the accent colour on the rim. Use additive blending only for the brief, small hot core.
- **Directional.** Every element spawns along the force axis: the blow's direction plus the attacker's velocity. Sideways scatter is secondary. A hit at 40 m/s sprays forward.
- **One oversize element per significant hit.** That's a streak line or a crescent bigger than the fighters, held at most four frames.
- **Use the established envelope:** first-frame peak, hold, snap.
- **Accent colour is the attacker's seat colour.** White covers everything else. Parry keeps its cyan and gold signature.
- **Keep what works:** hitstop, katakana, focus lines, impact frames, the shake rules (Sakurai: one system owns each event's shake) and the minimal HUD.
- **Shake.** This plan adds no screen shake.
- **No post-processing pass.** Everything is meshes in the scene, so patches stay untouched.
- **Respect reduced motion only where it's already respected.** Don't add new gates on it.
- **Budget.** One instanced draw per element type. Pools are fixed, and the oldest instance is reused when a pool is full.
- **Presentation only.** None of this enters snapshots or hashes.

## Element kit

A new `apps/client/impact-kit.ts`. Each element is one `InstancedMesh` with per-instance attributes (start time, life, hold, colour, axis, size) and the envelope computed in the shader, so CPU cost per burst is a few attribute writes.

| Element | Shape | Orientation | Life |
|---|---|---|---|
| `needles` | tapered triangle, 0.3–4 m, heavy-tailed lengths | billboard rolled around the projected force axis, about 60% within ±35° of it | hold 2 frames, snap within 0.12 s |
| `streaks` | hairline quad, 6–25 m, slightly tapered | along the force axis and across it, through the contact | 2–4 frames |
| `flecks` | small dash or chip, stretched by velocity | world particles with drag 6 and light gravity | 0.3–0.7 s |
| `crescent` | sharp leaf blade, solid accent with a white leading edge | swing plane in world space, from the attack's direction and the attacker's facing | reveal over 2 frames, hold 2, break into flecks |
| `groundRing` | flat ring decal, thick then thin | on the ground plane under the contact, only if the ground is within 2.5 m | 0.25 s |
| `stamp` | flat directional cone or ring of chips | normal along the departure velocity | 0.2 s |

Flecks reuse `Glitter` if a stretched `fleck` kind fits its shader. If not, they live in the kit.

Themed debris for Bedlock: some flecks are **patch-coloured chips and small star cutouts**, from the same toy-box vocabulary as the patches. It's our version of the reference's gears. Check that they read as toy and don't come out as glitter.

## Event tiers

The kit is driven from `AnimeImpact.event`, which already receives every combat event.

| Event | Needles | Streaks | Flecks | Other |
|---|---|---|---|---|
| Gun hit | 5, short | — | 4 | whole-body flash 1 frame |
| Gun hit, critical | 8 | 1 along the shot | 8 | flash 2 frames |
| Shotgun or SMG cluster | merge hits in the same tick into one burst sized by count | | | |
| Sniper hit | 8 | 1 long, along the shot | 10 | |
| Light melee | 8 | 1 | 10 | small crescent |
| Heavy melee | 14 | 3 | 30 | big crescent (1.6× body), ground ring, white body 3 frames |
| Parry | 12 cyan and gold | 2 in an X | 20 | keep the X arcs, now as crisp crescents |
| Spike, knockdown | 12 | 2 vertical | 24 | ground ring when they land |
| Kill | heavy tier, plus 1 extra streak and white body 4 frames | | | keep katakana and the impact frame |
| Bullet deflect | 6 | 1 along the return line | 8 | |
| Ability impact | follows `strength` like the hitstop does | | | |

Everything above is tuning in one `impactLanguage` table, next to `animeImpact`.

## Momentum

- **Directional speed lines.** `SpeedLines` converges on the screen projection of the pilot's velocity, not on the screen centre, and the lines stretch away from that point. Strafing at speed then reads as strafing.
- **Departure stamps.** Jet bursts, dashes, tether releases and slingshots leave a `stamp` in the world: a ring of chips and a short cone opening backwards. The place you left marks the burst.
- **World streaks at speed.** Above a speed threshold, a few dozen short, thin streaks spawn in a shell 6–20 m ahead of the camera, fixed in the world, and parallax past. They show your speed relative to the world, which screen-space lines can't.
  - They're sparse and fixed in the world, not a carpet that follows the camera.
  - They fade in with speed.
- **Knockback trail.** A pilot who is knocked back drags a fading line plus flecks from the contact point along their path for 0.3–0.5 s. You can see where the blow sent them.
- **Landings.** Landing above a speed threshold gives a ground ring sized by impact speed, plus a fan of flecks along the horizontal velocity.
- **Velocity inheritance.** Hit flecks and needles add `0.5 × attacker velocity`. Flecks from a departure stamp inherit the pilot's velocity in reverse.

## Body flash and afterimages

- **White flash.** The struck pilot's toon materials switch to flat paper white for N frames. The ink outline stays, so the figure reads as a white cutout with a contour. Then the paint returns, tinted toward the accent colour for 0.1 s.
  - This goes through the existing `hurt(duration, strength)` path and the shared toon uniforms in `character/lighting.ts`.
  - It needs a per-actor uniform, not the shared global one.
- **Afterimages.** On heavy swings, dashes, jet bursts and tether releases, leave 2–3 frozen copies of the pose in flat translucent accent colour that fade over 0.15 s.
  - Pilots are skinned and layered, so copying their skeletons is the cost risk.
  - Spike it first: copy only the body and hair meshes, sharing geometry with a frozen bone-matrix texture per ghost, from a pool of 6.
  - If it costs more than about 0.5 ms per ghost at 8 pilots, fall back to a silhouette card. That means rendering the pilot once into a small render target and drawing it as a billboard.

## Steps

Each step ends with screenshots and an `npm run build`, then hands over for playtest. This is an art pass, so existing tests are run but no new tests are written. If `impact-feedback.ts` tuning changes, its tests must still pass.

1. **FX bench and kit.**
   - Add an `fx` scene to the lookdev page. It has two dummy pilots and keys that fire each event tier with a set direction and speed.
   - Add bench shots to `scripts/look-shots.ts`, including frame sequences across the 6 frames after contact.
   - Build `impact-kit.ts` with the needle, streak and fleck elements.
2. **Hit tiers.**
   - Wire the event tiers above, including gun hits.
   - Retire the smooth additive arcs and the glow rings from contact, and the glitter flares from melee sparks.
   - Keep katakana, focus lines and the impact frame.
3. **Crescents and ground rings.** These replace `Arc`. Melee swings get the crescent in the swing plane in the world.
4. **Body flash.** The per-actor white flash, then the accent flood.
5. **Momentum.** Directional speed lines, departure stamps, world streaks, knockback trail, landings.
6. **Afterimages.** The spike first, then the cheaper fallback if needed.
7. **Themed debris.** Chips and star cutouts in the flecks, plus tuning across all tiers from playtest notes.

Steps 1–3 are where most of the difference shows. Step 5 is where momentum comes from.

## Open questions

- Accent colour: the attacker's seat colour (who hit whom stays readable) or a fixed colour per kind of blow?
- Lasting marks: should scuffs and splats stay on the ground where heavy hits and knockdowns landed, fading over about 30 s? They suit Chrono Punk's splatter but add clutter to bright Paradiso. Not in this plan unless asked for.
- ~~Reduced-motion gates~~: resolved. Camera kicks, impact frames, the speed FOV and the look-back glance no longer check `prefers-reduced-motion`.

## Progress

- Done: directional speed lines, world streaks, the per-actor white-then-accent body flash, the dramatic follow camera (`cameraFeel` in `camera.ts`) and wall running.
- Still to do: the impact kit (needles, streaks, flecks, crescents, ground rings), departure stamps, the knockback trail, landing rings, afterimages and themed debris.
