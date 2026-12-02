# Task: Rework Sliding in Bedlock



Implement a rework of the existing sliding mechanic. The goal is to make sliding a skill-based, momentum-dependent mechanic with meaningful risk/reward, taking inspiration from Deadlock.

Read through the existing movement, combat, and rendering systems before making changes. Build on the existing architecture rather than introducing redundant systems.

## 1. Fix crouch and airborne animations

Currently, crouching in midair shrinks the entire player model. This is caused by the renderer scaling the model according to the collision capsule height.

- Remove posture-dependent model scaling.
- Implement a natural crouching pose on the ground and a tucked-leg pose in the air.
- Ensure the sliding animation only plays during an actual grounded slide.
- Preserve smooth animation transitions, character proportions, and hitbox alignment.
- Reuse existing skeletal animations where possible.

**Start in:** `apps/client/rendering.ts`

## 2. Rework slide eligibility and momentum

Sliding is currently too accessible and forgiving. Players should have to earn a slide through movement rather than simply pressing crouch.

- Require sufficient existing momentum to initiate a slide.
- Prevent stationary and low-speed slide initiation, including on slopes.
- Allow downhill slopes, rocket boosts, and fast landings to reward momentum preservation.
- Increase slide friction and reduce steering authority.
- End slides when momentum drops below the exit threshold, the player releases crouch, or ground contact is lost.
- Remove any mantle logic that artificially grants slide-entry momentum.
- Do not introduce arbitrary cooldowns or stamina systems.

Use the following tuning as an initial baseline:

```ts
slideStartSpeed: 7.5,
slideDownhillStartSpeed: 5.5,
slideEndSpeed: 5.0,
slideFriction: 4.5,
slideSteer: 3.5,
```

Playtest and adjust these values as necessary. Ordinary running slides should be relatively short, while high-momentum slides should be significantly more rewarding.

**Start in:** `packages/shared/movement/pilot.ts` and `packages/shared/movement/locomotion.ts`

## 3. Fix sliding ammunition

Currently, sliding allows players to fire even when their magazine is empty.

- Require at least one round in the active magazine before allowing any shot.
- Valid slides should prevent ammunition consumption, not bypass ammunition requirements.
- Empty magazines must complete a reload before firing.
- Ensure sliding does not cancel or prevent necessary empty-magazine reloads.
- Only display the infinity symbol in the HUD when the active weapon actually has infinite-ammo eligibility.
- Preserve existing weapon fire rates and switching restrictions.

**Start in:** `packages/shared/combat/weapons.ts` and `apps/client/ui.ts`

## Implementation requirements

- Keep gameplay logic authoritative and within the shared simulation.
- Maintain client/server prediction and reconciliation compatibility.
- Avoid unrelated refactors, dependencies, or changes to other mechanics.
- Add regression tests for slide eligibility, airborne transitions, momentum loss, and ammunition behavior.
- Use your discretion when resolving implementation details not explicitly specified above.

  ---

  pls test when ur done 
