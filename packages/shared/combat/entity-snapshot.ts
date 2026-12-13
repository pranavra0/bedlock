import { gravityShift } from './gravity'
import { impactReward } from './impact-rewards'
import type { Component, Entities, Entity } from '../ecs/world'
import { body, contactSphere, lifetime, motion, motionController, ownership, sphere, transform } from './components'
import { contactLaunch, explosion, flight, flightContacts, piercing, restitution, trajectory } from './flight-components'
import { addBody, effectSlot, radialForce, redirectSurface, replica, surfaceContacts, swordResponse } from './spatial'
import { slickSurface } from './traction'
import { chillWave } from './chill-wave'
import { placeable } from './placeables'
import type { CombatWorld } from './world'

const columns = {
  gravityShift, transform, motion, lifetime, ownership, flight, sphere, trajectory, restitution, impactReward,
  piercing, contactLaunch, explosion, flightContacts, radialForce, redirectSurface, contactSphere, effectSlot, swordResponse, placeable, slickSurface, chillWave,
}

type Payload = { [Key in keyof typeof columns]?: typeof columns[Key] extends Component<infer Value> ? Value : never }

export type EntitySnapshot = Payload & {
  id: Entity
  physical?: { mass?: number; contacts: [Entity, number][] }
}

const codecs: { read(entities: Entities, row: EntitySnapshot): void; write(entities: Entities, row: EntitySnapshot): void }[] = []

function codec<Key extends keyof Payload>(key: Key, type: Component<NonNullable<Payload[Key]>>) {
  codecs.push({
    read(entities, row) {
      const value = entities.get(row.id, type)
      if (value !== undefined) Object.assign(row, { [key]: value })
    },
    write(entities, row) {
      const value = row[key]
      if (value !== undefined) entities.set(row.id, type, value)
    },
  })
}

for (const key of Object.keys(columns) as (keyof Payload)[]) codec(key, columns[key])

function replicatedEntities(world: CombatWorld) {
  return world.entities.query(transform).filter(([id]) =>
    world.entities.get(id, gravityShift) || world.entities.get(id, flight) || world.entities.get(id, radialForce) || world.entities.get(id, redirectSurface) || world.entities.get(id, placeable)
    || world.entities.get(id, slickSurface) || world.entities.get(id, chillWave)
    || world.entities.get(id, body) && !world.entities.get(id, motionController))
}

export function snapshotCombatEntities(world: CombatWorld): EntitySnapshot[] {
  return structuredClone(combatEntitySnapshotView(world))
}

export function combatEntitySnapshotView(world: CombatWorld): EntitySnapshot[] {
  const rows = replicatedEntities(world).map(([id]) => {
    const row: EntitySnapshot = { id }
    for (const codec of codecs) codec.read(world.entities, row)
    const response = world.entities.get(id, body)
    if (response) row.physical = { mass: response.mass, contacts: [...world.entities.get(id, surfaceContacts) ?? []] }
    return row
  })
  return rows
}

export function restoreCombatEntities(world: CombatWorld, snapshot: readonly EntitySnapshot[], predictor?: Entity) {
  installCombatEntities(world, structuredClone(snapshot), predictor)
}

/** Installs the rows by reference. Callers give ownership of the mutable components to the world. */
export function installCombatEntities(world: CombatWorld, rows: readonly EntitySnapshot[], predictor?: Entity) {
  const { entities } = world
  for (const [id] of replicatedEntities(world)) entities.destroy(id)
  for (const row of rows) {
    entities.create(row.id)
    if (row.physical && row.transform && row.motion) addBody(world, row.id, row.transform, row.motion, { mass: row.physical.mass })
    for (const codec of codecs) codec.write(entities, row)
    if (row.flight) entities.set(row.id, motionController, 'flight')
    if (row.physical) entities.set(row.id, surfaceContacts, new Map(row.physical.contacts))
    if (predictor !== undefined && row.ownership?.credit !== predictor) entities.set(row.id, replica, true)
  }
}
