# Bedlock

Eight players enter Vesper Relay, each with a Patron to protect and a city full of resources to contest. Dash, slide, and wall-jump across rooftops, assemble a build, and destroy your rivals' Patrons. Once your Patron falls, your next death is your last. The last surviving player wins.

## Launch

With Node.js 22.12 or later, install dependencies and start the game server and Vite in separate terminals.

```sh
npm ci
npm run server
```

```sh
npm run dev
```

Open the URL Vite prints. Choose **Vesper Relay · 8 players**, use **Copy invite**, and send the link to the other seven players. Each player joins the room and selects **Ready**. An eight-second countdown starts once all eight seats are ready. Select **Enter district** to capture the mouse.

For LAN play, run `npm run dev -- --host` and open the client at the host's LAN address before copying the invite. The browser connects to the same hostname on port `2567`. Both ports must be reachable by the other players.

### Production

To serve the built client and game from one process, run these commands and open `http://localhost:2567`.

```sh
npm run build
SERVE_CLIENT=1 npm run server
```

You can also host `dist/` independently and run `npm run server` on a persistent Node host. Set `VITE_BEDLOCK_ENDPOINT` at build time to the public game server URL if it differs from the client hostname on port `2567`. The existing `VITE_SCRIM_ENDPOINT` setting remains supported. For HTTPS hosting, expose the game endpoint over HTTPS with WebSocket upgrades enabled. The game server accepts `HOST` and `PORT` overrides.

## Play Vesper Relay

- Use the outer streets to reach a neighboring base, the service ramps and tunnels to reach neutral Exchanges, or the roof approaches to contest Essence. Run onto a launch pad to gain height. Hold **Ctrl** or **X** and steer along a tram rail to grind across a gap. Press **Space** to jump off.
- Your Patron pays 2 Souls per second and enables eight-second respawns. Neutral Soul and Essence deposits sit between bases. Two Relics appear in the central Exchange at minute four and every minute thereafter. Carried Relics drop on death. Souls, Essence, and equipment carry through a respawn.
- Press **B** or **E** beside your Armory or a neutral Exchange to shop. Stand by your Restore station to recover health after four seconds without taking damage. The Armory and Restore station shut down when your Patron falls.
- Patrons have 900 HP and are protected for the first 90 seconds. At 20 minutes, all surviving Patrons fall and the safe zone shrinks toward the center. At 30 minutes, remaining health plus shield decides the win, with kills and then faction order breaking an exact tie.
- Hold **Tab** to inspect every faction's Patron status, kills, deaths, and gear. Press **M** to expand the map. After elimination, use **[** and **]** to switch between surviving players. When all remaining connected players vote for a rematch, a full room counts down again. A room with open seats returns to the lobby.

## Practice and scrims

**Enter yard** opens Lambda solo practice. Press **B** anywhere for free loadout changes and practice builds. Use **Reset range** to reset the arena with your equipped gear. Shoot the stationary target, parry the sparring dummy with **F**, or follow the terraces to fight armed patrols. Tap **Q** for light melee or hold it for a charged strike. Press **H** to inspect speed, stamina, and movement state.

**Online scrim** opens the original two-player Lambda yard. Share the scrim invite and select **Enter scrim**. Both players retain free loadout changes and three-second respawns.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

`npm test` covers authoritative combat, all three currencies, shop restrictions, respawns, repairs, elimination, city traversal, and victory. It includes a round won by breaking all seven enemy Patrons and an eight-client Colyseus round at 120 ms simulated RTT. The Chromium playtest runs solo practice, a scrim, and a match with one browser player and seven automated clients. The network and browser suites shorten match timers to exercise sudden death and rematches. Live matches use the production timers above.

Use `COLYSEUS_LATENCY=120 npm run server` to simulate 120 ms RTT in a manual session. Set `BEDLOCK_PLAYTEST_DIR` to save Chromium screenshots and `BEDLOCK_PLAYTEST_QUALITY=high` to run the browser check on High. In a normal browser, use `?quality=medium` or `?quality=low` to reduce rendering cost.

The city uses the same materials, lighting, and environment kit as Lambda. Follow [ENVIRONMENT_STYLE.md](ENVIRONMENT_STYLE.md) when extending either map.
