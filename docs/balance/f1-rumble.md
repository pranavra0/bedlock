# F1 balance: Colosseum Rumble

Run with `npm run balance -- --jobs 8` (seeds 1–8, eight Normal bots, mixed melee) after the Titan was removed.

**Finding:** every final was won by a duelist-style bot (seats 0 and 4: `styleOrder[seat % 4]`), whatever its build. The Rumble scores launches, spikes and knockouts, so close-range blade pressure beats every other style, and builds and guns don't yet decide it. F2g (guns) and F3 (final bot strategies) are where this gets addressed.


8 seeded matches on the checked-in Paradiso map with eight Normal bots and mixed melee. Each used the stock 300 s scramble, 75 s Colosseum Rumble. The final is revealed 60 s before the scramble ends.

## Scramble lead and match outcome

- The T−60 leader won in **1/8** matches (12.5%). Its mean lead over second place was **6.1 net patches** (range 1–12). On average it held first place for **36.6 of the final 60 seconds**.

- Scramble-end builds averaged **16.2 positive patches** (range 2–35). **11/64** reached 25–35 patches, and **40/64** capped at least one kind.

| Seed | Round | T−60 leader | Net first / second | Seconds still first | Winner | Final score |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | bot-7 | 28 / 24 | 60.0 | bot-4 | 21 |
| 2 | 1 | bot-6 | 38 / 26 | 17.3 | bot-0 | 12 |
| 3 | 1 | bot-2 | 32 / 30 | 21.6 | bot-0 | 13 |
| 4 | 1 | bot-4 | 26 / 22 | 50.5 | bot-0 | 13 |
| 5 | 1 | bot-5 | 28 / 18 | 59.4 | bot-0 | 13 |
| 6 | 1 | bot-3 | 29 / 19 | 50.1 | bot-0 | 14 |
| 7 | 1 | bot-4 | 17 / 16 | 24.2 | bot-4 | 12 |
| 8 | 1 | bot-2 | 23 / 17 | 9.5 | bot-4 | 11 |

## Patch flow and bot activity

Spills count patches removed from a build, including direct parry transfers. Expiry counts uncollected loot whose lifetime ended during the scramble. Combat damage counts resolved operator-on-operator damage, including armor.

| Seed | Round | Pilot damage | Kills | Route recoveries | Damage spill | Launch | Spike | Parry | Death | Bounty death | Rig overflow | Direct steals | Expired + | Expired down | Expired other |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 3424 | 16 | 2361 | 141 | 2 | 0 | 1 | 160 | 0 | 2 | 1 | 536 | 1 | 19 |
| 2 | 1 | 3340 | 15 | 3769 | 99 | 0 | 0 | 0 | 111 | 0 | 13 | 0 | 520 | 2 | 18 |
| 3 | 1 | 2682 | 13 | 4818 | 93 | 9 | 0 | 1 | 98 | 0 | 5 | 1 | 526 | 0 | 14 |
| 4 | 1 | 2887 | 15 | 2931 | 96 | 5 | 4 | 2 | 102 | 0 | 9 | 2 | 492 | 0 | 14 |
| 5 | 1 | 3373 | 17 | 2116 | 90 | 2 | 0 | 2 | 115 | 0 | 2 | 2 | 496 | 0 | 10 |
| 6 | 1 | 3217 | 15 | 2020 | 116 | 4 | 0 | 2 | 140 | 0 | 7 | 2 | 531 | 0 | 18 |
| 7 | 1 | 1997 | 10 | 2760 | 65 | 1 | 0 | 1 | 46 | 18 | 2 | 1 | 474 | 1 | 15 |
| 8 | 1 | 4030 | 19 | 1492 | 120 | 4 | 0 | 1 | 131 | 0 | 6 | 1 | 490 | 1 | 14 |

| Kind | Positive pickups | Positive stacks at the scramble end | Capped builds | Winners with this top capped kind |
| --- | --- | --- | --- | --- |
| lift | 371 | 127 | 5 | 0 |
| thrust | 431 | 172 | 12 | 1 |
| turn | 471 | 169 | 17 | 1 |
| edge | 402 | 139 | 12 | 1 |
| weight | 414 | 157 | 14 | 1 |
| stride | 445 | 152 | 26 | 2 |
| drone | 356 | 122 | 11 | 1 |
| No capped kind | — | — | — | 2 |

A winner’s top capped kind is its largest capped stack at the scramble end. Tied kinds each receive credit.

## Rigs at the scramble end

| Rig | Pickups | Scramble-end builds | Build share | Final wins |
| --- | --- | --- | --- | --- |
| standard | — | 34 | 53.1% | 3 |
| kite | 8 | 4 | 6.3% | 1 |
| anchor | 22 | 5 | 7.8% | 1 |
| tether | 19 | 3 | 4.7% | 0 |
| comet | 17 | 10 | 15.6% | 2 |
| keel | 33 | 8 | 12.5% | 1 |

## Positive patches by pilot over time

The tables use seat order and count positive stacks. Final placement uses score, then net scramble stacks.

### Seed 1, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 3 | 10 | 5 | 9 | 4 | 7 | 5 | 7 |
| 60 | 0 | 7 | 12 | 14 | 7 | 1 | 14 | 13 |
| 90 | 1 | 3 | 19 | 21 | 7 | 5 | 18 | 14 |
| 120 | 2 | 17 | 10 | 9 | 15 | 8 | 19 | 22 |
| 150 | 9 | 20 | 9 | 9 | 20 | 5 | 20 | 30 |
| 180 | 10 | 9 | 17 | 24 | 15 | 4 | 20 | 19 |
| 210 | 14 | 12 | 17 | 23 | 17 | 7 | 12 | 25 |
| 240 | 14 | 24 | 14 | 10 | 10 | 10 | 18 | 28 |
| 270 | 17 | 11 | 14 | 21 | 10 | 10 | 13 | 27 |
| 300 | 16 | 14 | 14 | 22 | 10 | 10 | 8 | 35 |

### Seed 2, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 3 | 1 | 0 | 1 | 6 | 6 | 4 | 6 |
| 60 | 3 | 10 | 6 | 1 | 11 | 5 | 4 | 5 |
| 90 | 5 | 11 | 14 | 3 | 8 | 10 | 4 | 6 |
| 120 | 8 | 11 | 17 | 4 | 10 | 7 | 14 | 6 |
| 150 | 9 | 12 | 21 | 4 | 10 | 17 | 20 | 6 |
| 180 | 17 | 12 | 11 | 7 | 4 | 26 | 28 | 6 |
| 210 | 23 | 12 | 13 | 8 | 13 | 26 | 37 | 3 |
| 240 | 17 | 12 | 13 | 15 | 23 | 26 | 38 | 5 |
| 270 | 16 | 12 | 13 | 7 | 25 | 26 | 18 | 9 |
| 300 | 16 | 12 | 13 | 8 | 30 | 26 | 18 | 8 |

### Seed 3, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 22 | 3 | 0 | 11 | 7 | 2 | 3 | 3 |
| 60 | 25 | 1 | 19 | 11 | 7 | 2 | 11 | 6 |
| 90 | 21 | 12 | 20 | 11 | 7 | 2 | 15 | 8 |
| 120 | 21 | 12 | 20 | 11 | 10 | 2 | 20 | 28 |
| 150 | 21 | 15 | 25 | 11 | 7 | 2 | 14 | 30 |
| 180 | 9 | 9 | 29 | 6 | 24 | 2 | 7 | 30 |
| 210 | 23 | 16 | 34 | 15 | 27 | 2 | 7 | 30 |
| 240 | 29 | 16 | 32 | 19 | 27 | 2 | 11 | 30 |
| 270 | 12 | 18 | 25 | 19 | 14 | 2 | 6 | 30 |
| 300 | 17 | 18 | 23 | 19 | 14 | 2 | 14 | 30 |

### Seed 4, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 3 | 2 | 0 | 7 | 2 | 6 | 0 | 6 |
| 60 | 3 | 2 | 0 | 17 | 5 | 12 | 3 | 14 |
| 90 | 2 | 4 | 7 | 22 | 13 | 12 | 2 | 9 |
| 120 | 4 | 3 | 6 | 26 | 20 | 12 | 8 | 12 |
| 150 | 4 | 9 | 11 | 26 | 18 | 12 | 4 | 12 |
| 180 | 15 | 7 | 11 | 28 | 10 | 12 | 27 | 14 |
| 210 | 15 | 11 | 11 | 18 | 19 | 12 | 16 | 11 |
| 240 | 15 | 15 | 11 | 22 | 26 | 11 | 15 | 11 |
| 270 | 18 | 16 | 13 | 24 | 26 | 5 | 15 | 5 |
| 300 | 6 | 17 | 16 | 21 | 29 | 5 | 30 | 13 |

### Seed 5, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 1 | 0 | 3 | 6 | 4 | 6 | 16 | 9 |
| 60 | 3 | 3 | 4 | 17 | 4 | 1 | 16 | 9 |
| 90 | 2 | 1 | 16 | 21 | 1 | 8 | 11 | 15 |
| 120 | 5 | 4 | 16 | 23 | 1 | 8 | 18 | 15 |
| 150 | 5 | 4 | 16 | 14 | 4 | 14 | 8 | 15 |
| 180 | 2 | 5 | 16 | 17 | 15 | 23 | 11 | 15 |
| 210 | 8 | 2 | 16 | 18 | 28 | 28 | 5 | 15 |
| 240 | 5 | 9 | 16 | 18 | 18 | 28 | 3 | 15 |
| 270 | 5 | 5 | 16 | 18 | 26 | 28 | 15 | 15 |
| 300 | 10 | 19 | 16 | 17 | 26 | 25 | 9 | 20 |

### Seed 6, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 3 | 2 | 9 | 19 | 4 | 7 | 4 | 7 |
| 60 | 3 | 6 | 5 | 20 | 7 | 10 | 16 | 10 |
| 90 | 11 | 16 | 6 | 16 | 10 | 12 | 6 | 24 |
| 120 | 13 | 16 | 5 | 17 | 7 | 29 | 5 | 16 |
| 150 | 6 | 15 | 10 | 17 | 7 | 26 | 5 | 18 |
| 180 | 13 | 13 | 17 | 5 | 7 | 26 | 5 | 19 |
| 210 | 6 | 10 | 17 | 20 | 8 | 29 | 5 | 19 |
| 240 | 10 | 10 | 8 | 29 | 10 | 12 | 5 | 19 |
| 270 | 9 | 15 | 5 | 27 | 10 | 22 | 5 | 19 |
| 300 | 8 | 6 | 23 | 28 | 10 | 14 | 5 | 19 |

### Seed 7, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 4 | 1 | 4 | 15 | 4 | 8 | 5 | 6 |
| 60 | 4 | 4 | 6 | 29 | 7 | 7 | 14 | 20 |
| 90 | 10 | 6 | 6 | 29 | 10 | 9 | 16 | 20 |
| 120 | 17 | 6 | 9 | 29 | 13 | 9 | 16 | 20 |
| 150 | 20 | 6 | 3 | 30 | 13 | 9 | 16 | 20 |
| 180 | 27 | 6 | 6 | 30 | 11 | 9 | 16 | 10 |
| 210 | 27 | 6 | 8 | 30 | 14 | 9 | 16 | 3 |
| 240 | 6 | 6 | 13 | 13 | 17 | 9 | 16 | 5 |
| 270 | 7 | 6 | 13 | 15 | 18 | 9 | 16 | 3 |
| 300 | 16 | 10 | 16 | 25 | 19 | 9 | 16 | 10 |

### Seed 8, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 4 | 0 | 2 | 6 | 4 | 16 | 3 | 10 |
| 60 | 0 | 0 | 6 | 6 | 7 | 6 | 6 | 12 |
| 90 | 6 | 2 | 6 | 6 | 14 | 4 | 15 | 8 |
| 120 | 6 | 2 | 5 | 6 | 23 | 3 | 25 | 14 |
| 150 | 6 | 2 | 5 | 6 | 12 | 0 | 14 | 14 |
| 180 | 5 | 9 | 7 | 9 | 16 | 1 | 19 | 14 |
| 210 | 2 | 11 | 19 | 17 | 14 | 11 | 20 | 12 |
| 240 | 7 | 7 | 23 | 14 | 14 | 4 | 7 | 17 |
| 270 | 7 | 5 | 23 | 23 | 17 | 7 | 13 | 19 |
| 300 | 9 | 8 | 23 | 29 | 21 | 12 | 13 | 13 |
