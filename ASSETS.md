# Bedlock asset manifest

All runtime 3D models and sound samples are from free editions under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). CC0 permits redistribution of these files and their derivatives. The game ships only the files it loads, plus George for the mech milestone. All 3D models came from Quaternius and the sound effects came from Kenney.

| Runtime files | Source and changes |
| --- | --- |
| `public/models/pilot.glb`, `hair.glb` | **Superhero_Female_FullBody** and **Hair_SimpleParted**, Universal Base Characters Standard. The character uses its original base appearance. Hair is darkened and attached to the head bone. [Universal Base Characters](https://quaternius.com/packs/universalbasecharacters.html) |
| Animations embedded in `pilot.glb` | Universal Animation Library Standard supplies idle, jog, jump, fall, land, hit, death and an alternate sword slash. Library 2 Standard supplies the boost pose, slash and dive pose. All 65 source bones mapped to the base pilot's matching hierarchy. Conversion applies local bind-pose offsets, retains pilot bone lengths, keeps bounded pelvis motion and removes root and scale tracks. [Library 1](https://quaternius.itch.io/universal-animation-library) · [Library 2](https://quaternius.itch.io/universal-animation-library-2) |
| `drone.glb`, `rifle.glb`, `precision.glb`, `capsule.glb`, `health.glb`, `credits.glb` | **Enemy_EyeDrone**, **Gun_Rifle**, **Gun_Sniper**, **Prop_Barrel2_Closed**, **Prop_HealthPack** and **Prop_KeyCard** from Sci-Fi Essentials Kit Standard. The conversion embeds and downsizes color atlases for toon shading. Bedlock normalizes the weapon anchors and scales the capsule to the combat volume. [Sci-Fi Essentials Kit](https://quaternius.itch.io/sci-fi-essentials-kit) |
| `launcher.glb` | **Turret_Cannon** from Cyberpunk Game Kit. The game uses the cannon's top as the drone gun and field pickup. The source **Character** GLB was also acquired and inspected. Its skeleton is separate from the Universal Animation rigs, so the shipped pilot uses the compatible Universal Base Characters rig. [Cyberpunk Game Kit](https://quaternius.com/packs/cyberpunkgamekit.html) |
| `smg.glb`, `shotgun.glb` | **P90** and **Shotgun** from Animated Guns Pack. Bedlock uses their geometry and normalizes the muzzle anchor. [Animated Guns Pack](https://quaternius.com/packs/animatedguns.html) |
| `katana.glb` | **Katana** from Animated Knight Pack, mounted on the pilot's right hand during attacks and on the back otherwise. [Animated Knight Pack](https://quaternius.com/packs/knightcharacter.html) |
| `support.glb` | **Column_MetalSupport** from Modular Sci-Fi MegaKit Standard. Bedlock instances it along the bridge and retaining structure. [Modular Sci-Fi MegaKit](https://quaternius.itch.io/modular-sci-fi-megakit) |
| `mech-george.glb` | **George**, Flat Colors edition. Competitive and practice clients fit the rig to the mech profile and play the included `Idle`, `Walk`, `Run`, `Shoot`, `Punch`, `Kick`, `HitRecieve_1`, and `Death` clips. The asset contains 20 clips; presentation uses those exact embedded names. [Animated Mech Pack](https://quaternius.com/packs/animatedmech) |
| `public/sfx/*.ogg` | Sci-Fi Sounds 1.0. Bedlock renames the selected samples for weapon, movement, pickup and match cues. The exact source filenames are in the preparation script. [Kenney Sci-Fi Sounds](https://kenney.nl/assets/sci-fi-sounds) |

## Rebuild the assets

The game runs from the checked-in files. Regenerate them with Python 3, NumPy and Pillow and an input folder containing the sources below. Open the itch.io pages, select **Download Now**, then **No thanks, just take me to the downloads** and download the file marked **Standard**.

| Download | Local input name |
| --- | --- |
| Universal Base Characters Standard | `base.zip` |
| Universal Animation Library Standard | `ual.zip` |
| Universal Animation Library 2 Standard | `ual2.zip` |
| Sci-Fi Essentials Kit Standard | `sci.zip` |
| Modular SciFi MegaKit Standard | `env.zip` |
| Kenney Sci-Fi Sounds, **Download → Continue without donating** | `audio.zip` |
| [Animated Guns Pack P90 GLB](https://huggingface.co/datasets/codepawl/quaternius-glb/resolve/main/engine/animatedguns__P90/animatedguns__P90.glb) | `smg-source.glb` |
| [Animated Guns Pack Shotgun GLB](https://huggingface.co/datasets/codepawl/quaternius-glb/resolve/main/engine/animatedguns__Shotgun/animatedguns__Shotgun.glb) | `shotgun-source.glb` |
| [Animated Knight Pack Katana GLB](https://huggingface.co/datasets/codepawl/quaternius-glb/resolve/main/engine/knightcharacter__Katana/knightcharacter__Katana.glb) | `katana-source.glb` |
| [Cyberpunk Game Kit Turret Cannon GLB](https://huggingface.co/datasets/codepawl/quaternius-glb/resolve/main/engine/cyberpunkgamekit__Turret_Cannon/cyberpunkgamekit__Turret_Cannon.glb) | `launcher-source.glb` |
| [Animated Mech Pack George GLB](https://huggingface.co/datasets/codepawl/quaternius-glb/resolve/main/engine/animatedmech__George/animatedmech__George.glb) | `mech-mirror.glb` |

The linked GLBs are public CC0 conversions. The official Cyberpunk pack links to a Google Drive folder whose file downloads returned **Quota exceeded**. To acquire those originals once downloads resume, select **Download** on the author page and choose `Character/Character.gltf` and `Enemies/Turret_Cannon.gltf`. Select **Download** on the Animated Mech Pack page and choose `Flat Colors/glTF/George.gltf` for the original. The reviewed [Cyberpunk character GLB](https://huggingface.co/datasets/codepawl/quaternius-glb/resolve/main/engine/cyberpunkgamekit__Character/cyberpunkgamekit__Character.glb) is available from the same converter.

```sh
python3 scripts/prepare-assets.py /path/to/downloads public/models
```
