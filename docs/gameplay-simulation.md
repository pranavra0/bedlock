# Gameplay simulation

Practice, local matches, authoritative rooms, and client replay use the shared 60 Hz combat tick. Match rules prepare commands, supply drops, terrain changes, and bot decisions around that tick. The client renders views of the simulated state.

## Entities and components

`packages/shared/ecs/world.ts` owns entity membership and typed component columns. An entity ID is a string. A component token is a unique symbol with an associated TypeScript type. `query(transform, motion, body)` returns typed rows in ID order, even when factories run in a different order. A query captures membership at entry. Its values are mutable for that phase, and later queries see additions and removals.

Character factories register a tuned Rapier motor and separate look, life, weapon, melee, defense, and loadout data. The `Pilot` handle exposes those same component values to AI, input, and presentation. Mech armament, Grapple, charge, marks, and other temporary effects are components on the actor. Practice targets have their own movement driver, with the shared physical and damage capabilities. Pickups, supply capsules, and deliveries have their own IDs and components in the match's combat registry.

A projectile owns its transform, velocity, swept collision shape, and any optional effects. Launch origin identifies the object in presentation. Damage credit changes on reflection. Lifecycle ownership determines what is removed on disconnect or mode reset. Reflection keeps the entity ID and does not move it into another player's storage. Death clears a pilot's attached effects and placed surfaces, while launched flights can finish. Round transitions also remove flights and match pickups.

Rapier terrain, the game clock, rules, and the event stream are world resources. Rapier shapes and character motor bindings stay in the simulation process. Rendering, audio, and HUD read projections.

## Tick phases

1. The match updates terrain and round state, prepares supply drops, and decodes input for each seat. Practice queues local input directly. Prediction restores the last acknowledged state before using the same tick.
2. The combat tick samples all live force fields against pre-motion poses. Field contributions add together and scale by mass. Practice and character motors consume that sample. The motor combines it with controls, existing velocity, and an active tether. A mantle or a committed plunge owns its scripted portion of movement. Launch recovery and spawn protection define explicit interruption and eligibility rules.
3. Melee collects contacts for all actors before any resolves. Match actions use seat order rotated by the tick for initiative. The status pass resolves outstanding marks, then actors process casting and weapons. Spatial impulses from this phase are accumulated per body and applied as a vector sum.
4. Free bodies advance. Swept flight uses contact time and stable entity IDs. Terrain limits travel, a reflector wins an exact tie with a redirect surface, and a closer direct impact can stop an explosive shot. Bounce, reflection, and redirection end the current segment. They carry the resulting velocity into the next tick. The same swept flight code runs for straight, ballistic, and scripted trajectories.
5. The mech armament advances its telegraphed attacks. Cleanup removes expired entities, attachments, and old surface cooldowns. The match records history for hitscan rewind, collects pickups, and updates progression and round results.

Normal casts can launch a flight in the current tick. New fields enter the next force sample. A pad can redirect a flight in the current tick and can redirect a character on its next movement pass. Mech volleys start moving the tick after their telegraph.

## Author an ability or physical entity

Start with Skyhook and Dodgeball in `packages/content/abilities/pilot.ts`. A new entry with `kind: 'field'` uses the same placement, lifetime, and force system. A bouncing throwable can use this definition in the same catalog:

```ts
springOrb: {
  name: 'Spring Orb', symbol: '●', description: 'Lobs a bouncing orb',
  color: 0xffaa66, cooldown: 6, price: 75,
  kind: 'projectile', placement: 'clearance', windup: 0, lockTime: 0,
  radius: 0.5, speed: 20, gravity: 18, duration: 5,
  bounce: { restitution: 0.8, minimumLift: 3 },
}
```

Set `launch` to add a contact impulse, `pierce` for direct damage, or `blast` for an explosion. See `launcherFlight` in `packages/content/weapons/pilot.ts` for a weapon using the same flight bundle. `spawnFlight` also accepts the bundle directly for traps and fixtures. Use `fixedTrajectory` for a flight whose path ignores spatial forces, and `reflectable: false` when a particular collider should ignore reflectors.

For a free-moving prop, create an ID and call `addBody(world, id, { position }, { velocity }, { mass: 2 })`. It can receive fields, impulse volumes, and redirect surfaces. Add `contactSphere` to give it geometry for body contacts such as Dodgeball's launch. Use `addPropHurtbox` independently for health and damage geometry. Ordinary projectile spheres sweep terrain and their configured contact targets. Shot-to-shot collision requires an explicit body-contact capability.

For a new mechanic, add the smallest component that describes its data, install it from the factory or activation plan, and consume it in the appropriate phase. Use one reusable effect with configuration for cover, eligibility, strength, timing, and collision. Keep event cues and asset selection at the presentation boundary.

## Snapshots and replay

`combat-snapshot.ts` stores local character component values and movement state. `entity-snapshot.ts` stores a single stream of physical entity rows, including remote fields, pads, reflective surfaces, ballistic state, contact cooldowns, timers, and attribution. Match snapshots carry that stream alongside operator poses, progression, terrain state, and ordered events. Pickup and supply views are match projections.

On receipt, the client restores terrain, the local character, and the physical entity stream, then replays unacknowledged commands for the current life revision. A remote field can pull the local motor, and a remote pad or reflector can redirect compatible movement during replay. Replica flights can interact physically. Remote projectile damage, terrain damage, score, and other authoritative outcomes come from the server. Remote rendering interpolates entity positions by stable ID and steps across a change of reflection credit. The server retains pose history for hitscan rewind.

## Testing behavior

Use `composition.test.ts` for examples of test-only bodies, cross-owner interactions, stable collision ties, and snapshot replay. `abilities.test.ts` covers tuned movement and combat behavior. `apps/server/parity.test.ts` hashes the shared tick state and ordered events in the practice yard and through a seeded mech round.

The pre-migration branch at `83d245f` already failed both checked-in hashes. The migration was compared with a fresh recording from that commit. Across 480 practice ticks and 720 match ticks, the compared movement, health, ordered events, ranking, supplies, progression, and fracture state matched. The revised hashes cover the grouped character state and physical entity stream. Separate scenarios cover the new emergent interactions. The same-face wall jump test now exercises both the current repeat-enabled profile and a profile that blocks repeated jumps. The Rift regression checks that a grounded tangent sweep clears the floor skin and still stops at cover.
