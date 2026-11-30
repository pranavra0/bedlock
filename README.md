# Bedlock

Bedlock is a fast-paced multiplayer game that blends third-person shooting, fluid movement, and deep itemization with a fight for survival. Eight players enter, each with a Patron to protect and a city full of resources to contest. Dash, slide, and wall-jump across rooftops, assemble powerful combinations of weapons and active items, and develop your own playstyle as the match unfolds. Defend your Patron, destroy your rivals', and remember: once your Patron falls, your next death is your last. No teams, no predetermined roles, just eight players and endless ways to play. Be the last one standing.
## Combat yard

Run `npm install` and `npm run dev`, then select **Enter yard**. Use **B** to open the shop from anywhere. Gear changes are instant, all three currencies are unlimited, and the shop includes a pair of practice builds. Slot selectors bind active items to **1–3**. Pause and select **Reset range** to restore the arena and cooldowns with your current loadout.

Shoot the stationary target from the marked lane, practice blocking the sparring dummy with **F**, or follow the terraces to fight armed patrols. Tap **Q** for light melee or hold it for a charged strike. Press **H** to inspect movement speed and stamina while testing combinations.

`npm test` runs the shared simulation tests. `npm run build` creates the static site in `dist/`. The browser and future server can use the same 60 Hz `CombatArena` to resolve input, purchases, and effects. The browser owns rendering, audio, and input collection.

For environment assets and lighting, use the [Bedlock environment style guide](ENVIRONMENT_STYLE.md) and check the result in the Vesper Relay combat yard.
