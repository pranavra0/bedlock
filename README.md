
A third-person movement arena shooter inspired by Sidearms.io (RIP)

## Run

Use Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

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

The shared combat world owns the clock, terrain, entity tables and event stream. Pilots, range targets, supply capsules and projectiles are data. Movement, combat, loot and bots run as functions over that data. Weapon, ability and map definitions live in `packages/content`.

`packages/shared/combat/world.ts` runs the fixed-tick combat order for the range, prediction and authoritative matches. It advances targets and movement, captures all melee contacts before resolving them, then resolves casts, weapons and projectiles. `packages/shared/match/world.ts` surrounds that sequence with round transitions, bot input, queued commands, pose history and post-combat match rules.

The Colyseus room and local matches use the same snapshot format. The client restores its pilot from the latest authoritative snapshot and replays unacknowledged commands through the shared combat tick. Local and remote views consume the same pilot presentation state.

`apps/server/parity.test.ts` compares practice and seeded match snapshots and ordered events against checked-in deterministic traces. See [Sluice Grand Failure](docs/sluice-grand-failure.md) for controls, capture workflows and breakable authoring.
