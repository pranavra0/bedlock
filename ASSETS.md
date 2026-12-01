# Bedlock asset manifest

Quaternius and Kenney assets use [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/).

| Runtime files | Source and changes |
| --- | --- |
| `public/models/pilot.glb`, `hair.glb` | **Superhero_Female_FullBody** and **Hair_SimpleParted** from Quaternius Universal Base Characters Standard. The character uses its default appearance and the separately darkened hair. The runtime attaches the hair to the head, mounts the katana to the hand or upper spine and anchors the boost exhaust to the feet. [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html) |
| Pilot animation | Quaternius Universal Animation Library Standard supplies the idle, jog, jump, airborne loop, land, hit, knockout and alternate sword slash. Library 2 Standard supplies the sword slash and dive. The clips are retargeted to the Universal Base Characters rig. The runtime strips pelvis translation and rotation from the ordinary jump and airborne loop so physics controls position and procedural lean controls body angle. [Library 1](https://quaternius.itch.io/universal-animation-library) · [Library 2](https://quaternius.itch.io/universal-animation-library-2) |
| `drone.glb`, `rifle.glb`, `precision.glb`, `capsule.glb`, `health.glb`, `credits.glb` | **Enemy_EyeDrone**, **Gun_Rifle**, **Gun_Sniper**, **Prop_Barrel2_Closed**, **Prop_HealthPack** and **Prop_KeyCard** from Sci-Fi Essentials Kit Standard. The conversion embeds and downsizes color atlases for toon shading. Bedlock normalizes the weapon anchors and scales the capsule to the combat volume. [Sci-Fi Essentials Kit](https://quaternius.itch.io/sci-fi-essentials-kit) |
| `launcher.glb` | **Turret_Cannon** from Cyberpunk Game Kit. The game uses the cannon top as the drone gun and field pickup. [Cyberpunk Game Kit](https://quaternius.com/packs/cyberpunkgamekit.html) |
| `smg.glb`, `shotgun.glb` | **P90** and **Shotgun** from Animated Guns Pack. Bedlock uses their geometry and normalizes the muzzle anchor. [Animated Guns Pack](https://quaternius.com/packs/animatedguns.html) |
| `katana.glb` | **Katana** from Animated Knight Pack, mounted on the pilot's right hand during attacks and on the back otherwise. [Animated Knight Pack](https://quaternius.com/packs/knightcharacter.html) |
| `support.glb` | **Column_MetalSupport** from Modular Sci-Fi MegaKit Standard. Instanced as bridge brackets. [Modular Sci-Fi MegaKit](https://quaternius.itch.io/modular-sci-fi-megakit) |
| `supply-dropship.glb` | **Sci-Fi Dropship** by tevy, v1 LOD1 (CC0 1.0). Bedlock baked matte slate, weathered metal and oxide colors into the vertices, removed the deployed landing gear and troop seating, and batched the airframe and lights using a rigid rig for the four engines and rear ramp. The client animates the rig, cargo and exhaust using the match's release timing. [Dropship source and license](https://tevy.dev/models/scifi-dropship) |
| `chimney.glb`, `switchhouse.glb` | **chimney-large** and **building-h** from City Kit (Industrial) 2.0. Embedded the shared color atlas. Instanced beyond the yard as part of the basin and pump complex. [Kenney City Kit (Industrial)](https://kenney.nl/assets/city-kit-industrial) |
| `public/environment/sluice-lock.glb` | Original Bedlock spillgate, hoist housings and ruined crane. Built in Blender with [build-sluice-lock.py](scripts/build-sluice-lock.py) and exported as six material meshes for real-time cel shading. |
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

## Retired pilot assets

An earlier pilot variant used **Female_Ranger** from Quaternius Modular Character Outfits – Fantasy Standard, with the head, eyes and eyebrows from **Superhero_Female_FullBody** and the separate **Hair_Buns** model from Universal Base Characters Standard. These assets were CC0 1.0. [Modular Character Outfits](https://quaternius.com/packs/modularcharacteroutfitsfantasy.html) · [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html)
