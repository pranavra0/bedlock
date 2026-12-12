# World editor

Run `npm run dev` and open [Paradiso in the editor](http://localhost:5173/?editor&map=paradiso).

- Hold **right mouse** and use **WASD** to fly, **Q/E** to descend or ascend, **Shift** to speed up, and the wheel to adjust speed. Release right mouse to edit.
- Select an object in the scene or hierarchy. **F** frames it. **W/E/R** switch between move, rotate, and scale. Use the gizmo, numeric inspector, or **Snap**.
- **Ctrl/Cmd D** duplicates, **Delete** removes the object and its colliders, and **Ctrl/Cmd Z** undoes. Use **Ctrl/Cmd Shift Z** or **Ctrl/Cmd Y** to redo. Hierarchy visibility affects the editor view only.

## Geometry and collision

- **Collisions** shows overlays and **Collision only** hides visuals. Choose a collider in the inspector's **Edit** dropdown to transform it independently or choose **Object** to move the whole assembly. **Add collision** copies primitive geometry or creates a box for a model. **Match visual** replaces the selected collider. New scenery models start without collision.
- **Terrain** brushes edit the shared walkable surface, including draped ground sheets over tunnels. Flatten samples the first click, and **Shift** temporarily lowers. Settled roads follow the surface while closed-room roofs stay separate. Heightfields support translation and positive scaling.
- Use **Edit path points** on roads, pipes, and rails. **Smooth path** preserves endpoints. **Join nearest endpoint** aligns compatible ends within 30 units. Beveling and mesh smoothing update colliders with **Follow visual geometry** enabled.

Press **F5** or **Play here** from clear space to test the current unsaved map locally with game controls and fresh colliders. **Esc** returns to editing at the pilot's current location.

## Saving changes

**Save map** (**Ctrl/Cmd S**) writes [paradiso.json](../packages/content/maps/edits/paradiso.json) through the local Vite server. Commit the JSON, reload clients, and restart the game server. Rebuild deployed clients and servers together.

The saved document owns geometry, colliders, scenery, and traversal. The generator still supplies rules, spawns, loot, event sites, bounds, and bot routes. Edit those in content when a layout change calls for it. Treat changes to generated geometry as explicit migrations into the saved document. Running `captureParadiso` on its own does not merge edits.

**Recover draft** opens the browser's unsaved draft. If the disk revision has changed, export your work and reload before resolving the conflict. **Import** replaces the working document as one undoable operation. Static previews support import and export. Disk saving requires the dev server.

## Extending the editor

[World document](../packages/content/maps/world-document.ts) defines the shared format and builds simulation solids and traversal data. To expose another map, register it in [the editor](../apps/client/world-editor/maps.ts) and the [shared registry](../packages/content/maps/index.ts), then allowlist its file in [editor storage](../apps/server/editor-storage.ts).

To regenerate a diagram of Paradiso's procedural layout, run `npx tsx scripts/maps/paradiso-plan.ts /tmp/paradiso-plan.svg`. Use the editor to inspect the current saved geometry.
