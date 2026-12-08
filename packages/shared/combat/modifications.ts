import { firmware, firmwarePrice, hardware, hardwarePrices, type Firmware, type Hardware } from '../../content/combat/modifications'
import { mechMovement } from '../movement/mech'
import { setMovementProfile } from '../movement/motor'
import { emitCombat } from './events'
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

export function modificationSocket(build: PilotBuild, item: Modification, replace?: Socket) {
  if (item.kind === 'hardware') {
    const duplicate = build.hardware.findIndex(slot => slot?.id === item.modification)
    if (duplicate !== -1) return build.hardware[duplicate]?.level === 1 ? duplicate as Socket : undefined
    const empty = build.hardware.indexOf(null)
    return empty === -1 ? replace : empty as Socket
  }
  if (build.firmware.includes(item.modification)) return
  const empty = build.firmware.indexOf(null)
  return empty === -1 ? replace : empty as Socket
}

export function modificationPrice(build: PilotBuild, item: Modification) {
  return item.kind === 'firmware' ? firmwarePrice
    : hardwarePrices[build.hardware.some(slot => slot?.id === item.modification) ? 1 : 0]
}

// Encode the occupied slot and its level for the shop's stale-order check.
export function modificationIncumbent(build: PilotBuild, kind: Modification['kind'], socket: Socket) {
  if (kind === 'firmware') return build.firmware[socket]
  const slot = build.hardware[socket]
  return slot ? slot.id + '/' + slot.level : null
}

export function installModification(pilot: Pilot, item: Modification, replace?: Socket) {
  if (pilot.role !== 'pilot') return false
  const socket = modificationSocket(pilot.build, item, replace)
  if (socket === undefined) return false
  if (item.kind === 'hardware') {
    const previous = pilot.build.hardware[socket]
    if (previous && previous.id !== item.modification) clearFirmwareState(pilot.build)
    pilot.build.hardware[socket] = { id: item.modification, level: previous?.id === item.modification ? 2 : 1 }
  } else {
    if (pilot.build.firmware[socket]) clearFirmwareState(pilot.build)
    pilot.build.firmware[socket] = item.modification
  }
  applyPilotBuild(pilot)
  return true
}

export function clearFirmwareState(build: PilotBuild) {
  delete build.slipstreamUntil
  delete build.overclockArmed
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
  pilot.vitals.max = pilot.baseline.health + hardwareLevel(pilot, 'chassis') * hardware.chassis.health
  pilot.vitals.value = Math.min(pilot.vitals.max, pilot.vitals.value)
}

export function refundSacrifice(pilot: Pilot, rounds: number, magazine: number) {
  if (!hasFirmware(pilot, 'reclaimer')) return
  const { rocket, tuning } = pilot.movement
  const before = rocket.fuel
  rocket.fuel = Math.min(tuning.rocket.capacity, before + Math.min(firmware.reclaimer.maximumFuel,
    firmware.reclaimer.perMagazineFuel * rounds / magazine))
  if (rocket.fuel > before) emitCombat(pilot, { type: 'firmware', perk: 'reclaimer', fuel: rocket.fuel - before })
}
