# Bedlock

Bedlock is a third-person movement arena shooter. The current build is a two-minute pilot free-for-all set in an industrial graybox. [nuSPEC.md](nuSPEC.md) defines the upgrade economy and mech finale planned for the full game.

## Launch

Use Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Open the URL Vite prints and select **Play** for a browser-only match against seven bots. **Settings** controls the seed, bot count, difficulty, and solo simulation speed. Press **Esc** to pause and **F3** to restart with the current settings.

- **WASD** to steer, **Space** to jump, and hold **Shift** to boost. Look up for more lift. Running into the labeled launch ramp while boosting carries speed into the air.
- **Left mouse** fires the drone weapon and **right mouse** aims. Press **R** to reload. Walk over a weapon pickup with an empty secondary slot, press **E** to switch slots, and press **G** or **backtick** to drop the secondary. The weapon remains available to other pilots.
- Tap **F** to slash. A slash in the air brakes momentum once per airtime. Hold **F** while airborne to plunge. Press **Tab** for the scoreboard and **C** to swap the camera shoulder.
- Press **H** for movement telemetry, **F2** for bot debug, **M** to show bot routes while debug is active, and **F4** to watch a bot. Use **[** and **]** to cycle pilots.

**Practice** opens the same arena with targets, labeled traversal obstacles, and a reset button. Use the pause menu to choose a secondary. Adjust gravity or thrust under **Settings → Pilot range tuning**. Choose **Training sandbox** in the pause menu for the original range and free loadouts.

## Multiplayer

Run `npm run server` alongside Vite and select **Multiplayer**. Copy the invite and share it with up to seven other people. When everyone in a room of at least two players selects **Ready**, the countdown starts. Select **Enter match** to capture the mouse. After the round, vote for a rematch.

For LAN play, run `npm run dev -- --host` and open the client at the host's LAN address before copying the invite. The browser connects to the same hostname on port `2567`. Both ports must be reachable by the other players.

### Production

```sh
npm run build
SERVE_CLIENT=1 npm run server
```

Open `http://localhost:2567`. To host `dist/` separately, run the game server on a persistent Node host. Set `VITE_BEDLOCK_ENDPOINT` at build time if the game server URL differs from the client hostname on port `2567`. The existing `VITE_SCRIM_ENDPOINT` setting also works. For HTTPS, expose the game endpoint over HTTPS with WebSocket upgrades. The server accepts `HOST` and `PORT` overrides.

## Patron archive

The local Git tag `patron-v0.1` preserves commit `51cc47d` and its original launch and rules documentation. Append `?mode=patron` to the client URL to play Patron or open a scrim using the current build.

## Migration checklist

- [x] P0 · Preserve the Patron baseline, switch the default routes to pilot play, and add a labeled movement and weapon range with tuning controls.
- [x] P1 implementation · Share the rocket controller and drone, sword, and weapon simulation across the local and online FFA. Wire the graybox, bot routing and combat, respawns, HUD, results, practice, and restart.
- [ ] P1 playtest · Tune movement, arena encounter frequency, and weapon handling through repeated human playtests.
- [ ] P2 · Add chips, credits, death purchases, streaks, and supply capsules to the competitive round.
- [ ] P3 · Add mech selection and transformation, boss combat and bot roles, and finale results.
- [ ] P4–P6 · Replace placeholders with licensed assets, balance the complete loop, and verify release readiness.

## Verification

```sh
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

The unit tests cover pilot movement traces and replay, combat and pickup validation, seeded bot rounds, and Patron regressions. The Chromium playtest exercises solo Play, practice, online rounds and rematches at 120 ms simulated RTT, and the archived Patron and scrim routes.

Set `BEDLOCK_PLAYTEST_DIR` to save Chromium screenshots and `BEDLOCK_PLAYTEST_QUALITY=high` to run the browser check on High. In a normal browser, append `?quality=medium` or `?quality=low` to reduce rendering cost.

The arenas use the shared environment kit described in [ENVIRONMENT_STYLE.md](ENVIRONMENT_STYLE.md).
