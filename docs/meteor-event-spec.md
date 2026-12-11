# Meteor shower event

Implemented first pass. Gameplay values below remain playtest tuning. The shower spans Paradiso; the final destination is chosen from authored sites. Practice → Meteor shower starts a local scramble with the event immediately.

## Reference and intent

Kirby Air Ride's City Trial meteor event showers the city with dangerous impacts, then ends with a slower, much bigger meteor that explodes and releases a ring of beneficial patches. It has small/fast and large/slow variants, and a dark red sky. Source: [WiKirby — Field Event, Meteors](https://wikirby.com/wiki/Field_Event).

Bedlock should keep that escalating danger and final rush for upgrades. Pilots see the destination, choose when to approach, dodge the impact, then race through the scattered patches while fighting rivals. The giant meteor should be visible from neighboring districts.

The numbers below are proposed playtest values, not Kirby's tuning.

## First pass

Run once during Paradiso's four-minute scramble, starting around 55% of the round. Keep the existing early Dodgeball Run and late cache. The entire sequence lasts about 25 seconds, leaving time to use the rewards before Titan selection.

| Phase | Proposed behavior |
| --- | --- |
| Warning, 5 seconds | Announce “Meteor shower incoming!” with the district name. Fade the sky toward red and play a warning sound. Show the affected area and its direction from other districts. |
| Shower, 14 seconds | 40 small and 6 large meteors rain across the whole island, scattered up to 34 units around the authored sites, all slanting in from one seeded heading. Every impact has a ground circle that closes in over about 2.4 seconds. Each large meteor scatters one positive patch; small ones drop nothing. |
| Finale, 6 seconds | Announce the giant meteor separately. Show its exact landing circle throughout its slow descent. The shower has stopped, so players can focus on approaching the final impact. |
| Scramble | The giant meteor explodes once, then scatters 12 positive patches in a broad ring. Restore normal sky and music over 2 seconds. The patches remain for the normal loot lifetime. |

Ordinary supply planes continue during the event. Avoid scheduling a pod release in the final blast area during its warning and impact; other districts remain available.

## Sites and routes

Should be map wide

- Open sky for the entire descent, including clearance for the giant meteor.
- At least two stock-reachable approaches and a way out after impact.
- A safe waiting position just outside the blast, with a visible route into the loot ring.
- Ground that can hold the scattered patches without dropping them into caverns or off the island.

Use fixed impact points chosen at the warning; meteors do not track pilots. Avoid respawn sites and do not drop a meteor into a sheltered tunnel. Airborne pilots can see the descending body and ground pilots can read the circle.

## Impacts and rewards

Small blast: 5.5-unit radius, up to 18 damage. Large blast: 9-unit radius, up to 30 damage. Giant blast: 18-unit radius, up to 60 damage. Use distance falloff, terrain occlusion and existing radial launch behavior. Keep damage and impulse independently tunable. The event is neutral environmental damage; nobody receives kill credit for a meteor impact.

Meteors can damage breakable objects through the ordinary damage path. Terrain reshaping is outside the first pass. A temporary scorch decal can mark an impact without changing collision.

The final loot ring starts about 12 units from the impact center, spread over a 10–16-unit band. Scatter using existing flying loot, ground validation and a short collection lockout. All event patches are positive and cover the seven existing stat kinds; no new patch type is needed. The budget is 18 patches across the whole event (6 large + 12 giant), to be tuned against the new trail and crate economy.

The giant meteor cannot be shot down or batted in this version. That keeps its promised destination stable and makes the first prototype about timing the approach. The player's Meteor copy ability remains a separate move.

## Simulation and presentation

Put event definitions and tuning in `packages/content`, with positions in Paradiso content. Extend the existing field-event support to handle timed sequences. Give each event instance, meteor and impact a stable ID; derive schedule and site selection from the seed without drawing randomness every frame.

Register falling meteors through a factory that installs existing flight, motion and blast capabilities where they fit. Add only the reusable event-sequence and impact-reward data that existing capabilities cannot express. Resolve collision and impact damage once on the server, using actual terrain contact rather than a renderer timer. Award loot once at the impact phase boundary. A meteor intercepted by unexpected geometry resolves at that contact rather than exploding a second time at its intended destination.

Snapshots must include active sequence timing, chosen site, falling bodies and impact state. Joining or reconnecting during a shower must reproduce the correct phase and warnings. Keep sky tint, trails, sound, camera shake and scorch caches in presentation. Stop pending meteors when the scramble ends, and clear event state on rematch; already awarded patches follow normal round rules.

## Build and acceptance
 Build it end to end, avoid tests, the user will playtest, add a practice menu option to trigger it immediately 
