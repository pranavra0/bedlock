import type { EntitySnapshot } from '../../packages/shared/combat/entity-snapshot'
import { minus, plus, scale } from '../../packages/shared/movement/math'

export type PresentedEntity = Pick<EntitySnapshot, 'id' | 'transform' | 'motion' | 'lifetime' | 'ownership'
  | 'flight' | 'radialForce' | 'redirectSurface' | 'slickSurface' | 'sphere'> & {
  placeable?: Pick<NonNullable<EntitySnapshot['placeable']>, 'cue' | 'thrownAt' | 'armedAt' | 'retractAt'>
}

export function captureEntityPresentation(rows: readonly EntitySnapshot[]) {
  const byId = new Map<string, PresentedEntity>()
  const byOwner = new Map<string, PresentedEntity[]>()
  const fieldFlights: PresentedEntity[] = []

  // Detach the rendered fields before the client gives the mutable rows to prediction.
  for (const row of rows) {
    const { id, transform, motion, lifetime, ownership, flight, radialForce, redirectSurface, slickSurface, sphere, placeable } = row
    if (!transform) continue
    const item: PresentedEntity = {
      id, transform: { position: { ...transform.position } },
      ownership: ownership && { ...ownership },
      motion: motion && { velocity: { ...motion.velocity } },
      lifetime: lifetime && { ...lifetime },
      flight: flight && {
        ...flight, style: { ...flight.style }, direction: { ...flight.direction },
        ...(flight.discontinuity && { discontinuity: { ...flight.discontinuity, point: { ...flight.discontinuity.point } } }),
      },
      radialForce: radialForce && { ...radialForce },
      ...(placeable && { sphere: sphere && { ...sphere }, placeable: {
        cue: placeable.cue, thrownAt: placeable.thrownAt, armedAt: placeable.armedAt, retractAt: placeable.retractAt,
      } }),
      ...(slickSurface && { slickSurface: { ...slickSurface, normal: { ...slickSurface.normal } } }),
      redirectSurface: redirectSurface && {
        ...redirectSurface, direction: { ...redirectSurface.direction }, normal: { ...redirectSurface.normal },
      },
    }
    byId.set(id, item)
    if (ownership?.origin !== undefined) {
      const owned = byOwner.get(ownership.origin)
      if (owned) owned.push(item)
      else byOwner.set(ownership.origin, [item])
    } else if (flight) fieldFlights.push(item)
  }
  return { byId, byOwner, fieldFlights }
}

export function interpolateEntities(rows: readonly PresentedEntity[], next: ReadonlyMap<string, PresentedEntity> | undefined, fraction: number) {
  if (!next) return rows
  return rows.map(row => {
    const to = next.get(row.id)
    if (!row.transform || !to?.transform || row.ownership?.credit !== to.ownership?.credit
      || row.flight?.discontinuity?.index !== to.flight?.discontinuity?.index) return row
    const position = plus(row.transform.position, scale(minus(to.transform.position, row.transform.position), fraction))
    const flight = row.flight && to.flight
      ? { ...row.flight, distance: row.flight.distance + (to.flight.distance - row.flight.distance) * fraction }
      : row.flight
    const sphere = row.sphere && to.sphere
      ? { ...row.sphere, radius: row.sphere.radius + (to.sphere.radius - row.sphere.radius) * fraction }
      : row.sphere
    return { ...row, transform: { position }, flight, sphere }
  })
}
