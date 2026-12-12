# Bedlock

An over-the-top anime movement shooter. Build a rig during a City Trial–style scramble, then take it into a final.

## Run

Use Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

## World editor

Open `http://localhost:5173/?editor&map=paradiso` while Vite is running. See [World editor](docs/world-editor.md) for controls, collision and terrain editing, playtesting, and saving maps to Git.

## Multiplayer

Run `npm run server` alongside Vite. Select **Multiplayer**, share the invite, and have at least two pilots select **Ready**, then select **Enter match**. Vote for a rematch at the results screen.

For LAN play, run `npm run dev -- --host` and share the invite from the host's LAN address. Peers need access to Vite and server port `2567`.

```sh
npm run build
SERVE_CLIENT=1 npm run server
```

This serves the client and game at `http://localhost:2567`. For a separately hosted client, set `VITE_BEDLOCK_ENDPOINT` at build time if needed. HTTPS clients need a secure WebSocket endpoint. The server accepts `HOST` and `PORT` overrides.

## Tests

```sh
npm test
npm run build
npx playwright install --with-deps chromium
npm run test:browser
```

Browser-test options: `BEDLOCK_PLAYTEST_DIR` (screenshots), `BEDLOCK_PLAYTEST_VIDEO` (recording), `BEDLOCK_PLAYTEST_RTT` (latency), `BEDLOCK_PLAYTEST_QUALITY` (render tier), `BEDLOCK_PLAYTEST_WIDTH` (viewport width), and `BEDLOCK_CHROMIUM` (browser executable).

## Simulation

Bedlock uses a world-owned ECS and a fixed 60 Hz tick for practice, local matches, authoritative multiplayer, and client prediction. Compose gameplay from typed capabilities and keep weapon, ability, and map definitions in `packages/content`.

See [Gameplay simulation](docs/gameplay-simulation.md) for the tick schedule, content authoring, and snapshot rules. See [Art direction](ART_BIBLE.md) for the visual style and [asset credits](ASSETS.md) for sources.
