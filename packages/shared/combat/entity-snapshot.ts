import { component, type Component, type Entities, type Entity } from '../ecs/world'
import { body, contactSphere, lifetime, motion, motionController, operatorMotor, ownership, sphere, transform } from './components'
import { arcPath, contactLaunch, explosion, flight, flightContacts, piercing, restitution, terminalGuidance, trajectory } from './flight-components'
import { addBody, effectSlot, radialForce, redirectSurface, reflectSurface, replica, surfaceContacts, swordResponse } from './spatial'
import type { CombatWorld } from './world'
import { mirrorBarrier } from './effects'

const attachment = component<Entity>('replicated attachment')

const columns = {
  transform, motion, lifetime, ownership, flight, sphere, trajectory, arcPath, restitution,
  piercing, contactLaunch, explosion, flightContacts, terminalGuidance, radialForce, redirectSurface, reflectSurface, contactSphere, effectSlot, swordResponse,
}

type Payload = { [Key in keyof typeof columns]?: typeof columns[Key] extends Component<infer Value> ? Value : never }

export type EntitySnapshot = Payload & {
  id: Entity
  attachedTo?: Entity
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
    world.entities.get(id, flight) || world.entities.get(id, radialForce) || world.entities.get(id, redirectSurface)
    || world.entities.get(id, reflectSurface) || world.entities.get(id, body) && !world.entities.get(id, motionController))
}

export function snapshotCombatEntities(world: CombatWorld): EntitySnapshot[] {
  return structuredClone(combatEntitySnapshotView(world))
}

export function combatEntitySnapshotView(world: CombatWorld): EntitySnapshot[] {
  const rows = replicatedEntities(world).map(([id]) => {
    const row: EntitySnapshot = { id, attachedTo: world.entities.get(id, attachment) }
    for (const codec of codecs) codec.read(world.entities, row)
    const response = world.entities.get(id, body)
    if (response) row.physical = { mass: response.mass, contacts: [...world.entities.get(id, surfaceContacts) ?? []] }
    return row
  })
  for (const [id, pilot] of world.entities.query(operatorMotor)) {
    const mirror = mirrorBarrier(pilot)
    if (mirror) rows.push({
      id: JSON.stringify(['attached reflector', id, mirror.until]), attachedTo: id,
      transform: { position: mirror.point }, ownership: { origin: id, credit: id },
      lifetime: { until: mirror.until },
      reflectSurface: { direction: mirror.direction, radius: mirror.radius, cue: mirror.cue, anchor: mirror.anchor },
    })
  }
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
    // The local attachment follows the replayed motor and aim.
    if (row.attachedTo !== undefined && entities.get(row.attachedTo, operatorMotor)) continue
    entities.create(row.id)
    if (row.attachedTo !== undefined) entities.set(row.id, attachment, row.attachedTo)
    if (row.physical && row.transform && row.motion) addBody(world, row.id, row.transform, row.motion, { mass: row.physical.mass })
    for (const codec of codecs) codec.write(entities, row)
    if (row.flight) entities.set(row.id, motionController, 'flight')
    if (row.physical) entities.set(row.id, surfaceContacts, new Map(row.physical.contacts))
    if (predictor !== undefined && row.ownership?.credit !== predictor) entities.set(row.id, replica, true)
  }
}
