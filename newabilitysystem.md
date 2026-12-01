# BEDLOCK — Ability Combat Specification

## 1. Objective

Augment existing Bedlock gameplay with mechanically distinct, interchangeable abilities that substantially change how players approach combat, while preserving and expanding the variety of guns available to pilots.

Guns and abilities are complementary parts of the combat loadout. Preserve the existing gun system and its role in combat; add abilities alongside it. Preserve the existing game mode, progression, movement, sword combat, supply drops and mech finale.

**Simple primitives. Complex interactions.**

## 2. Design principles

- Abilities introduce new tactical options, not merely different damage outputs.
- Every powerful action has meaningful counterplay.
- Different ability combinations support different ways to win.
- Depth emerges from shared mechanics rather than scripted combinations.
- Abilities remain useful across varied combat situations.
- Mechanical variety takes priority over ability count.

## 3. Ability system

Each pilot has four interchangeable ability slots in addition to their existing gun loadout, permanent sword and rocket boots. Guns retain their own equipment, firing, ammunition and balancing rules; ability cooldowns do not replace or consume gun resources.

Abilities have unlimited uses, governed exclusively by individual cooldowns.

There is no energy, mana, ammunition or shared casting resource.

Balance abilities through:

- Cooldown.
- Range.
- Damage.
- Activation time.
- Duration.
- Spatial coverage.
- Execution difficulty.
- Vulnerability and counterplay.

Powerful abilities should create meaningful opportunities for opponents when unavailable.

## 4. Controls

| Input | Action |
|---|---|
| WASD | Existing movement |
| Space | Jump |
| Shift | Rocket propulsion |
| F | Existing sword attacks |
| LMB | Fire current gun |
| RMB | Aim |
| R | Reload current gun |
| E | Switch gun slots |
| G / backtick | Drop secondary gun |
| 1–4 | Cast the ability in that slot |
| V + 1–4 | Replace that ability slot beside a pickup |

Targeting behavior depends on the ability: directional, targeted, positional or self-centered.
Easy-cast abilities show their slot key beside a valid target. Pressing that key applies the effect immediately. Anchor uses easy cast within 18m, with line of sight and a target near the player's aim.

Keep gun controls distinct from ability controls. Ability pickups equip into ability slots independently of the gun slots. Preserve existing movement, gun and sword mechanics.

## 5. Shared primitives

Abilities compose a small set of reusable operations.

| Primitive | Function |
|---|---|
| Damage | Reduce health |
| Projectile | Travel through space and collide |
| Impulse | Modify velocity |
| Field | Apply effects within a volume |
| Barrier | Intercept attacks |
| Reflect | Redirect projectiles and transfer ownership |
| Displace | Reposition an entity |
| Modifier | Temporarily alter an existing property |

Primitives interact through consistent collision, ownership, duration and stacking rules.

Prefer combining existing primitives over introducing ability-specific exceptions.

## 6. Initial abilities

Values are provisional.

| Ability | Behavior | Cooldown |
|---|---|---:|
| **Pulse** | Fast energy projectile; 12 damage | 0.45s |
| **Rail** | Piercing projectile; 35 damage; 0.65s windup | 4s |
| **Mirror** | Frontal projectile reflection for 0.75s | 5s |
| **Repulse** | Radial outward impulse within 6m | 4s |
| **Gravity Well** | Field pulling entities toward its center; 7m radius; 2s duration | 8s |
| **Anchor** | Easy cast that disables a marked enemy's rocket propulsion for 1.25s | 6s |
| **Rift** | Directional teleport up to 10m, preserving momentum | 5s |
| **Meteor** | Airborne dive with 30 area damage on impact | 6s |

### Interaction rules

- Impulses modify existing velocity.
- Gravity Well affects its caster and opponents.
- Reflection transfers projectile ownership without increasing damage.
- Reflected projectiles can be reflected again.
- Barriers do not intercept swords or spatial fields.
- Anchor preserves momentum and cannot stack.
- Rift cannot cross solid geometry and grants no invulnerability.
- Meteor follows collision-valid movement.
- Geometry obstructs attacks and targeting.
- Invalid casts do not trigger cooldowns.
- Replacing and reacquiring abilities cannot reset cooldowns.

## 7. Emergent interactions

| Interaction | Tactical outcome |
|---|---|
| Gravity Well + Meteor | Concentrate opponents for an area attack |
| Repulse + Anchor | Displace opponents and restrict recovery |
| Mirror + enemy Rail | Weaponize an opponent's attack |
| Rift + Sword | Create unexpected melee attack angles |
| Gravity Well + Sword | Manipulate enemy trajectories |
| Repulse + Rocket propulsion | Create separation and reposition |

These interactions emerge from simulation rules. No explicit combo bonuses or prescribed ability pairings.

## 8. Ability acquisition

Integrate both guns and abilities into the existing dropship and supply capsule system. Drops should provide meaningful variety in both categories, so acquiring abilities does not replace opportunities to find or choose guns.

- Keep existing gun drops, including secondary weapon drops, and add ability pickups to the loot pool.
- Preserve existing delivery, destruction and loot behavior for gun and ability drops.
- Keep multiple secondary gun types represented in the drop pool; ability drops are additional options, not substitutes for gun variety.
- Start with the existing rifle and empty secondary gun slot, plus Pulse, Mirror and two empty ability slots.
- Display ability identity before collection.
- Fill empty slots before requiring replacement.
- Allow players to replace equipped abilities.
- Prohibit duplicate equipped abilities.
- Draw guns and abilities from seeded loot pools, with drop opportunities for both throughout a match.
- Keep gun offerings in the weapon shop and add ability offerings alongside them.
- Keep weapon replacement rules scoped to the gun slots and ability replacement rules scoped to the ability slots; collecting one category never silently replaces an item in the other.

Preserve existing chip, credit, health and match progression systems.

## 9. Existing game mode

Retain the current free-for-all and subsequent mech battle.

During the free-for-all, players acquire guns, abilities and existing upgrades.

During the mech finale, pilots retain their acquired abilities and cooperate against the mech.

The mech retains its existing combat kit. Ability interactions must respect its scale and combat profile.

- Damage applies normally.
- Displacement scales with target mass.
- Movement modifiers respect mech-specific resistance.
- The mech cannot be permanently immobilized through coordinated ability use.

Use general entity properties to determine interactions rather than arbitrary ability immunities.

## 10. Build diversity

Abilities should enable distinct strategies without explicit classes.

| Strategy | Primary advantage |
|---|---|
| Artillery | Range and burst damage |
| Duelist | Mobility and melee |
| Controller | Spatial manipulation |
| Trickster | Reflection and redirection |
| Brawler | Displacement and close combat |
| Support | Defense and coordinated attacks |

No ability should be universally mandatory. No build should answer every situation.

Utility abilities must remain competitive choices against direct damage abilities.

## 11. Combat presentation

- Distinct visual and audio identity for each ability.
- Readable activation, trajectory and impact.
- Clear field boundaries.
- Visible cooldown indicators for all equipped abilities.
- Telegraph powerful attacks.
- Minimize prolonged loss of control and visual clutter.

## 12. Implementation

Extend existing systems rather than replace them.

1. Add ability slots, activation and cooldown tracking.
2. Extend shared combat primitives.
3. Implement initial abilities.
4. Integrate gun and ability pickups into supply drops and the weapon shop.
5. Update HUD and combat presentation.
6. Extend bot ability selection and usage.
7. Validate interactions with existing progression and mech combat.
8. Playtest and tune.

Ability definitions remain data-driven. Simulation remains authoritative. Bots obey player-equivalent rules.

## 13. Validation

- Abilities substantially change how encounters are played.
- Different builds require different counterstrategies.
- Players discover emergent combinations.
- Defensive abilities create offensive opportunities.
- Cooldown timing creates meaningful decisions.
- Utility abilities compete with damage abilities.
- Both free-for-all and mech combat benefit from ability diversity.
- Existing movement and combat responsiveness are preserved.

Remove or redesign abilities that lack distinct tactical purpose.

**Depth is measured by meaningful decisions, not ability count.**
