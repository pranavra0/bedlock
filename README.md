# Bedlock

Bedlock is a fast-paced multiplayer game that blends third-person shooting, fluid movement, and deep itemization with a fight for survival. Eight players enter, each with a Patron to protect and a city full of resources to contest. Dash, slide, and wall-jump across rooftops, assemble powerful combinations of weapons and active items, and develop your own playstyle as the match unfolds. Defend your Patron, destroy your rivals', and remember: once your Patron falls, your next death is your last. No teams, no predetermined roles, just eight players and endless ways to play. Be the last one standing.

## Play Vesper Relay

With Node.js 22.12 or later, run `npm install` followed by `npm run dev`. **Enter yard** opens solo practice. For a two-player fight, also run `npm run server` in a second terminal, choose **Online scrim**, and share **Copy invite** with the second player. Both players use **Enter scrim** to capture the mouse. **Tab** shows kills and deaths, and **Esc** opens the menu while the room stays live.

The scrim uses the combat yard with two opposing spawns, three-second respawns, and free loadout changes for playtesting. The default server address uses the client page’s hostname on port `2567`. On a LAN, serve the client with `npm run dev -- --host` and share its LAN address. For separate hosting, set `VITE_SCRIM_ENDPOINT` to the server’s public URL when building the client. Set `COLYSEUS_LATENCY=120` when launching the server to test with 120 ms of simulated round-trip latency.

## Combat yard

Use **B** to open the shop from anywhere. Gear changes are instant, all three currencies are unlimited, and the shop includes a pair of practice builds. Slot selectors bind active items to **1–3**. Pause and select **Reset range** to restore the arena and cooldowns with your current loadout.

Shoot the stationary target from the marked lane, practice blocking the sparring dummy with **F**, or follow the terraces to fight armed patrols. Tap **Q** for light melee or hold it for a charged strike. Press **H** to inspect movement speed and stamina while testing combinations.

`npm test` covers the shared simulation and scrim rules. `npm run build` creates the static client in `dist/`. In a scrim, the server resolves combat and equipment at 60 Hz. The client predicts local movement, replays inputs after each server snapshot, and interpolates the other operator.

For environment assets and lighting, use the [Bedlock environment style guide](ENVIRONMENT_STYLE.md) and check the result in the Vesper Relay combat yard.
