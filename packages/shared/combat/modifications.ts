import { firmware, hardware, type Firmware, type Hardware } from '../../content/combat/modifications'
import { mechMovement } from '../movement/mech'
import { setMovementProfile } from '../movement/motor'
import type { Pilot } from './combatant'

type HardwareSocket = { id: Hardware; level: 1 | 2 }
export type Socket = 0 | 1
export type Modification = { kind: 'hardware'; modification: Hardware } | { kind: 'firmware'; modification: Firmware }

export interface PilotBuild {
  hardware: [HardwareSocket | null, HardwareSocket | null]
  firmware: [Firmware | null, Firmware | null]
  overclockArmed?: true
  slipstreamUntil?: number
}

export const freshBuild = (): PilotBuild => ({ hardware: [null, null], firmware: [null, null] })

export function hardwareLevel(pilot: Pilot | undefined, id: Hardware) {
  return pilot?.role === 'pilot' ? pilot.build.hardware.find(slot => slot?.id === id)?.level ?? 0 : 0
}

export function hasFirmware(pilot: Pilot | undefined, id: Firmware) {
  return pilot?.role === 'pilot' && pilot.build.firmware.includes(id)
}

export function modificationSocket(pilot: Pilot, item: Modification, replace?: Socket) {
  if (pilot.role !== 'pilot') return
  if (item.kind === 'hardware') {
    const duplicate = pilot.build.hardware.findIndex(slot => slot?.id === item.modification)
    if (duplicate !== -1) return pilot.build.hardware[duplicate]?.level === 1 ? duplicate : undefined
    const empty = pilot.build.hardware.indexOf(null)
    return empty === -1 ? replace : empty
  }
  if (pilot.build.firmware.includes(item.modification)) return
  const empty = pilot.build.firmware.indexOf(null)
  return empty === -1 ? replace : empty
}

export function installModification(pilot: Pilot, item: Modification, replace?: Socket) {
  const socket = modificationSocket(pilot, item, replace)
  if (socket === undefined) return false
  if (item.kind === 'hardware') {
    const previous = pilot.build.hardware[socket]
    pilot.build.hardware[socket] = { id: item.modification, level: previous?.id === item.modification ? 2 : 1 }
  } else {
    const previous = pilot.build.firmware[socket]
    if (previous === 'overclock') delete pilot.build.overclockArmed
    if (previous === 'slipstream') delete pilot.build.slipstreamUntil
    pilot.build.firmware[socket] = item.modification
  }
  applyPilotBuild(pilot)
  return true
}

export function applyPilotBuild(pilot: Pilot) {
  const base = pilot.baseline.movement
  const thrusters = hardwareLevel(pilot, 'thrusters')
  const reservoir = hardwareLevel(pilot, 'reservoir')
  const recovery = 1 + hardware.capacitor.recovery * hardwareLevel(pilot, 'capacitor')
  const rocket = base.rocket
  if (pilot.role === 'mech') {
    setMovementProfile(pilot.movement, mechMovement)
    return
  }
  // Role changes may change collider dimensions. Build changes only change rocket tuning.
  if (pilot.movement.tuning === mechMovement) setMovementProfile(pilot.movement, base)
  pilot.movement.tuning = thrusters || reservoir || recovery !== 1 ? { ...base, rocket: {
    ...rocket, capacity: rocket.capacity + reservoir * hardware.reservoir.capacity,
    acceleration: rocket.acceleration * (1 + thrusters * hardware.thrusters.acceleration),
    rampAcceleration: rocket.rampAcceleration * (1 + thrusters * hardware.thrusters.acceleration),
    airTurnRate: rocket.airTurnRate * (1 + thrusters * hardware.thrusters.turnRate),
    groundRefuel: rocket.groundRefuel * recovery, airRefuel: rocket.airRefuel * recovery,
  } } : base
  pilot.movement.rocket.fuel = Math.min(pilot.movement.rocket.fuel, pilot.movement.tuning.rocket.capacity)
  pilot.vitals.max = Math.min(hardware.chassis.maxHealth,
    pilot.baseline.health + hardwareLevel(pilot, 'chassis') * hardware.chassis.health)
  pilot.vitals.value = Math.min(pilot.vitals.max, pilot.vitals.value)
}

export function refundSacrifice(pilot: Pilot, rounds: number, magazine: number) {
  if (!hasFirmware(pilot, 'reclaimer')) return
  const { rocket, tuning } = pilot.movement
  rocket.fuel = Math.min(tuning.rocket.capacity, rocket.fuel + Math.min(firmware.reclaimer.maximumFuel,
    firmware.reclaimer.perMagazineFuel * rounds / magazine))
}
