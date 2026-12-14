# Gameplay simulation

Practice, local matches, authoritative rooms, and client replay share the fixed 60 Hz combat tick. The match layer handles round state, bots, field events, loot, and finals. Tuning and definitions live in `packages/content`.

## Entities and tick order

The [typed registry](../packages/shared/ecs/world.ts) owns entity IDs and component data. Spawn through factories and let systems query the capabilities they need. Keep ownership, targeting, and hit credit as entity relationships. A reflected flight can change damage credit while keeping its original lifecycle owner. Keep Rapier handles in simulation and renderer caches in the client.

[stepCombat](../packages/shared/combat/world.ts) runs in this order:

1. Sample continuous forces from pre-motion poses, then move pilots in stable initiative and entity-ID order. Capture starting poses for relative sweeps.
2. Rotate action initiative where enabled. Collect melee, ram, and cap-shove contacts from the completed movement pass before resolving any of them.
3. Resolve those contacts and pilot actions, then advance gunbots and strikes.
4. Apply queued impulses, advance free bodies and flights, then apply late impulses against the same per-tick response budget.
5. Expire entities and apply deferred terrain openings after contacts resolve. The match records rewind poses and processes loot and round outcomes around the shared step.

Keep continuous forces, impulses, damage, and movement constraints independent. Put motor or terrain exceptions in local adapters. If a change would invalidate captured contacts, defer it to the phase boundary.

## Authoring content

Start with [Twister and Dodgeball](../packages/content/abilities/pilot.ts) for a moving field or a bouncing flight. Give a new ability its own ID and reuse the existing `kind` and capabilities. For a bouncing projectile, author its bounce in the flight definition and add a launch, pierce, or blast effect as needed. Shared movement and contact systems pick up those components without a branch for the new ID.

Prism rewards are drawn from the available powers in [prism content](../packages/content/match/prism.ts) using the Prism spawn seed, so replay and server authority agree. Add a reward to `powers` with its tuning, card label, color, shape, charges and cooldown. Register its activation in [orbital.ts](../packages/shared/combat/orbital.ts). Return false if targeting fails so the holder keeps the charge. The server grants and spends powers. Black Hole uses a replicated radial field with an `orbit` that samples its path and growth from absolute ticks. The field releases bodies and loose loot on its last active tick.

For a free-moving prop, use `addBody` with a transform, velocity, and mass. Install `contactSphere` for body contacts, `swordResponse` for sword impulses, and `addPropHurtbox` for damage as needed. These capabilities can be installed independently.

- [Rigs](../packages/content/rigs/pilot.ts), [patches](../packages/content/patches/pilot.ts), and [weapons](../packages/content/weapons/pilot.ts) own their tuning. Rig-specific movement effects follow the installed motor capability.
- [Events](../packages/content/match/events.ts) specify scramble beats. The [seeded scheduler](../packages/shared/match/field-events.ts) runs them using each map's authored sites. [Finals](../packages/content/match/finals.ts) define the contest and venue.
- [Arena maps](../packages/content/maps/index.ts) supply solids, bounds, spawns, loot, and bot routes. Preserve the route array's identity while topology holds so bots keep their plans. See the [world editor](world-editor.md) for the split between Paradiso's saved geometry and authored gameplay data.

## Snapshots and authority

[Combat snapshots](../packages/shared/combat/combat-snapshot.ts) store local pilot components and movement state. [Entity snapshots](../packages/shared/combat/entity-snapshot.ts) carry shared physical entities, their timers, effects, and attribution. The client restores terrain, pilot state, and entities before replaying unacknowledged inputs for the current life. Remote fields and pads can affect predicted movement. The server owns remote hits and launches, terrain damage, loot, score, and round outcomes.

When adding network-relevant state, update snapshot and restore paths together. Include any state needed to replay the next tick. Keep cue and asset selection in presentation.

## Verification

[Composition tests](../packages/shared/combat/composition.test.ts) show how to exercise shared systems with unfamiliar entities built from existing components. Include replay when the changed capability affects prediction.

The [parity test](../apps/server/parity.test.ts) hashes tick state and ordered events for Practice and for a seeded Sluice match through Sumo and results. On divergence, compare per-tick state and event order with the prior build. Find the first change, explain how it follows from the implementation, and verify identical reruns before replacing expected hashes.

Follow the proportional verification guidance in [AGENTS.md](../AGENTS.md). Start with tests for the systems you changed. For major or high-risk changes, choose the broader checks that cover the affected behavior from `npm test`, `npm run build`, and `npm run test:browser`. Use `npx tsx scripts/movement-feel.ts` for movement probes and `npx tsx scripts/movement-playtest.ts <output-dir> all` for rendered traversal passes. Open playtest questions include whether Stride gives ground builds a distinct route and whether weapon forms, cap moments, finals, and event rewards are legible in live matches.
