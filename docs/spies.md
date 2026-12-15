# Pelagic Museum • route blueprint

North is negative Z. Each line is a walkable connection unless marked S for spy traversal.

    Ground
    conservation door ── security spawn ───────── plant door
          │                    │                     │
    reef archive A ── west aisles ── stair base ─ east port ─ pumps C
          │                 │            │                 │
    S screen ── kelp hall ─ ticket lobby ─┴─ coat check ─ S low duct
          └──────────────── spy entry ────────────────────┘

    Upper (4 m)
    A overlook ─ S pipe over west aisles ─ control balcony B ─ public stairs
         │                                       │
    S climb from kelp hall             S shelf over central tank

A cuts exhibit power and opens a ground shortcut through admissions. B holds a disk
that must reach admissions. C vents coolant into the central patrol lane. Two jobs
win. The west exhibit masks the climb, but silhouettes anyone crossing its lit face.
The duct trades speed for access and has side exits for aborting the approach.

Design references include the [2005 guide](https://gamefaqs.gamespot.com/xbox/921914-tom-clancys-splinter-cell-chaos-theory/faqs/38283)
on scouting a disk drop and the [designer's analysis](https://www.gamedeveloper.com/design/multiplayer-level-design-in-depth-part-2-the-rules-of-map-design)
on overlapping circulation and objective consequences. This is an original layout.

## Playing

Choose Play → Spies vs. Mercs, a starting role and difficulty. Practice fills the other three seats.
Host starts a live room with bot fill. Invite copies the join link. Esc pauses practice only.

Both teams use WASD, Shift to sprint, Space to jump and V to cycle optics.
Sprinting gives away a rough bearing. The spies share six spy lives. The mercs win on
attrition or after five minutes. Teams switch after each round.

- Spies hold C to crawl or slow a drop. Face a surface and hold W and Space to climb.
  Ease off W near the lip to hang. Jump under the copper pipe and hold Space to grab,
  then move along it. Release Space to drop. Hold E at the west grille to break it.
- Click to stun. Hold E behind a guard to restrain them until the takedown.
  V cycles night and thermal. Use 1 for smoke, 2 for flash and 3 for chaff.
  Thermal sees through smoke. Chaff disrupts nearby optics and sensors.
- Mercs use F for the flashlight, click to fire and R to reload. V cycles motion
  and electromagnetic detection. Use 1 to place a sensor or 2 for flash.
- Hold E while stationary for eight seconds at A, three seconds to steal B or
  three seconds to prime C. B returns to the archive if its carrier dies.
  C releases smoke five seconds after priming, even if the spy leaves.

The [content file](../packages/content/match/spies.ts) holds timing, geometry and routes.
