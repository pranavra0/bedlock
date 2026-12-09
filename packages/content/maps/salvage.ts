import { block, ramp } from './architecture'
import { vec } from '../../shared/movement/math'

export const salvageDeck = block(0, 0, 0, 15.5, 0.86, 5.6, 'deck')
export const salvageDock = vec(0, 0, 12)
export const salvageRail = block(0, 25, 7, 68, 1.5, 2.6, 'steel')
export const salvageDelay = 1.15
export const salvageDuration = 4.4

export const salvageGantry = [
  salvageRail,
  ...[-1, 1].flatMap(side => [
    block(side * 34, 11.6, 7, 2.3, 26.8, 3.5, 'oxide'),
    block(side * 34, 1.1, 7, 4.4, 4.4, 5.4, 'facade'),
    block(side * 34, 21.9, 7, 3.2, 0.8, 4.3, 'steel'),
    { ...ramp(vec(side * 34, 16.5, 7), vec(side * 25.5, 24.4, 7), 2.6, 0.75), tone: 'steel' as const },
  ]),
]

/** The ship that lifts a fallen transfer leaf and docks it across the canal. */
export const sluiceSalvage = {
  deck: salvageDeck, rail: salvageRail, dock: salvageDock, delay: salvageDelay, duration: salvageDuration,
} as const
export type SalvageSite = typeof sluiceSalvage
