# World editor

Run `npm run dev`, then open **http://localhost:5173/?editor&map=paradiso**. The editor uses the game's Three.js materials, model library, road builder, Rapier colliders and shared pilot simulation. There is no separate editor server to launch.

## Editing

- Hold **right mouse** and use **WASD** to fly. **Q/E** descend/ascend, **Shift** speeds up flight, and the wheel changes flight speed. Release right mouse to edit.
- Click a surface or choose an object in the scene hierarchy. Search by name or ID, filter by region, and double-click an object or press **F** to frame it.
- Use **Move / Rotate / Scale** (**W/E/R** while the mouse is free), the axis gizmo, or numeric inspector fields. Rotation fields use degrees. Enable **Snap** for the chosen position grid, 15° rotation and 0.1 scale increments.
- **Ctrl/Cmd D** duplicates; **Delete** removes the object and its collisions. The asset library creates existing scenery models, boxes, ramps, cylinders, spheres, roads, pipes and grind rails in front of the camera.
- **Ctrl/Cmd Z** undoes; **Ctrl/Cmd Shift Z** or **Ctrl/Cmd Y** redoes. A complete gizmo drag or brush stroke is one operation. History keeps the latest 60 operations.
- The hierarchy's dots hide/show objects in the editor. Region filtering and **Isolate selected** help with underground work. These controls do not remove objects from gameplay; use Delete for that.

### Collision

Enable **Collisions** for the turquoise wire overlay, or **Collision only** to hide visual meshes. Click an overlay or choose a collider in the inspector's **Edit** dropdown to adjust its position, rotation, scale and box dimensions independently. Choose **Object** to move the visual and all its collisions together.

**Add collision** copies a geometric visual, or creates a box for a model. **Match visual** replaces the selected collision with the geometric visual. **Remove collision** leaves the visual in place. New scenery models start without collision, so decorative props can stay decorative.

Paradiso's original model proxies remain attached to their models, and loose crystal shards belong to their crystal. Every visible object in Paradiso is selectable and solid unless it is water: roads follow their own visual geometry, and a road that crosses a hole is split where the ground drops away. Deleting a road does not remove the ground beneath it. Water (`water/mirror-lake`, `water/flume`) is drawn only and has no collision.

### Ground and traversal surfaces

Choose **Terrain**, select raise/lower/flatten/smooth, and drag on the ground. Radius and strength control the brush; **Shift** temporarily lowers it. Flatten uses the height under the first click of each stroke. Heightfields support translation and positive scaling; they cannot be rotated.

The brush shapes the landscape's walkable surface, `landscape.surface`, not a single object. Where the ground is open, it moves the island heightfield. Where a tunnel or cavern is cut beneath, it moves the **ground sheet** that roofs it (`ground/<place>`): a closed trimesh whose top vertices are draped on surface grid points, so the sheet and the open ground beside it stay one continuous, smoothly shaded surface. A sheet's top never goes below its own underside. Settled roads ride along with the brush. Near the coast, the rim band and the matching top of `island/cliffs` follow the edge. Closed rooms keep their own roofs (`roof/<room>`), and the brush does not reach under them.

Select a road, pipe or rail and choose **Edit path points**. Click a gold handle and drag it, or use the point number and XYZ fields. Insert/remove points, adjust road width, edge rise and thickness, or change road/halfpipe/quarterpipe profiles. **Smooth path** relaxes bends while preserving endpoints. **Join nearest endpoint** joins the closest compatible pair within 30 units and aligns their approach tangents; move paths closer first when needed. Rails join rails and road/pipe surfaces join other surfaces.

**Bevel box edges** creates a chamfered hull. **Smooth mesh geometry** relaxes a hull's actual vertices. These operations update collisions with **Follow visual geometry** enabled. Independent collision shapes stay separate. Collision offsets remain independently editable. Undo is useful for trying different junctions and smoothing amounts.

Traversal gadgets retain their existing motor behavior. Their inspector exposes tuning and direction/target vectors. Rails use the existing grind system, rather than extra solid collision along the rail.

## Playtesting

Press **F5** or **Play here** to spawn at the camera's location, with the pilot's eye at the editor camera. Move, jump, boost and ride infrastructure with the normal game controls. Playtesting builds fresh Rapier terrain from the current unsaved document and uses the shared fixed-tick pilot simulation. **Esc** returns to editing at the pilot's current location. Free the camera from solid geometry before starting. A fall below the island respawns above the current area.

This is a local first-person traversal playtest. Multiplayer continues to use its server's loaded map revision.

## Saving and version control

**Save map** (**Ctrl/Cmd S**) atomically writes `packages/content/maps/edits/paradiso.json` through the local Vite development server. Commit this file with map changes. The client and authoritative server both read this document through the shared map registry. Reload game clients and restart the game server after saving; rebuild deployed clients and servers together.

The file contains a versioned, complete capture of Paradiso's authored geometry, terrain, model placements and traversal network. IDs persist through moves, renames, edits and saves. New objects and duplicated objects get new IDs. Each collider has an explicit owning object, its own ID, an independent transform and an explicit visual-geometry relationship. Original collider ordering is retained. Later procedural generation changes do not replace the captured objects or silently undo deletions. Introducing a generator change into an authored map is an intentional content migration, not an automatic rebase.

The generator still supplies game rules, spawn/loot/event locations, bounds and authored bot navigation. The editor does not author those systems. Large layout changes may require updating that gameplay content separately.

The editor keeps a recoverable browser draft in IndexedDB after edits. **Recover draft** restores it into the current session; saving clears it. A disk revision check refuses to overwrite a map another editor or a Git operation changed. Export your work and reload before resolving such a conflict.

**Export** downloads the complete JSON, and **Import** replaces the current working document as one undoable operation. Static previews support import/export; disk saving is available only through the development server. An exported map can be installed at the path above and committed normally.

## Extending it

- `packages/content/maps/world-document.ts` defines the object document and shared materialization of solids and traversal. It contains no Three.js state. File-boundary validation lives in `world-document-validation.ts`; incompatible document versions fail explicitly.
- `packages/content/maps/edited-paradiso.ts` connects the saved document to the playable map. The original generator remains available for intentional authoring migrations and the existing procedural content checks. `captureParadiso` in `paradiso/capture.ts` is a one-time capture helper; do not run it over an edited document to apply routine generator changes. Its `tidyParadiso` step turns the generator's cover slabs into ground sheets and room roofs, merges the cliff skirt into one object, attaches loose shards and grounds roads. It is the migration that produced the current document.
- `apps/client/world-editor/maps.ts` registers a map's document, base gameplay map, scenery files, drawing hooks and bounds. Add a definition here, its shared map-registry integration, and an allowlisted file in `apps/server/editor-storage.ts` to expose another map. Camera controls, selection, hierarchy, transactions and playtesting remain shared.
- Existing `StageSolid` data drives geometry tools. Model names come from the loaded scenery library. Add primitives in `world-editor/tools.ts`; add tool actions to the existing transaction flow, using `begin`/`commit` for continuous drags.
- Visuals reuse `EnvironmentKit` and the existing map materials. Concave transformed roads and hulls marked `mesh` (ground sheets) use Rapier triangle meshes; ordinary authored hulls remain convex. A hull's optional `drape` ties each vertex to a surface grid point, or -1 for none. Renderer meshes, selection bounds, handles and cached physics worlds are never written into the document.

Verification uses the existing `npm test`, `npm run build` and `npm run test:browser` commands. No additional test files are needed to launch the editor.
