/**
 * The gunbot rides the pilot's shoulder and fires the selected weapon. Sent out with E, it performs the equipped
 * ability, and the pilot can't fire until it docks again. Every value here is provisional playtest tuning.
 */
export const droneTuning = {
  health: 45,
  mass: 0.6,
  /** Contact radius for blades, bodies and pads. */
  radius: 0.42,
  /** How far a placed form (pad or field) can be sent. */
  range: 30,
  travelSpeed: 42,
  recallSpeed: 45,
  /** A deployed gunbot that is knocked around slows by this fraction per second. */
  drag: 4.5,
  dockDistance: 1.1,
  /** Seconds offline after the deployed gunbot is destroyed. */
  reboot: 6,
  /** Seconds the gunbot waits at the cast point after a pilot ability (Wrong Way, Meteor) ends, before heading home. */
  linger: 0.35,
}
