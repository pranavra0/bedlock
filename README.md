# Bedlock

Bedlock is a third-person movement arena shooter inspired by SideArms.io. Eight pilots compete for upgrade chips in a four-minute free-for-all. The pilot holding the most chips at the end earns the mech slot. Ties go to kills, fewest deaths, then seeded seat order. The winner transforms into a giant mech for a two-minute boss battle against the other pilots; pilots respawn and retain their chips and weapons, and the mech wins by surviving the timer.

## Launch

Use Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Open the Vite URL and select **Play** to compete against seven bots in the browser. **Mech battle** starts an immediate practice fight; choose whether to control the mech or assault it as a pilot. **Settings** controls the seed, bot count, difficulty, and solo simulation speed. **Esc** pauses solo and opens the menu online. **F3** restarts solo.

- **WASD** steers, **Space** jumps, and **Shift** boosts. Look up for more lift. Boost uphill on the pale-edged ramps to carry speed off the lip.
- **Left mouse** fires the gunbot weapon and **right mouse** aims. **R** reloads, **E** switches slots, and **G** or **backtick** drops the secondary.
- Tap **F** to slash. Aerial slashes soften momentum once per airtime. Hold **F** to charge a directional heavy melee lunge, on the ground or in the air.
- Press **Q** to parry frontal sword strikes on the ground or in the air. A parried light slash launches the attacker. A parried heavy staggers them. Missing a parry briefly delays your attacks.
- Hold **1–4** to preview an ability and release to cast. **X** cancels the preview. Settings let you rebind parry and cancel, or select instant cast or press twice per slot.
- Pilots start with Kickback and Meteor. Solo settings offer Kickback and Mirror as a comparison. Mirror reflects traveling shots, including launcher rockets and mech volleys. Knockdown marks an exposed pilot for a short countdown before forcing them down. Breaking line of sight cancels the mark.
- With Meteor, aim shallow to cover ground or down for a steep slam. Steer with **WASD** after release and hold **Space** to rebound on impact. A longer vertical drop deals more damage.
- Practice includes stationary, crossing, cover-edge, and aerial drills. Bounce Pad and Bank Shot are available in Practice. Solo settings can add both to the loot pool and enable experimental wall rebounds. Press **H** for movement and cast telemetry.
- Destroy supply capsules to release chips, credit or health pickups, an ability, and occasional secondary weapons. Walk over pickups to fill empty slots. With a full ability loadout, hold **V** and press the number of the slot to replace beside the pickup. Drop your secondary to take a different gun.
- Each chip adds 10 HP. Death drops one-third of held chips rounded up and awards 25 credits. Kills and ending streaks award additional credits. During the respawn timer, use **1–4** for secondary purchases or press **Esc** to release the mouse and browse guns and abilities in the shop.
- **Tab** shows chips, kills, deaths, and public bounties. **C** swaps shoulders and **H** opens movement telemetry. In solo, **F2** toggles bot debug, **M** shows routes while debug is active, and **F4** watches a bot. Use **[** and **]** to switch the watched pilot.
- As the mech, **LMB** fires the heavy automatic cannon, **RMB** marks and launches an explosive volley, **F** telegraphs a close shockwave, and **Shift** performs a heavy directional boost. Both sides see the boss health and phase timer.

**Practice** uses Sluice with stationary and moving targets, free secondary and ability selection, and a reset button. Look under **Settings → Pilot range tuning** for gravity and thrust. **Mech battle** exercises both asymmetric roles immediately against the same authoritative bot rules used in a match.

## Sluice

The spillway leads under the transfer bridge, with banks back up to both side aprons. The west and east ramps climb to the bridge and have room for the mech to turn. From the south apron, follow the painted lane onto the broken chute. Build speed uphill, then release boost near the lip to land on the sloped catch deck or farther up on the bridge. The northern filter gallery provides a lower route to the bridge, and the oxide intake gantry marks the high platform in the northeast.

## Multiplayer

Run `npm run server` alongside Vite and select **Multiplayer**. Copy the invite to share with up to seven other people. When everyone in a room of at least two pilots selects **Ready**, select **Enter match** to capture the mouse. At the results screen, vote for a rematch. Each pilot's credits remain private.

For LAN play, run `npm run dev -- --host` and open the Vite URL using the host's LAN address before copying the invite. Peers need access to the client port and the game server on port `2567`.

```sh
npm run build
SERVE_CLIENT=1 npm run server
```

This serves the built client and the game endpoint at `http://localhost:2567`. To host `dist/` separately, set `VITE_BEDLOCK_ENDPOINT` at build time if the server URL differs from the client hostname on port `2567`. Use HTTPS and WebSocket upgrades for an HTTPS client. The server accepts `HOST` and `PORT` overrides.

## Migration checklist

- [x] P0 · Pilot entry points and range. The previous game is archived in Git history.
- [x] P1 · Shared rocket movement, drone aiming, sword and weapon combat, bot routes, and multiplayer prediction and reconciliation.
- [x] P2 · Four-minute chip ranking, health scaling and death drops, private credits, streaks, bounties, death shop, destructible capsules, bot progression and mech candidate selection.
- [x] P3 · Playable mech finale, cooperative pilot team, boss AI, results/rematch, and immediate practice for both roles.
- [x] Early P4 · Licensed pilots, swords, gunbots, secondary models, terrain modules and positional audio. In-place clips and effects run on one shared pilot presentation.
- [x] P4 · Two-tone lighting, illustrated industrial basin, licensed pilot separates, and multi-tick melee.
- [ ] P5–P6 · Broader balance playtests, hardware profiling, and release readiness.

[Game specification](nuSPEC.md) · [Art bible](ART_BIBLE.md) · [Environment style](ENVIRONMENT_STYLE.md) · [Asset manifest](ASSETS.md)

## Look development

Open `/?lookdev=character` to orbit and zoom the gameplay pilot. The camera and animation selectors cover turnarounds, gameplay distance, and aerial motions. Pause or replay an animation while adjusting the key and rim lights, shadow bands, specular intensity, and outline width. Use Production, Soft fill, and Hard key to compare from the same angle. [Character screenshots and treatment comparison](docs/character-lookdev/README.md)

On the Vite development server, open `?lookdev=ground&quality=medium` for the fixed ground camera in the seeded pilot-side practice battle. Use `ramp`, `high`, `down` (overhead), or `mech` for the other fixed cameras. Add `&light=soft` to compare a lower-contrast treatment or `&graybox` to inspect the shared solids. Open `?graybox` by itself to play with the graybox treatment.

## Verification

```sh
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:browser
```

Vitest covers fixed-tick movement, replay, combat, progression races, seeded bot competition, transformation, boss damage rules, timeout, destruction, disconnect takeover, respawns, and rematch cleanup. Chromium exercises offline FFA-to-boss results, both immediate practice roles, the pilot range, and an eight-client online round at 120 ms simulated RTT with a rematch. It also reports render frame times and WebGL draw calls.

Set `BEDLOCK_PLAYTEST_DIR` to save screenshots, `BEDLOCK_PLAYTEST_VIDEO` to save a recording, and `BEDLOCK_PLAYTEST_QUALITY` to choose a render tier. Append `?quality=medium` or `?quality=low` in a normal browser to reduce rendering cost.
