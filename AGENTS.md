# Working on Bedlock

Read [Gameplay simulation](docs/gameplay-simulation.md) before changing gameplay, prediction, or content.

- Register gameplay entities in the combat world's typed registry. Create them through factories that install the capabilities they need. Ownership, targeting, and hit attribution are entity relationships.
- Select entities by component in shared systems. Keep gameplay IDs in content, activation, bot strategy, analytics, and presentation. A new ID using an existing mechanic should work with the existing systems.
- Keep force accumulation, instantaneous impulses, damage, and movement constraints independent. Give character motor and terrain quirks a local adapter. Use explicit inclusion policies when a mechanic needs an exception.
- Keep fixed-tick phase order, stable entity IDs, and deterministic ties. Work from a query snapshot and apply changes at the phase boundary when they would invalidate captured contacts. Keep simultaneous melee contact collection ahead of hit resolution.
- Put gameplay tuning in `packages/content`. Use the existing flight, field, surface, and motor capabilities when authoring content. Add a reusable mechanic only when the content calls for it.
- Update entity snapshots and prediction when adding network-relevant data. Preserve server authority for damage and terrain, and keep renderer caches out of simulation data.
- Verify proportionally to the change. Prefer targeted checks. Routine presentation changes usually need only a type check and a diff check. Run full suites, builds, or browser tests when the scope or risk warrants them. The developer handles routine gameplay, visual, and balance playtesting. Do not overtest.
- Add interaction tests with unfamiliar entities built from existing components. Investigate parity failures by comparing tick state and event order before updating expected hashes.
