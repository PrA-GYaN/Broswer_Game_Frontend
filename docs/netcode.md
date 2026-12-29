# Netcode: the client

The server decides everything: positions, HP, cooldowns, scores. The client sends what the player *wants* and has one job, which is to hide the time it takes to hear back. The code is in `packages/game-client`.

```
 keys, mouse ──► 30 Hz tick ──► InputMsg ───────────────► server (30 Hz)
                     │                                        │
                     ▼                                        │ ArenaState, 20 Hz
              predict with game-core ◄── reconcile ◄──────────┤
                     │                                        ▼
                     ▼                              snapshot buffer (120 ms)
              own character: now                    everyone else: the past
```

## Input (`FixedTicker`, `Controls`)

An accumulator turns display frames into exactly 30 client ticks a second, whatever the refresh rate. Each tick sends one `InputMsg`, even when no key is pressed, because the server spends one credit per input and earns 30 a second. After a long pause at most 6 ticks are caught up, which is all the server would accept.

The ticks stop when no state has arrived for 500 ms. The network has stalled then, and everything sent meanwhile would arrive at once: useless, because the server applies at most 6 late inputs, and dangerous, because it kicks a player for more than 60 messages in a second.

A key tapped between two ticks still counts. An action that is clearly on cooldown is not sent; from 3 ticks before it is ready it is, since the server may apply the input slightly later than predicted.

## Prediction and reconciliation (`Predictor`)

Each input is applied at once with `game-core`'s `stepWithActions`, the function the server runs, and kept as *pending*. When a state arrives:

1. The player is reset to the server's position.
2. Pending inputs with `seq ≤ lastProcessedSeq` are dropped.
3. The rest are applied again.

If client and server agree, nothing visible happens. The tick of the simulation is the state's `serverTick` plus one per pending input, so cooldowns are judged at the tick the server will use.

- The other players take part as obstacles, where the last state had them. Bumping into someone who is moving can therefore cause a small correction.
- Damage is never predicted.
- Outside the `playing` phase the server confirms inputs without applying them, so nothing is predicted.

**Drawing.** Between ticks the character is drawn part of the way to where the held keys lead, so it moves in the first frame after a key press. Corrections move the simulated position at once, while the drawn one follows within about 100 ms (`CorrectionSmoother`). A correction of more than one player's width (40 units) is shown immediately.

## The server's clock (`ServerClock`)

The estimate is the latest `serverTick` plus the time since it arrived. Used directly it would jump with every early or late patch, and so would everyone drawn by it. The client smooths the difference between the two clocks instead: each patch counts for 5 %, as at most 50 ms early or late.

## Interpolation (`SnapshotBuffer`)

Other players are drawn at `estimated server tick − 120 ms`, between the two snapshots around that moment. If there is no newer snapshot, they go on in a straight line for 1 tick and then stop. The debug overlay counts these underruns.

Every input carries `viewTick`, the tick at which the others were on screen, rounded to a whole number. The server uses it to judge a shot against what the shooter saw. The server caps this at 300 ms, so above about 180 ms RTT a shot has to lead its target.

`?interp=` changes the delay only here. The server's cap assumes its own `INTERP_DELAY` of 120 ms.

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

- **Prediction (`Predictor3d`)** runs `game-core`'s `stepWithActions3d`, with jumps, ramps, ammo and reloading. Players don't block each other in 3D, so on a steady connection there are no corrections at all. The mouse turns the camera in the same frame, and never waits for a tick.
- **Bullets (`BulletTracks3d`)** follow `game-core`'s `bulletAt3d`, which has drag and gravity. The client knows the map, so it works out where each path meets a wall and draws nothing beyond. The server lets bullets start at the eye. On screen the player's own start at the gun, and move over to the real path within about 100 ms.
- There is no `viewTick`, because there is no laser: the server never rewinds in 3D.
- Someone who is out keeps looking around from where they fell.

Everything is made in code: models, textures and sounds. All shaders are compiled while the player is still connecting, because compiling one during a match stops the picture.

## Debug overlay

Two of its numbers are estimates, since the server doesn't send them:

- **Server tick time** is the time between patches divided by the ticks between them. It shows a server that can't keep up, but not how busy a healthy one is.
- **Rewind of the last shot** applies the server's formula to the client's own RTT. Laser only: bullets are never rewound, they get a head start instead.

## Measured

`__tests__/smoothness.test.ts` checks every frame of a player walking for 2 minutes at 60 Hz. With 150 ms RTT and 30 ms jitter, over 99 % of frames move within 20 % of an even step, with no underruns. With 2 % stalls players hesitate during the stalls: a stall adds 150 ms, and the buffer holds 120.

`__tests__/weapons.test.ts` fires every gun for 40 s at `?rtt=150&jitter=30&stall=2`, against a server that runs `game-core`'s own bullets. Over 97 % of the bullet steps between two frames are even.

`__tests__/fps-netcode.test.ts` does the 3D mode: 12 s of running, jumping, ramps and walls at a steady 150 ms need no correction, and with 30 ms jitter fewer than 5 % of the states move the player by more than 1 unit.
