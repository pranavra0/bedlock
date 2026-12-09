# Bedlock asset manifest

Quaternius and Kenney assets use [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/).

| Runtime files | Source and changes |
| --- | --- |
| `public/models/pilot.glb`, `pilot-b.glb` | **Superhero_Female_FullBody** (body A) and **Superhero_Male_FullBody** (body B) from Quaternius Universal Base Characters Standard. `pilot-b.glb` is built by `scripts/characters/build-pilot-b.py` (Blender, headless): it renames the meshes, wires the colour texture straight into Base Color (the source routes it through a vertex-colour mix the exporter drops), shrinks textures and exports without animation; clips come from `pilot.glb` because the skeletons share bone names. At load the client remodels both bodies in bind space (`apps/client/character/outfit/anatomy.ts`): the head is reshaped into an anime head, limbs and waist slim toward their bone axes and body A's chest swells. Hair, faces, garments and accessories are generated in code (`apps/client/character/outfit/`), not loaded. The runtime mounts the katana to the hand or upper spine and anchors the boost exhaust to the feet. [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html) |
| Pilot animation | Quaternius Universal Animation Library Standard supplies the idle, jog, jump, airborne loop, land, hit, knockout and alternate sword slash. Library 2 Standard supplies the sword slash and dive. Library 2 Standard also supplies `Slide_Start`, `Slide_Loop` and `Slide_Exit`, and Library 1 Standard supplies `Crouch_Idle_Loop` and `Crouch_Fwd_Loop`. They were merged into `pilot.glb` by copying the animation channels onto the matching bones (the skeletons share node names), and the slide intro plays at 0.36 s. `Slide_Exit` and the crouch clips are in the file but not yet used. Wall contact and the wall-jump push-off are procedural lean in `Runner`, driven by the `wall` and `wallKick` presentation fields. The clips are retargeted to the Universal Base Characters rig. The runtime strips pelvis translation and rotation from the ordinary jump and airborne loop so physics controls position and procedural lean controls body angle. [Library 1](https://quaternius.itch.io/universal-animation-library) · [Library 2](https://quaternius.itch.io/universal-animation-library-2) |
| `drone.glb`, `rifle.glb`, `precision.glb`, `capsule.glb`, `health.glb`, `credits.glb` | **Enemy_EyeDrone**, **Gun_Rifle**, **Gun_Sniper**, **Prop_Barrel2_Closed**, **Prop_HealthPack** and **Prop_KeyCard** from Sci-Fi Essentials Kit Standard. The conversion embeds and downsizes color atlases for toon shading. Bedlock normalizes the weapon anchors and scales the capsule to the combat volume. [Sci-Fi Essentials Kit](https://quaternius.itch.io/sci-fi-essentials-kit) |
| `launcher.glb` | **Turret_Cannon** from Cyberpunk Game Kit. The game uses the cannon top as the drone gun and field pickup. [Cyberpunk Game Kit](https://quaternius.com/packs/cyberpunkgamekit.html) |
| `smg.glb`, `shotgun.glb` | **P90** and **Shotgun** from Animated Guns Pack. Bedlock uses their geometry and normalizes the muzzle anchor. [Animated Guns Pack](https://quaternius.com/packs/animatedguns.html) |
| `katana.glb` | **Katana** from Animated Knight Pack, mounted on the pilot's right hand during attacks and on the back otherwise. [Animated Knight Pack](https://quaternius.com/packs/knightcharacter.html) |
| `support.glb` | **Column_MetalSupport** from Modular Sci-Fi MegaKit Standard. Instanced as bridge brackets. [Modular Sci-Fi MegaKit](https://quaternius.itch.io/modular-sci-fi-megakit) |
| `supply-dropship.glb` | **Sci-Fi Dropship** by tevy, v1 LOD1 (CC0 1.0). Bedlock baked matte slate, weathered metal and oxide colors into the vertices, removed the deployed landing gear and troop seating, and batched the airframe and lights using a rigid rig for the four engines and rear ramp. The client animates the rig, cargo and exhaust using the match's release timing. [Dropship source and license](https://tevy.dev/models/scifi-dropship) |
| `chimney.glb`, `switchhouse.glb` | **chimney-large** and **building-h** from City Kit (Industrial) 2.0. Embedded the shared color atlas. Instanced beyond the yard as part of the basin and pump complex. [Kenney City Kit (Industrial)](https://kenney.nl/assets/city-kit-industrial) |
| `public/textures/dodgeball.webp` | Original Bedlock dodgeball texture. Baked from the game's procedural red rubber, grooves, and lettering. |
| `public/sfx/rifle.ogg`, `smg.ogg`, `shotgun.ogg`, `precision.ogg`, `launcher.ogg` | Gunshots from The Free Firearm Sound Library (CC0), "Prepared SFX Library": `rifle` is the 1911 near shot (A_42P), `smg` the Carl Gustav M45 near shot (G_31P), `shotgun` the Benelli Nova near shot (O_21P), `precision` the Mosin Nagant near shot (M_21P), and `launcher` the Winchester Model 12 near shot (K_22P) slowed to 0.6× and lowpassed. Each is trimmed from its onset, summed to mono, EQed (chest boost, mud cut, bite), tanh-saturated, mixed with a synthesized pitch-dropping kick, compressed, faded short and limited. The client adds a distant report at range (`apps/client/reward-audio.ts`). [Library](https://opengameart.org/content/the-free-firearm-sound-library) |
| `public/sfx/footstep*.ogg`, `land.ogg` | Fantozzi's Footsteps (Grass/Sand & Stone) (CC0): `footstep`, `footstep-2`, `footstep-3` and `footstep-4` are SandL1, SandR1, SandL2 and SandR3, trimmed, mono, peak-normalized. `land` layers SandL1 and SandR2, slowed to 0.78×. [Footsteps](https://opengameart.org/content/fantozzis-footsteps-grasssand-stone) |
| Other `public/sfx/*.ogg` | Sci-Fi Sounds 1.0, renamed as listed below. [Kenney Sci-Fi Sounds](https://kenney.nl/assets/sci-fi-sounds) |

Titan uses the shared pilot rig, outfit and katana at 6.4 units standing height. The former robot model and its animation path were removed.

The audio table uses source filenames without the `.ogg` extension.

| Runtime cue | Original | Runtime cue | Original |
| --- | --- | --- | --- |
| reload | impactMetal_003 | sword | thrusterFire_003 |
| impact | explosionCrunch_001 | supply | doorOpen_002 |
| pickup | computerNoise_001 | bounty | computerNoise_003 |
| selection | forceField_004 | | |

`pickup`, `bounty` and `selection` are no longer played: pickups, bounties and rewards are synthesized in `apps/client/reward-audio.ts` and `audio.ts`.
