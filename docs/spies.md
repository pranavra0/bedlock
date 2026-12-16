# Spies vs. Mercs

Pelagic Service Annex is the default map for the two-leg 2v2 mode. Spies recover three of
six data disks and bank them at Dispatch. They can carry one each. A dropped disk can be
recovered before it returns to its rack. Mercs win the round by running down the clock or
exhausting the shared spy lives. Teams swap roles and compare disks banked, with time breaking
a tie when both teams recover all three.

## Play

Choose **Play → Spies vs. Mercs**. Practice fills three seats with bots and pauses with Escape.
Hosting requires the Bedlock server and starts with bot fill. Send the invite to replace bots
with players. Expand **Loadouts** in the pause menu to choose four gadgets for each side and a
merc weapon. An edit takes effect on the next spawn during a live round.

- **Both** use WASD to move, Shift to sprint, Alt to walk quietly, V to cycle vision, and 1–4
  to activate equipment. Hold E near a stationary teammate to treat injuries. X changes the
  mode used for your next compatible deployment. Z sends your room name to your teammate.
  A tracker dart lets the spies intercept those callouts.
- **Spies** use C to crouch and cushion drops. Hold Space while facing a climbable edge. Let go to drop. Click to stun. Hold E behind a guard or while dropping onto one for a takedown.
  Hold E at a disk, then carry it to Dispatch. The Relay breaker opens the
  Dispatch shutter and cuts non-emergency lights and security lasers.
- **Mercs** use F for the flashlight, right mouse to aim, click to fire, Q to strike, and R to
  reload. Change mine modes with X before placing one. Mode 1 is an explosive beam,
  mode 2 detects motion, and mode 3 poisons. Sensors have beam and proximity modes.
  In modes 2 and 3 a flare sticks to a nearby surface.
- The spy remote camera attaches where you aim. Use the same slot again to monitor it, E
  to release its gas, Q to make a distracting noise, and G to leave the feed. Modes 2 and 3 allow deploying another camera
  when one is already installed. Merc security feeds cycle with the equipped slot. Your
  body stays where you entered the feed.

## Routes

The west loop links the Wet Lab and Cold Store. The east loop links Fabrication and
the Pump Room. North Service joins both loops behind the Relay. On the south side,
both loops exit through screened entrances to Dispatch.

Upper Control has a ramp from Cold Store and a second ramp from Fabrication.
Spies can climb the stacked cases on the west side for a third approach. The
Cable Chase links Fabrication and the Pump Room along the east wall. Crouch to
enter it and use E at its grille. The Relay also connects the two ground-floor
loops through offset doors. Cutting power opens its route straight to Dispatch.

The HUD shows the leg, banked disks, spy lives, and your named room at the top.
The lower corners show health, current light exposure for spies, optics, and equipment.
The center prompt and meter show the available interaction and its progress.

See [Annex geometry and routes](../packages/content/match/service-annex.ts) and
[gear tuning](../packages/content/match/infiltration-gear.ts). Pelagic After Hours
can still be opened with `map=pelagic-after-hours` in a practice or host URL.

## Voice

Hosted rooms are invite-only. The host can select **Interceptable radio** before creating
the room. Everyone starts with voice off. Expand **Voice** in the pause menu, accept the
room rule if shown, then choose **Enable voice**. Hold B while playing to talk. The
same menu can change the key and mute or adjust each player's voice volume. Z still sends
text callouts when voice is off or unavailable.

Live teammates hear each other. In an interceptable room, live spies who have enabled
voice can also hear a transmitting merc while a tracker tag is active and neither end
is jammed by chaff. The HUD briefly displays **Intercepted radio**. Focus loss releases
push-to-talk. Disabling voice releases the microphone. Audio travels through the
server's mediasoup worker over WebRTC and Bedlock does not record or transcribe it.

### Hosting voice

Install dependencies with `npm ci`. The mediasoup postinstall prepares its native worker.
On localhost, the worker binds UDP and TCP on `127.0.0.1:2570`. For remote players,
serve the web client over HTTPS with a secure game connection and set
`VOICE_ANNOUNCED_ADDRESS` to the public media address. Forward UDP and TCP on `VOICE_PORT`
(default `2570`) to the server. The announced port is the same as the bind port.
With an announced address the default bind interface is `0.0.0.0`.
Set `VOICE_BIND_ADDRESS` to override the interface. The media port is separate from
the HTTP and Colyseus port. If media setup fails, the room still supports gameplay and
text callouts.
