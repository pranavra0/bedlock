# F0 balance baseline

Eight matches with seeds 1–8 on the checked-in Paradiso map. Each seated eight Normal bots with mixed melee and ran a 240 s scramble, a 5 s transformation and up to 120 s of Titan showdown through the authoritative simulation. T−60 is a measurement point in the scramble.

The stock bots from `bbbf86b` produced the detailed results below. Run `npm run balance -- --seeds 1,2,3,4,5,6,7,8 --jobs 8 --out /tmp/bedlock-f0.md` to measure the bots in the current checkout.

## Bot navigation comparison

One bot retried a capsule route for over 20 seconds with its next waypoint five units above it. Bots now set aside a repeatedly stalled objective for six seconds and choose another. The rerun used the same seeds, seats and difficulty.

| Measure | Stock bots | With stalled-goal cooldown |
| --- | ---: | ---: |
| Route recovery attempts | 19,949 | 16,693 |
| Scramble damage between pilots | 21,163 | 23,194 |
| Scramble kills | 99 | 114 |
| Mean T−60 lead in net patches | 7.9 | 4.6 |
| T−60 leader selected as Titan | 3/8 | 4/8 |
| T−60 leader won as Titan | 2/8 | 2/8 |
| Titan survived | 6/8 | 6/8 |
| Mean positive patches at selection | 15.2 | 14.1 |
| Builds with 25–35 positive patches | 10/64 | 10/64 |

The cooldown reduced recovery attempts by 16% across the batch. Attempts still rose in seeds 5 and 6. Every surviving Titan in the rerun finished with at least 81.7% health. Falls accounted for 93.4% and 98.4% of Titan damage in the two pilots’ wins. These outcomes make the scramble measurements more informative for F1 than the current showdown win rate.

| Seed | Stock recovery attempts | Rerun recovery attempts | Rerun T−60 lead | Rerun T−60 leader became Titan | Rerun winner |
| --- | ---: | ---: | ---: | --- | --- |
| 1 | 3,378 | 1,993 | 8 | Yes | Titan |
| 2 | 2,905 | 2,401 | 13 | Yes | Pilots |
| 3 | 4,069 | 3,326 | 1 | Yes | Pilots |
| 4 | 3,634 | 2,021 | 1 | No | Titan |
| 5 | 894 | 1,526 | 7 | Yes | Titan |
| 6 | 1,600 | 3,000 | 3 | No | Titan |
| 7 | 1,750 | 1,083 | 2 | No | Titan |
| 8 | 1,719 | 1,343 | 2 | No | Titan |

## Scramble lead and match outcome

- The T−60 leader became the Titan in **3/8** matches (37.5%). Its mean lead over second place was **7.9 net patches** (range 1–20). On average it held first place for **40.4 of the final 60 seconds**.

- Titans survived **6/8** showdowns. The T−60 leader won as Titan in **2/8** matches and shared a pilots’ team win in **1/8**. The Titan format can award a team win, so its leader win rates use a different scoring rule from the proposed individual finals.

- Scramble-end builds averaged **15.2 positive patches** (range 0–34). **10/64** reached 25–35 patches, and **29/64** capped at least one kind.

- **3,400 positive patches expired** and **2,461 were picked up**. Damage and deaths accounted for most patches lost from builds. Launches moved 28, parries moved seven, and spikes moved zero. All seven kinds were collected.

| Seed | Round | T−60 leader | Net first / second | Seconds still first | Titan | Scramble-end net | Winner | Titan HP left |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | bot-1 | 39 / 19 | 54.8 | bot-4 | 31 | pilots | 0.0% |
| 2 | 1 | bot-3 | 30 / 15 | 60.0 | bot-3 | 32 | Titan | 87.3% |
| 3 | 1 | bot-1 | 31 / 28 | 60.0 | bot-1 | 31 | Titan | 100.0% |
| 4 | 1 | bot-4 | 32 / 23 | 42.3 | bot-3 | 23 | Titan | 100.0% |
| 5 | 1 | bot-4 | 32 / 30 | 6.0 | bot-7 | 24 | Titan | 97.6% |
| 6 | 1 | bot-0 | 30 / 22 | 60.0 | bot-0 | 34 | pilots | 0.0% |
| 7 | 1 | bot-3 | 28 / 27 | 4.1 | bot-4 | 31 | Titan | 97.5% |
| 8 | 1 | bot-1 | 24 / 19 | 36.3 | bot-7 | 25 | Titan | 98.7% |

## Patch flow and bot activity

Spills count patches removed from a build, including direct parry transfers. Expiry counts uncollected loot whose lifetime ended during the scramble. Combat damage counts resolved operator-on-operator damage, including armor. Route recoveries count repeated attempts as the bot replans.

| Seed | Round | Pilot damage | Kills | Route recoveries | Damage spill | Launch | Spike | Parry | Death | Bounty death | Rig overflow | Direct steals | Expired + | Expired down | Expired other |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1 | 2767 | 14 | 3378 | 98 | 0 | 0 | 0 | 98 | 0 | 0 | 0 | 395 | 0 | 12 |
| 2 | 1 | 2955 | 16 | 2905 | 82 | 4 | 0 | 1 | 99 | 0 | 5 | 1 | 451 | 0 | 16 |
| 3 | 1 | 1775 | 10 | 4069 | 39 | 3 | 0 | 0 | 18 | 20 | 0 | 0 | 387 | 2 | 12 |
| 4 | 1 | 1703 | 7 | 3634 | 61 | 9 | 0 | 0 | 75 | 0 | 0 | 0 | 400 | 0 | 11 |
| 5 | 1 | 3968 | 17 | 894 | 154 | 2 | 0 | 2 | 148 | 0 | 0 | 2 | 468 | 2 | 13 |
| 6 | 1 | 3167 | 15 | 1600 | 117 | 3 | 0 | 0 | 125 | 0 | 1 | 0 | 455 | 2 | 14 |
| 7 | 1 | 2038 | 9 | 1750 | 68 | 7 | 0 | 3 | 44 | 0 | 4 | 3 | 438 | 0 | 14 |
| 8 | 1 | 2790 | 11 | 1719 | 88 | 0 | 0 | 1 | 75 | 21 | 1 | 1 | 406 | 1 | 11 |

| Kind | Positive pickups | Positive stacks at selection | Capped builds | Winning Titans with this top capped kind |
| --- | --- | --- | --- | --- |
| lift | 318 | 115 | 5 | 0 |
| thrust | 381 | 155 | 14 | 1 |
| turn | 365 | 162 | 9 | 3 |
| edge | 359 | 137 | 12 | 4 |
| weight | 332 | 139 | 9 | 1 |
| stride | 395 | 143 | 20 | 1 |
| drone | 311 | 120 | 5 | 1 |
| No capped kind | — | — | — | 0 |

A Titan’s top capped kind is its largest capped stack at selection. Tied kinds each receive credit.

## Rigs at selection

| Rig | Pickups | Selection builds | Selection share | Titans selected | Titan wins | Pilots’ team wins |
| --- | --- | --- | --- | --- | --- | --- |
| standard | — | 45 | 70.3% | 1 | 1 | 9 |
| kite | 8 | 3 | 4.7% | 0 | 0 | 1 |
| anchor | 13 | 4 | 6.3% | 3 | 3 | 1 |
| tether | 14 | 5 | 7.8% | 0 | 0 | 1 |
| comet | 1 | 0 | 0.0% | 0 | 0 | 0 |
| keel | 29 | 7 | 10.9% | 4 | 2 | 2 |

Team win credit uses each winning pilot’s scramble-end rig. The rig matrix needs multiple finals with individual placements.

## Positive patches by pilot over time

The tables use seat order and count positive stacks. Selection uses net stacks and the shipped kill, death and seeded tie breakers.

### Seed 1, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 3 | 10 | 5 | 9 | 4 | 7 | 6 | 6 |
| 60 | 11 | 4 | 12 | 12 | 7 | 12 | 11 | 2 |
| 90 | 8 | 23 | 6 | 21 | 10 | 12 | 18 | 7 |
| 120 | 11 | 27 | 12 | 21 | 10 | 12 | 18 | 8 |
| 150 | 18 | 38 | 12 | 9 | 5 | 12 | 18 | 7 |
| 180 | 19 | 39 | 7 | 6 | 8 | 12 | 18 | 7 |
| 210 | 14 | 39 | 24 | 10 | 8 | 13 | 18 | 7 |
| 240 | 16 | 19 | 13 | 13 | 31 | 19 | 18 | 7 |

### Seed 2, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 3 | 1 | 0 | 1 | 6 | 6 | 4 | 6 |
| 60 | 3 | 10 | 6 | 2 | 11 | 4 | 4 | 5 |
| 90 | 2 | 9 | 12 | 8 | 5 | 13 | 5 | 4 |
| 120 | 3 | 13 | 9 | 8 | 15 | 13 | 7 | 7 |
| 150 | 5 | 8 | 12 | 23 | 18 | 13 | 7 | 9 |
| 180 | 5 | 6 | 15 | 30 | 5 | 8 | 7 | 9 |
| 210 | 4 | 8 | 8 | 32 | 6 | 4 | 7 | 9 |
| 240 | 4 | 5 | 16 | 32 | 7 | 6 | 8 | 9 |

### Seed 3, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 22 | 4 | 0 | 11 | 7 | 2 | 3 | 2 |
| 60 | 24 | 3 | 10 | 11 | 21 | 0 | 8 | 1 |
| 90 | 27 | 11 | 20 | 11 | 21 | 3 | 9 | 0 |
| 120 | 27 | 23 | 20 | 11 | 21 | 3 | 9 | 4 |
| 150 | 27 | 27 | 25 | 11 | 23 | 1 | 9 | 5 |
| 180 | 27 | 31 | 28 | 11 | 23 | 2 | 9 | 9 |
| 210 | 27 | 31 | 6 | 11 | 23 | 5 | 9 | 13 |
| 240 | 27 | 31 | 8 | 11 | 21 | 0 | 9 | 9 |

### Seed 4, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 3 | 2 | 0 | 7 | 2 | 6 | 0 | 6 |
| 60 | 3 | 2 | 0 | 14 | 6 | 6 | 9 | 17 |
| 90 | 3 | 2 | 3 | 15 | 9 | 12 | 9 | 26 |
| 120 | 3 | 8 | 4 | 13 | 21 | 15 | 9 | 28 |
| 150 | 3 | 11 | 7 | 23 | 25 | 17 | 10 | 27 |
| 180 | 3 | 5 | 7 | 23 | 32 | 17 | 19 | 13 |
| 210 | 3 | 11 | 7 | 23 | 32 | 17 | 12 | 28 |
| 240 | 3 | 7 | 20 | 23 | 16 | 17 | 15 | 13 |

### Seed 5, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 1 | 0 | 3 | 6 | 4 | 6 | 16 | 9 |
| 60 | 0 | 6 | 14 | 19 | 4 | 15 | 17 | 6 |
| 90 | 2 | 14 | 15 | 29 | 9 | 18 | 18 | 12 |
| 120 | 8 | 21 | 7 | 31 | 14 | 17 | 20 | 8 |
| 150 | 3 | 9 | 7 | 15 | 21 | 17 | 15 | 25 |
| 180 | 30 | 15 | 7 | 17 | 32 | 16 | 17 | 24 |
| 210 | 33 | 20 | 7 | 6 | 21 | 24 | 20 | 24 |
| 240 | 13 | 11 | 7 | 24 | 19 | 24 | 14 | 24 |

### Seed 6, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 3 | 2 | 9 | 19 | 4 | 7 | 4 | 7 |
| 60 | 3 | 8 | 5 | 8 | 7 | 14 | 16 | 8 |
| 90 | 1 | 8 | 8 | 11 | 9 | 10 | 14 | 27 |
| 120 | 0 | 5 | 14 | 17 | 11 | 14 | 14 | 14 |
| 150 | 20 | 3 | 15 | 20 | 13 | 11 | 14 | 19 |
| 180 | 30 | 3 | 19 | 19 | 12 | 4 | 14 | 22 |
| 210 | 34 | 3 | 22 | 17 | 6 | 5 | 15 | 23 |
| 240 | 34 | 3 | 15 | 7 | 6 | 4 | 16 | 27 |

### Seed 7, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 4 | 1 | 4 | 15 | 4 | 8 | 5 | 6 |
| 60 | 7 | 13 | 6 | 29 | 12 | 8 | 11 | 17 |
| 90 | 5 | 16 | 15 | 29 | 10 | 8 | 14 | 27 |
| 120 | 9 | 16 | 14 | 29 | 10 | 8 | 14 | 31 |
| 150 | 12 | 17 | 19 | 29 | 10 | 8 | 14 | 31 |
| 180 | 18 | 21 | 11 | 28 | 27 | 8 | 14 | 11 |
| 210 | 18 | 26 | 13 | 26 | 28 | 8 | 14 | 5 |
| 240 | 18 | 27 | 15 | 26 | 31 | 8 | 14 | 7 |

### Seed 8, round 1

| Scramble seconds | bot-0 | bot-1 | bot-2 | bot-3 | bot-4 | bot-5 | bot-6 | bot-7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 30 | 4 | 0 | 2 | 6 | 4 | 16 | 3 | 10 |
| 60 | 1 | 0 | 2 | 6 | 7 | 15 | 3 | 18 |
| 90 | 2 | 0 | 13 | 6 | 7 | 11 | 3 | 25 |
| 120 | 6 | 0 | 15 | 6 | 7 | 12 | 12 | 11 |
| 150 | 9 | 17 | 15 | 6 | 3 | 5 | 5 | 20 |
| 180 | 7 | 24 | 12 | 6 | 13 | 11 | 16 | 19 |
| 210 | 3 | 25 | 12 | 6 | 17 | 14 | 19 | 17 |
| 240 | 19 | 15 | 12 | 6 | 9 | 15 | 23 | 25 |
