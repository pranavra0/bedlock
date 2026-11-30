# Bedlock asset manifest

Runtime models and sound samples use [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The models are from Quaternius and Kenney. The sound samples are from Kenney.

| Runtime files | Source and changes |
| --- | --- |
| `public/models/pilot.glb` | **Female_Ranger** from Modular Character Outfits – Fantasy Standard, with pauldrons, hood and second belt omitted. In Blender, the outfit was fitted to the existing Universal rig and combined with the head, eyes and eyebrows from **Superhero_Female_FullBody**. The runtime file retains the authored clothing geometry and color atlas and omits unused PBR textures. [Modular Character Outfits](https://quaternius.com/packs/modularcharacteroutfitsfantasy.html) · [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html) |
| `hair.glb` | **Hair_Buns**, Universal Base Characters Standard. Tinted burgundy and attached to the pilot head bone. [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html) |
| Animations embedded in `pilot.glb` | Universal Animation Library Standard supplies idle, jog, jump, fall, land, hit, death and an alternate sword slash. Library 2 Standard supplies the boost pose, slash and dive pose. All 65 source bones mapped to the base pilot's matching hierarchy. Conversion applies local bind-pose offsets, retains pilot bone lengths, keeps bounded pelvis motion and removes root and scale tracks. [Library 1](https://quaternius.itch.io/universal-animation-library) · [Library 2](https://quaternius.itch.io/universal-animation-library-2) |
| `drone.glb`, `rifle.glb`, `precision.glb`, `capsule.glb`, `health.glb`, `credits.glb` | **Enemy_EyeDrone**, **Gun_Rifle**, **Gun_Sniper**, **Prop_Barrel2_Closed**, **Prop_HealthPack** and **Prop_KeyCard** from Sci-Fi Essentials Kit Standard. The conversion embeds and downsizes color atlases for toon shading. Bedlock normalizes the weapon anchors and scales the capsule to the combat volume. [Sci-Fi Essentials Kit](https://quaternius.itch.io/sci-fi-essentials-kit) |
| `launcher.glb` | **Turret_Cannon** from Cyberpunk Game Kit. The game uses the cannon top as the drone gun and field pickup. [Cyberpunk Game Kit](https://quaternius.com/packs/cyberpunkgamekit.html) |
| `smg.glb`, `shotgun.glb` | **P90** and **Shotgun** from Animated Guns Pack. Bedlock uses their geometry and normalizes the muzzle anchor. [Animated Guns Pack](https://quaternius.com/packs/animatedguns.html) |
| `katana.glb` | **Katana** from Animated Knight Pack, mounted on the pilot's right hand during attacks and on the back otherwise. [Animated Knight Pack](https://quaternius.com/packs/knightcharacter.html) |
| `support.glb` | **Column_MetalSupport** from Modular Sci-Fi MegaKit Standard. Instanced as bridge brackets. [Modular Sci-Fi MegaKit](https://quaternius.itch.io/modular-sci-fi-megakit) |
| `chimney.glb`, `switchhouse.glb` | **chimney-large** and **building-h** from City Kit (Industrial) 2.0. Embedded the shared color atlas. Instanced beyond the yard as part of the basin and pump complex. [Kenney City Kit (Industrial)](https://kenney.nl/assets/city-kit-industrial) |
| `mech-george.glb` | **George**, Flat Colors edition. Competitive and practice clients fit the rig to the mech profile and play the included `Idle`, `Walk`, `Run`, `Shoot`, `Punch`, `Kick`, `HitRecieve_1`, and `Death` clips. The asset contains 20 clips; presentation uses those exact embedded names. [Animated Mech Pack](https://quaternius.com/packs/animatedmech) |
| `public/sfx/*.ogg` | Sci-Fi Sounds 1.0, renamed as listed below. [Kenney Sci-Fi Sounds](https://kenney.nl/assets/sci-fi-sounds) |
The audio table uses source filenames without the `.ogg` extension.

| Runtime cue | Original | Runtime cue | Original |
| --- | --- | --- | --- |
| rifle | laserSmall_001 | smg | laserRetro_001 |
| shotgun | laserLarge_002 | precision | laserLarge_003 |
| launcher | laserRetro_004 | reload | impactMetal_003 |
| footstep | impactMetal_001 | land | impactMetal_004 |
| boost | thrusterFire_001 | boost-loop | spaceEngineSmall_001 |
| sword | thrusterFire_003 | impact | explosionCrunch_001 |
| pickup | computerNoise_001 | supply | doorOpen_002 |
| bounty | computerNoise_003 | selection | forceField_004 |
