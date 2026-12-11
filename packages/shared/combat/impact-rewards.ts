import { component } from '../ecs/world'

/** Installed by event factories; only a confirmed terrain contact produces a receipt. */
export const impactReward = component<{ sequence: string; index: number; count: number; giant: boolean }>('impact reward')
export const impactReceipt = component<{ sequence: string; index: number; count: number; giant: boolean; tick: number }>('impact receipt')
