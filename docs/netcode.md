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

## Reconnection (`ArenaConnection`)

When the connection drops, or no state has arrived for 5 s, the client tries again every 0.25 to 1.5 s for 20 s, as long as the server holds the slot. No input is sent meanwhile. Back online, it drops its pending inputs, clock and snapshots and starts again from the next state. The slot is held for the connection, so no new game token is needed. Closing or leaving the page gives up the slot at once.

## Latency simulator (`DelayLine`, `tapTransport`)

`?rtt=150&jitter=30&stall=2` puts a queue in each direction between the Colyseus SDK and its WebSocket.

- `rtt` is split evenly between the directions.
- `jitter` adds or takes away up to that many ms per message.
- `stall` is the chance, in percent, that a message is held for one more `rtt`, together with everything behind it, as TCP does while it retransmits.

Messages are **never dropped or reordered**, because a lost patch would corrupt the state. The only exception is a closed connection, which loses what was still being sent, as a real one does. The handshake itself is not delayed.

## Debug overlay

Two of its numbers are estimates, since the server doesn't send them:

- **Server tick time** is the time between patches divided by the ticks between them. It shows a server that can't keep up, but not how busy a healthy one is.
- **Rewind of the last shot** applies the server's formula to the client's own RTT.

## Measured

`__tests__/smoothness.test.ts` checks every frame of a player walking for 2 minutes at 60 Hz. With 150 ms RTT and 30 ms jitter, over 99 % of frames move within 20 % of an even step, with no underruns. With 2 % stalls players hesitate during the stalls: a stall adds 150 ms, and the buffer holds 120.
