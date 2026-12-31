# Netcode: the client

The server decides everything: positions, HP, cooldowns, scores. The client sends what the player *wants* and has one job, which is to hide the time it takes to hear back. The code is in `packages/game-client`.

```
 keys, mouse ──► 30 Hz tick ──► InputMsg ───────────────► server (30 Hz)
                     │                                        │
                     ▼                                        │ ArenaState, 20 Hz
              predict with game-core ◄── reconcile ◄──────────┤
                     │                                        ▼
                     ▼                              snapshot buffer (120 to 200 ms)
              own character: now                    everyone else: the past
```

## Input (`FixedTicker`, `Controls`)

An accumulator turns display frames into exactly 30 client ticks a second, whatever the refresh rate. Each tick sends one `InputMsg`, even when no key is pressed, because the server spends one credit per input and earns 30 a second. After a long pause at most 6 ticks are caught up, which is all the server would accept.

The ticks stop when no state has arrived for 500 ms. The network has stalled then, and everything sent meanwhile would arrive at once: useless, because the server applies at most 6 late inputs, and dangerous, because it kicks a player for more than 60 messages in a second.

A key tapped between two ticks still counts. An action that is clearly on cooldown is not sent; from 3 ticks before it is ready it is, since the server may apply the input slightly later than predicted.

## The time of a frame (`MatchGame`)

Everything on screen moves by the time the browser gives each frame (the argument of `requestAnimationFrame`), which is as even as the display. `performance.now()` in the callback is not: the callback can run 10 ms late when something else is busy, and each step would be too long or too short by that much.

## Prediction and reconciliation (`Predictor`)

Each input is applied at once with `game-core`'s `stepWithActions`, the function the server runs, and kept as *pending*. When a state arrives:

1. The player is reset to the server's position.
2. Pending inputs with `seq ≤ lastProcessedSeq` are dropped.
3. The rest are applied again.

If client and server agree, nothing visible happens. The tick of the simulation is the state's `serverTick` plus one per pending input, so cooldowns are judged at the tick the server will use.

- The other players take part as obstacles, where the last state had them. Bumping into someone who is moving can therefore cause a small correction.
- Damage is never predicted.
- Outside the `playing` phase the server confirms inputs without applying them, so nothing is predicted.

**Drawing.** Between ticks the character is drawn part of the way to where the held keys lead, so it moves in the first frame after a key press. Corrections move the simulated position at once, while the drawn one follows within about 100 ms (`CorrectionSmoother`). A correction of more than one player's width (40 units) is shown immediately. In 3D the same is done when the mouse turns somebody who runs.

**Soft starts and stops (`Glide`).** In the game a player has their full speed from one tick to the next, and the whole picture would jerk with every key. So the drawn place follows the real one as if on a spring. Whoever stands still or runs straight on is drawn exactly where they are. For about a tenth of a second after a start or a stop they are at most 5 units behind, and 10 after turning back, which is no more than a tick's way. The mouse isn't softened: it turns the camera in the same frame.

## The server's clock (`ServerClock`)

The estimate is the latest `serverTick` plus the time since it arrived. Used directly it would jump with every early or late patch, and so would everyone drawn by it. The client smooths the difference between the two clocks instead: each patch counts for 5 %, as at most 50 ms early or late.

## Interpolation (`SnapshotBuffer`)

Other players are drawn at `estimated server tick − 120 ms`, between the two snapshots around that moment. If there is no newer snapshot, they go on in a straight line for 1 tick at most. The debug overlay counts these underruns.

**Nobody stops dead (`Playback`).** The tick that is drawn follows the one that should be, but never jumps to it. When the snapshots run out, time for the others slows down until it stands still, and afterwards it runs up to 2.5 times as fast until it has caught up. So everybody hurries along the way they really took, where they would otherwise stop and be somewhere else in the next frame. Their shots and doors are drawn at the same tick, and `viewTick` is this one as well, so the server still judges what the shooter saw.

**Rounded corners.** Everyone is drawn in the middle of where they are from 1.5 ticks before the drawn moment to 1.5 ticks after it, and turns as softly. Somebody who runs straight on is exactly where they were then. At a corner they are at most 4 units off, or 8 where they turn back; a head measures 24.

**The delay adapts (`InterpDelay`).** 120 ms is enough for a server that sends evenly. One with little CPU, as on Render's free plan, sends some states late, and everybody would stop and jump each time. So the client notes how long a delay each state of the last 10 s would have needed, leaves out the worst two, and moves the delay there slowly, up to 200 ms. The debug overlay shows it.

Every input carries `viewTick`, the tick at which the others were on screen, rounded to a whole number. The server uses it to judge a shot against what the shooter saw. The server caps this at 300 ms, so above about 180 ms RTT a shot has to lead its target, or above about 100 ms while the delay is at its longest. It also caps it at the RTT plus 187 ms, so at the longest delay a shot can be judged up to 13 ms late.

`?interp=` changes the delay only here, and it then stays the same. The server's cap assumes its own `INTERP_DELAY` of 120 ms.

## Shots

The laser of the player's own shot appears in the frame its input is applied. HP changes only when a state says so. The server doesn't announce other players' shots; the client recognises them by a jump in `fireReadyAt` and draws them when the interpolated time gets there.

That is the laser. Guns fire bullets, which take time to arrive.

## Bullets (`BulletTracks`)

The server sends one message when a bullet starts and one when it ends, and no positions in between. The client works those out with `bulletDistance` from `game-core`, the same speed, drag and range the server uses.

**Other players' bullets** fly at the tick the other players are drawn at, so each leaves the gun on screen. The server gives a new bullet a head start of up to 3 ticks for its shooter's delay; on screen the bullet starts at the gun and catches up within about 100 ms.

**The player's own bullets** appear in the frame their input is applied, before the server knows of them:

- The start message has no `seq`. The server handles inputs in order and one shot per tick at most, so a start belongs to the oldest shot without one. The bullet then moves over to the server's path, which has the real spread, without a jump. The bullets of a shotgun each take the nearest path.
- A start is always sent before the state that confirms its input. If a state confirms the input and there was no start, the server refused the shot: the bullet disappears.
- A bullet that reaches somebody on screen is hidden for one round trip plus 100 ms, until the server has had time to say whether it hit. If it didn't, it flies on. An impact is only drawn when the server has sent it, and HP only changes with a state.

Ammo, reloading and recoil are part of `game-core`'s player state, so they are predicted and reconciled like cooldowns. After a reconnection the client forgets its bullets, and the server sends those in flight again.

## Reconnection (`ArenaConnection`)

When the connection drops, or no state has arrived for 5 s, the client tries again every 0.25 to 1.5 s for 20 s, as long as the server holds the slot. No input is sent meanwhile. Back online, it drops its pending inputs, clock and snapshots and starts again from the next state. The slot is held for the connection, so no new game token is needed. Closing or leaving the page gives up the slot at once.

## Latency simulator (`DelayLine`, `tapTransport`)

`?rtt=150&jitter=30&stall=2` puts a queue in each direction between the Colyseus SDK and its WebSocket.

- `rtt` is split evenly between the directions.
- `jitter` adds or takes away up to that many ms per message.
- `stall` is the chance, in percent, that a message is held for one more `rtt`, together with everything behind it, as TCP does while it retransmits.

Messages are **never dropped or reordered**, because a lost patch would corrupt the state. The only exception is a closed connection, which loses what was still being sent, as a real one does. The handshake itself is not delayed.

## 3D mode (`src/fps`)

`MatchGame` has what both modes share: the connection, the ticks, the server's clock and the debug numbers. `Game` is Classic and `Game3d` is 3D. The page loads only the one it needs, so Classic comes without Three.js and 3D without PixiJS.

The netcode is the same idea with a third axis:

- **The map** is the one that the first state names (`mapId`). A page that doesn't know it is older than the server, and asks for a refresh.
- **Prediction (`Predictor3d`)** runs `game-core`'s `stepWithActions3d`, with jumps, ramps, ammo, reloading, doors and the scope, which slows its user. Players don't block each other in 3D, so on a steady connection there are no corrections at all. The mouse turns the camera in the same frame, and never waits for a tick.
- **Doors** come with every state. The player's own use of one is predicted, and it stops them in the same tick. If somebody else closes one in front of them, they learn of it half a round trip later and are put back once. `PositionSmoother` makes that one smooth step, for up to 120 units.
- Someone who is out keeps looking around from where they fell.

In both modes the zone shrinks a few times in a match, from one tick to the next. Its edge is drawn closing in for 0.7 s (`ZoneEdge`), and the warning to somebody outside doesn't wait for that.

### Shots (`ShotTracks3d`)

A shot in 3D is over in the tick it is fired. The server sends one `shots` message per tick, with where each pellet ended, and nothing has to be followed or remembered.

- **The player's own** are drawn in the frame of the click: flash, tracer, sound and the mark on the wall, along the path that `game-core` gives them here. Only the spread is a guess, since the server draws it. When the message comes, the marks move to where the shot really went. A message has no `seq`: as with Classic's bullets it answers the oldest shot without one, and a shot whose input is confirmed without a message was refused, so its marks go.
- **Hits** are never guessed. A shot at somebody on screen ends there and says nothing. The hit mark, its sound and the damage come with the message. The damage is worked out with `game-core`'s `damageAt`, up to the HP the target had left.
- **Everyone else's** are drawn at the tick the other players are drawn at, so they leave the gun on screen.
- Every input carries `viewTick`, as in Classic. The server judges a shot against where the others and the doors were then.

**Recoil.** The server adds the recoil's climb to every shot itself. The camera shows the same climb (`recoilOffset3d`), so the middle of the screen is where the next shot goes, but the `yaw` and `pitch` that are sent are the mouse's alone. The crosshair opens as far as `spreadOf` says.

### What it looks like

The models, materials and the sky are in `apps/web/public/3d`, all of them public domain; its README says where they come from. `loadAssets` fetches them (6 MB) while the player is connecting. If one can't be loaded, or it takes over 25 s, the match goes on with plain colours and simple shapes. All shaders are compiled then, too, and everything is drawn once, because the first gun or flash of a match would stop the picture otherwise. This happens in the background, so the page can still show that the server refused it. A browser without WebGL 2 is told so before anything is downloaded.

- **What is seen is what stops a shot.** `scenery.ts` turns the boxes of a map into houses, battlements, crates and containers. Each keeps its exact outline. What is added sticks out by 3 units at most, or is out of reach. Tests check this for every map, so a new map needs no scenery of its own.
- **People** (`operator.ts`) run, aim and fall with the model's own moves. Both hands are put on the gun afterwards, and the body is moved so that the head is where shots hit it.
- **Light.** The map's shadows are drawn once. `surfaceMaterials.ts` darkens places that see little of the sky. Only guns and gear reflect it, since that is the expensive part.
- **Speed.** The walls are drawn twice, first only their depth, so that nothing hidden is painted. Whoever is out of view isn't posed, and Three.js doesn't work out their parts either (`HideableGroup`). It only does so for the bones that a pose needs next.
- **Fewer pixels.** A computer that is late with more than 3 of 30 frames gets fewer pixels, down to 60 % each way, and more again when it can (`Sharpness`). Frames on which the page itself has worked for long don't count, since fewer pixels wouldn't help them. The canvas keeps its size: only a corner of it is drawn, and the browser enlarges that. Every change of the size would stop the page for 20 to 60 ms.

## Debug overlay

Two of its numbers are estimates, since the server doesn't send them:

- **Server tick time** is the time between patches divided by the ticks between them. It shows a server that can't keep up, but not how busy a healthy one is.
- **Rewind of the last shot** applies the server's formula to the client's own RTT. Classic's laser only: its bullets are never rewound, they get a head start instead.

## Measured

`__tests__/smoothness.test.ts` checks every frame of a player walking for 2 minutes at 60 Hz. With 150 ms RTT and 30 ms jitter, over 99 % of frames move within 20 % of an even step, with no underruns. With 2 % stalls players hesitate during the stalls: a stall adds 150 ms, and the buffer holds 120.

`__tests__/weapons.test.ts` fires every gun for 40 s at `?rtt=150&jitter=30&stall=2`, against a server that runs `game-core`'s own bullets. Over 97 % of the bullet steps between two frames are even.

`__tests__/fps-netcode.test.ts` does the 3D mode: 12 s of running, jumping, ramps and walls at a steady 150 ms need no correction, and with 30 ms jitter fewer than 5 % of the states move the player by more than 1 unit. A player who opens and closes a door and walks through needs none either. At `?rtt=150&jitter=30`, over 95 % of the pistol's shots at the body of a running player, as drawn, are hits, with time between the shots for the gun to settle.
