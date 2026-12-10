# Implementation plan: menu revamp and anime pilot customization

Bedlock's menu is a column of text buttons over a fixed shot of Sluice, and every pilot is the same Quaternius Superhero_Female model, told apart only by seat color. This plan replaces both:

- **A menu with a home screen built around your pilot**, a persistent Play button and a customizer.
- **Anime pilots dressed in layers.** Every pilot starts from a base body in swimwear or underwear, and players layer hair, faces, clothes, headgear and gear on top to express their own fashion sense. The look is cute and over the top.

Sidearms.io is the reference for the *structure*: your character is large on the home screen, a tab bar runs across the top, Play is always one click away, and the customizer is a list of slots, a live 3D preview and an option grid with color swatches. Its *look* (slanted tabs, glassy blue panels, logo treatment, art) is not copied. Bedlock's menu follows `ART_BIBLE.md`.

Each phase ends green on `npm test` and `npm run build`. Browser playtests are the user's.

## Settled decisions

1. **No progression.** Every cosmetic is available from the start. There is no store, career, battle pass, challenge or currency, and no accounts. Appearance and callsign live in localStorage.
2. **Seat identity survives.** Outfit colors are free, but the overhead marker, health rail and jet ribbon tint keep the seat color, so opponents stay distinguishable in an FFA.
3. **Presentation only.** Cosmetics never change collision, hitboxes, movement, reach or any simulated value. They don't enter `MatchSnapshot` or the parity hashes.
4. **Anime, cute and over the top.** Big expressive eyes, chunky stylized hair, exaggerated accessories, expressions that react to play. Not realistic and not generic.
5. **Layered from a base body.** There are two base bodies, one in a bikini and one in swim trunks or underwear. Every clothing item fits both, and any player can pick either body and wear anything. The base layer stays game-rated: it is a mannequin for dressing, not a feature.

## Open questions

1. **Asset sourcing for hero-quality hair and clothes** (see "Asset pipeline"). Scripted Blender parts get us playable placeholders. Polished anime hair and clothing probably need an artist, a purchased pack or the user's own modeling.
2. **How far toward chibi.** This plan targets about 1.25× head scale on a teen-proportioned body: cute, but with a readable torso and limbs at combat distance. Full chibi (2–3 heads tall) would change how hits read against the unchanged capsule.
3. **Titan.** Titan uses the pilot rig at 6.4 units. A giant version of the pilot's own outfit is funny and on-tone. A fixed Titan outfit reads more clearly as "the boss". The default is the pilot's own outfit plus a fixed Titan accent (visor glow, shoulder plates).

## Art direction: anime pilots

Update the Characters section of `ART_BIBLE.md` in Phase 0 to say this.

### Proportions
- Muv-Luv is the guide: slender, long-limbed and curvy, not chibi and not athletic. The stock Superhero bodies are remodelled in bind space at load (`animeBody` in `outfit/anatomy.ts`): every head vertex slides onto an anime head (a round cranium smoothly joined to a cone that ends in a small, forward chin, with full cheeks below the eye line), the neck, arms, shoulders and waist slim toward their bone axes, and body A's chest swells. Skin weights are untouched. The head bone is scaled 1.2× when posing.
- Silhouette comes from hair, headwear, outerwear and the back slot. Bodies stay slim so the clothing carries the identity.

### Face
The face is a stack of swappable texture layers drawn on one face region of the head, as in anime character creators:

| Layer | Options |
| --- | --- |
| Eyes | Shape (round, sharp, sleepy, tsurime, star-pupil and so on) plus iris color and highlight |
| Brows | Shape and color, tracking hair color by default |
| Mouth | Default resting mouth |
| Marks | Blush, freckles, face paint, bandage, stickers |

**Expressions** are a strong, cheap way to make pilots feel alive. Each eye and mouth set includes an expression atlas, and the client swaps cells on presentation events that already exist:

| Event | Expression |
| --- | --- |
| idle | blink every 3–6 s at random |
| `hit` taken | `>_<` squint |
| heavy hit or launch | wide shock eyes |
| `parried` / successful parry | smug or determined |
| melee windup | fierce |
| knocked out | spiral eyes |
| menu, equipping an item | delighted (`^_^`) |

These are client-only and never feed back into the simulation.

### Hair
- Chunky sculpted anime hair: spikes, bangs, twin tails, ponytails, ahoge, drills. It attaches to the `Head` bone like the current hair.
- Shading is cel two-tone plus an anime "angel ring" highlight band (a view-dependent band in the hair finish of `CelMaterial`), with a hard ink outline.
- **Spring bones:** tails, ahoge, long bangs, ribbons, scarves, hood strings and charms get small client-side verlet chains driven by the pilot's acceleration. Dashes and jets should whip them dramatically. This is what the art bible means by "cloth, ribbons and headgear exaggerate motion".

### Over the top, within guardrails
Animal ears, huge bows, oversized hoodies, puffer jackets, platform boots, kitsune masks, visor goggles, scarves that trail, katana charms, gunbot hats.

Limits:
- Headwear and back items fit inside per-slot bounding volumes, so nothing hides the body or blocks the camera over the shoulder.
- No item uses the reserved hues for pickups, damage, hostile launch or telegraphs (`apps/client/environment/palette.ts`). The validator rejects swatches too close to them.
- No emissive or glowing parts larger than a small trim, so cues stay the loudest thing on screen.
- Ink outlines stay on every part.

## Slots

| Slot | Kind | Notes |
| --- | --- | --- |
| Body | Base mesh | Body A (bikini) or Body B (trunks); skin tone |
| Face | Texture layers | Eyes, iris color, brows, marks |
| Hair | Rigid on `Head` + springs | Style, color, highlight color |
| Headwear | Rigid on `Head` | Hats, ears, bows, hoods. Can hide or swap hair (see layering) |
| Face accessory | Rigid on `Head` | Masks, glasses, goggles, bandages |
| Top | Skinned | Tees, crop tops, tanks, school shirts |
| Outerwear | Skinned + springs | Hoodies, jackets, coats, capes |
| Bottoms | Skinned | Shorts, skirts, cargo pants |
| Legwear | Skinned | Socks, thigh-highs, tights, leg warmers |
| Shoes | Skinned or rigid on feet | Sneakers, platforms, boots. The boost exhaust anchors stay at the feet |
| Back | Rigid on `spine_03` | Jetpack shell. Must keep the exhaust and sheath anchors |
| Katana | Rigid | Blade and guard variant, charm (spring chain) |
| Gunbot | Rigid | Shell, color, hat |
| Callsign | Text | Replaces "Amber · You" in rosters. Seat color still shows |

### Layering rules
Each item declares:
- `covers`: the body regions it hides (`chest`, `belly`, `upperArms`, `forearms`, `hips`, `thighs`, `shins`, `feet`). The base body is split into these regions, and covered regions are not drawn. This prevents skin poking through clothes and saves fill.
- `occupies`: the extra slots it uses. A one-piece suit occupies Top and Bottoms. A full hood occupies Headwear and sets `hair: 'tucked'`.
- `hair`: `'free' | 'tucked' | 'hidden'`. Hair styles provide an optional tucked variant (a short back), so hoods and caps don't clip long hair.

Draw order follows slot depth: skin, base layer, legwear, bottoms, top, outerwear. Skinned items are authored to sit outside the layer beneath them, so no runtime offsetting is needed.

## Architecture

### Content: `packages/content/cosmetics/`
```ts
export type CosmeticSlot = 'body' | 'eyes' | 'brows' | 'marks' | 'hair' | 'headwear' | 'faceAccessory'
  | 'top' | 'outerwear' | 'bottoms' | 'legwear' | 'shoes' | 'back' | 'katana' | 'gunbot'

export interface CosmeticItem {
  id: string                       // stable, never reused
  slot: CosmeticSlot
  label: string
  asset?: string                   // glb name under public/models/cosmetics/
  anchor?: 'Head' | 'spine_03' | 'foot_l' | 'foot_r' | 'hand_r'
  covers?: readonly BodyRegion[]
  occupies?: readonly CosmeticSlot[]
  hair?: 'free' | 'tucked' | 'hidden'
  tints: number                    // number of recolorable channels (0–3)
  defaults: readonly number[]      // palette indices
}

export interface Appearance {
  body: 'a' | 'b'
  skin: number                     // skin palette index
  callsign: string
  items: Partial<Record<CosmeticSlot, { id: string; tints: number[] }>>
}
```
- `catalog.ts` lists every item. `palette.ts` lists the swatch colors. Swatches are indices, never raw colors, so validation is a bounds check and reserved hues can't sneak in.
- `validateAppearance(value: unknown): Appearance`: rejects unknown IDs, items in the wrong slot, out-of-range indices and conflicting `occupies`, and falls back per slot to defaults. It also trims the callsign, limits it to 16 characters and filters it.
- `randomAppearance(seed)`: bots get a deterministic outfit from the match seed and their seat.
- Server and client both import the catalog, so the server validates without loading any meshes.

### Networking
- The client sends its appearance in Colyseus join options. `PilotRoom.onJoin(client, options)` validates it and stores it on the room. It is not stored in the match, so simulation and parity are untouched.
- The room broadcasts a `profiles` message (`Record<operatorId, Appearance>`) whenever someone joins, leaves or changes appearance in the lobby. Late joiners receive the full table once. Bot profiles are included.
- Practice and solo use the local appearance directly.
- Changing appearance mid-match is allowed in the lobby and results screens only, so opponents don't change outfits mid-fight.

### Client
- **`apps/client/character/outfit.ts`**: `dressPilot(runner, appearance)` loads the base body, hides covered regions, binds skinned items to the pilot skeleton, attaches rigid items to bones, applies tints, and registers every `CelMaterial` with the runner's damage flash list. `undress` disposes it. The ragdoll and foot plant keep working because every item shares the Universal Base Characters skeleton and bone names.
- **`apps/client/character/face.ts`**: composes the face layers into a small canvas texture per pilot and owns blinking and the expression state machine. `PilotView.attack/hurt/parried` already pass the events it needs.
- **`apps/client/character/springs.ts`**: verlet chains on named spring bones, stepped once per render frame with a fixed substep, limited to the bones' declared ranges. Stepping is cheaper beyond a distance threshold.
- **Tinting:** one cel material per item. A mask texture marks the recolor zones (R = primary, G = secondary, B = accent), and its colors are shader uniforms, so one texture serves every color combination.
- **`Runner`** gains an `appearance` parameter. `OpponentView` takes it from the `profiles` table, falling back to `randomAppearance` until a profile arrives. `pilots.ts` keeps seat colors and seat names only as fallbacks.
- **Performance budget:** 8 pilots × 1 body + about 7 parts. If frame time on `?quality=low` regresses by more than about 1 ms, merge each pilot's skinned parts into one `SkinnedMesh` per material group when it's dressed, and pack the item textures into an atlas. Keep the spring bone count per pilot at 24 or fewer.

### Lookdev
- `?lookdev=character&outfit=<base64 appearance>` dresses the lookdev pilot. Combine it with `&motion=` and `&view=`.
- `&expression=<name>` freezes an expression.
- `&grid=slot:<slot>` renders every item in a slot side by side for review captures.

## Menu

### Pages
- **Home.** Full-bleed 3D: your pilot in the foreground, idling, with the gunbot hovering, against Sluice and the sky. Clicking the pilot opens Pilot. A small slate card shows the callsign and the last local match result (from the results screen, stored locally).
- **Play.** Multiplayer, Practice and Match setup (the current Developer match options).
- **Pilot.** The customizer (below).
- **Settings.** The current settings form, restyled.

### Chrome
- **Revised after the first pass:** the tab bar, bottom dock, cards and paint bands were too loud next to the minimal HUD and were removed. The menu stays the original text stack on a dark fade (Play · Pilot · Practice · Settings), with the rust accent only for hover, focus and selection. The pilot standing on a hover pad in the sky carries all the colour.
- **In-match menus:** pause, lobby and results stay compact side panels in the same style. Lobby rows show each pilot's head portrait and callsign beside the seat color.
- **Behavior to keep:** the `Menu` class's page history, Escape and Back, keyboard focus and the developer toggle. The page union grows to include `'pilot'`.

### Pilot page (customizer)
- **Left:** a slot list grouped as Body · Face · Hair · Clothes · Gear. Each slot shows its current item's thumbnail.
- **Center:** a live preview of the real pilot rig. Drag to orbit and scroll to zoom. Face, hair and headwear slots zoom to the head automatically. Equipping an item triggers a short pose and the delighted expression, and the gunbot does a little spin when you change its slot.
- **Right:** an item grid with thumbnails, then up to three tint swatch rows for the selected item. There's also a Randomize button and a Reset slot button.
- **Thumbnails:** rendered at runtime once per item into a shared atlas with an offscreen camera, then cached in IndexedDB by catalog version. No hand-drawn icons.
- **Saving:** changes save to localStorage immediately. There is no confirm step.

### Menu stage
`apps/client/menu-scene.ts` became `apps/client/menu-stage.ts`. `MenuStage`, which owns a dressed `Runner` and the gunbot in the menu scene, and blends the camera between the Home framing (pilot left of center, map behind) and the Pilot framing (pilot centered, closer, slightly low angle). It uses the existing menu camera and renderer. Nothing new is simulated.

## Asset pipeline

**Superseded (Dec 9 2026):** the bodies and hair are now VRoid CC0 anime bases built by `scripts/characters/build-anime-pilots.py` (see ASSETS.md); the remodel, head scale and procedural hair described below are gone. **As built before that:** no Blender cosmetics. Body B (`pilot-b.glb`) comes from the Standard pack's Superhero male via `scripts/characters/build-pilot-b.py`; both bodies are remodelled at load. Garments are shells copied from the body's own triangles, skirts and coats are generated rings, hair is procedural locks plus spring chains, and accessories are built from primitives, all in `apps/client/character/outfit/`. Dyes are matte by construction (no emissive on cosmetics), replacing the planned hue-distance validator. The refinement pass (Dec 9 2026) relaxes both bodies' sculpts, slims body B, shrinks hands and feet, and adds `outfit/stance.ts`, a client-only idle poise layer. It also reshapes garments with level hems, drape, relaxation passes and a shoe last (`garmentRecipe` in `outfit/garments.ts`). Items declare fit controls in the catalog, worn items store their steps in `WornItem.fit`, and `styles.ts` gives the randomizer its style kits. The rest of this section is the original plan, kept for when hero assets arrive.

Source files live outside `public/` in `art/characters/` (.blend files plus the source packs). Headless Blender scripts in `scripts/characters/` export runtime glbs to `public/models/cosmetics/`, so every runtime asset can be rebuilt. `ASSETS.md` records every source and every change.

1. **Base bodies.** Start from the Universal Base Characters Teen bodies on the current rig. Check which body types the Standard tier ships; the Source tier is $19.99 if needed. The script scales the head bone, replaces the realistic eye and brow meshes with a face card UV region for the layered face, repaints the body into the base layer, splits the body into the cover regions, and exports body A and body B with an identical skeleton. The current animations already target this rig.
2. **Placeholder parts, made by Claude with scripts.** Procedural Blender scripts can produce usable first-pass items: hair from swept spike curves, shrinkwrapped and solidified tees, hoodies, shorts and socks, hats from primitives, and the bounding volumes. These unblock all the code and let the system be playtested.
3. **Hero parts.** Polished anime hair and clothing need either the user's or an artist's modeling on the same skeleton, or licensed packs refit to it. Quaternius Modular Character Outfits – Fantasy (CC0, same rig) shows how to split the body into parts, but its style is wrong for Bedlock.
4. **Not recommended: VRoid or VRM at runtime.** It looks anime out of the box, but it uses a different humanoid rig, so every animation, the ragdoll, foot plant and wall reach would need retargeting. Its meshes are heavy, and its clothing is mostly painted onto the body rather than separate meshes. It's useful as visual reference only.

## Phases

### Phase 0: style test
- Prove the anime direction on today's model before building any systems. In lookdev, scale the `Head` bone, hide the realistic eyes and brows, and put a drawn anime eye card on the face. Add one scripted spiky hair mesh with the angel-ring highlight.
- Update the `ART_BIBLE.md` Characters section.
- **Exit:** the user approves lookdev captures (front, three-quarter, and in-game distance) of the direction.

### Phase 1: menu shell and stage
- Restyle `menu.css` and restructure `index.html` around the top bar, bottom bar, pages and `MenuStage`.
- The pilot uses the current model. The callsign is stored locally and shown in rosters.
- **Exit:** every existing menu flow still works: solo, practice, multiplayer, invite, ready, results, settings, developer and Escape/Back.

### Phase 2: appearance data and networking
- Build the cosmetics catalog, validation, `randomAppearance`, join options, the `profiles` message and `OpponentView` wiring. The appearance has only the current body and the current hair as items so far.
- **Tests:** validation (unknown ID, wrong slot, out-of-range tint, `occupies` conflict, callsign limits); bot appearance is deterministic per seed and seat; the server broadcasts `profiles` on join and leave; parity hashes are unchanged.

### Phase 3: customizer page
- Slot list, orbit preview, item grid, swatches, thumbnail atlas, randomize and reset.
- Add the lookdev `&outfit=` and `&grid=` parameters.

### Phase 4: anime base bodies and the face system
- Pipeline step 1. The face layer texture, blink, the expression state machine and its event mapping.
- Initial content: 2 bodies, 8 skin tones, 6 eye shapes, 4 brows, 6 marks.
- Titan accent per open question 3.

### Phase 5: hair and spring bones
- The angel-ring hair finish, `springs.ts`, and tucked hair variants.
- Initial content: 8 hairstyles, of which at least 3 have springs (twin tails, ponytail, ahoge).

### Phase 6: clothing, first wave
- Cover regions, `occupies`, hair modes and tint masks.
- Initial content: 2 to 4 items per clothing slot, plus 6 headwear and 4 face accessories, all placeholders from pipeline step 2. Hero items replace them as they arrive.

### Phase 7: Bedlock gear
- Gunbot shells, colors and hats; katana variants and charms; jetpack shells. The jet and sheath anchors are preserved.

### Phase 8: performance and polish
- Merge each pilot's parts if the budget is exceeded, cap spring updates by distance, and profile at the `low` quality tier.
- Compare silhouettes at combat distance against the art bible's readability checks.

## Out of scope
Store, unlocks, currency, accounts, Sidearms-style profile cards and posing, emotes, voice lines, and user-generated content (decals or uploaded images).
