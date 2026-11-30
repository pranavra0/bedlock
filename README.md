# Bedlock

Protect your Patron, buy equipment, destroy rival Patrons, and become the last player standing.

## Launch

Use Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Open the URL Vite prints and select **Play**. A full match starts immediately against seven bots. Solo and **Practice** run in the browser without a game server.

Use **Settings** to set a seed, bot count from one to seven, difficulty, or match speed. Speed changes take effect when you resume. Press **F3** or select **Restart** to start again with the current settings. Press **Esc** to pause a solo match and open the menu.

Press **F2** to see bot builds, intents, current targets, altitude, and navigation retries. Press **M** with bot debug enabled to see routes on the expanded map. Press **F4** to follow a bot and use **[** and **]** to cycle players. Press **F4** again to return to your player while alive.

## Multiplayer

Run `npm run server` alongside Vite. Select **Multiplayer**, copy the invite, and share it with seven other players. Once all eight players select **Ready**, the eight-second countdown begins. Select **Enter match** to capture the mouse.

For LAN play, run `npm run dev -- --host` and open the client at the host's LAN address before copying the invite. The browser connects to the same hostname on port `2567`. Both ports must be reachable by the other players.

### Production

To serve the built client and game from one process, run these commands and open `http://localhost:2567`.

```sh
npm run build
SERVE_CLIENT=1 npm run server
```

You can also host `dist/` independently and run `npm run server` on a persistent Node host. Set `VITE_BEDLOCK_ENDPOINT` at build time to the public game server URL if it differs from the client hostname on port `2567`. The existing `VITE_SCRIM_ENDPOINT` setting remains supported. For HTTPS hosting, expose the game endpoint over HTTPS with WebSocket upgrades enabled. The game server accepts `HOST` and `PORT` overrides.

## Match rules

- Use the outer streets to reach a neighboring base, the service ramps and tunnels to reach neutral shops, or the roof approaches to contest Essence. Run onto a launch pad to gain height. Hold **Ctrl** or **X** and steer along a tram rail to grind across a gap. Press **Space** to jump off.
- Your Patron pays 2 Souls per second and enables eight-second respawns. Neutral Soul and Essence deposits sit between bases. Two Relics appear in the center at minute four and every minute thereafter. Carried Relics drop on death. Souls, Essence, and equipment carry through a respawn.
- Press **B** or **E** beside your base shop or a neutral shop to shop. Stand by your healing station to recover health after four seconds without taking damage. The base shop and healing station shut down when your Patron falls.
- Patrons have 900 HP and are protected for the first 90 seconds. At 20 minutes, all surviving Patrons fall and the safe zone shrinks toward the center. At 30 minutes, remaining health plus shield decides the win, with kills and then faction order breaking an exact tie.
- Hold **Tab** to inspect every faction's Patron status, kills, deaths, and gear. Press **M** to expand the map. After elimination, use **[** and **]** to switch between surviving players. When all remaining connected players vote for a rematch, a full room counts down again. A room with open seats returns to the lobby.

## Practice and scrims

**Practice** opens the training range. Press **B** anywhere for free loadout changes and practice builds. Use **Reset practice** to reset the arena with your equipped gear. Shoot the stationary target, parry the sparring dummy with **F**, or follow the terraces to fight armed patrols. Tap **Q** for light melee or hold it for a charged strike. Press **H** to inspect speed, stamina, and movement state.

**Scrim** opens the two-player training range. Share the scrim invite and select **Resume**. Both players retain free loadout changes and three-second respawns.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

`npm test` covers the movement controller and authoritative combat, economy, shops, respawns, traversal, victory, and rematches. It runs two complete seeded bot matches with the production match rules and checks an eight-client match at 120 ms simulated RTT.

The Chromium playtest launches a full solo match, exercises debug viewing and restart settings, then verifies practice, scrim, and online multiplayer. The multiplayer test uses shorter timers to exercise sudden death and rematches.

Use `COLYSEUS_LATENCY=120 npm run server` to simulate 120 ms RTT in a manual session. Set `BEDLOCK_PLAYTEST_DIR` to save Chromium screenshots and `BEDLOCK_PLAYTEST_QUALITY=high` to run the browser check on High. In a normal browser, use `?quality=medium` or `?quality=low` to reduce rendering cost.

Both maps use the shared environment kit. Follow [ENVIRONMENT_STYLE.md](ENVIRONMENT_STYLE.md) when extending either map.
