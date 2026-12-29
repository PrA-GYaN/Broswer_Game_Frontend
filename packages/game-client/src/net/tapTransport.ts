import type { LatencySettings } from "../config.js";
import { DelayLine } from "./DelayLine.js";

/** The parts of the Colyseus SDK's connection that the tap replaces. */
export interface TappableConnection {
  readonly transport: { send(data: Uint8Array): void };
  readonly events: {
    onmessage?: ((event: MessageEvent) => unknown) | null;
    onclose?: ((event: CloseEvent) => unknown) | null;
  };
}

export interface TransportCounters {
  sent(): void;
  received(): void;
}

/**
 * Puts itself between the Colyseus SDK and its WebSocket: counts the messages in
 * both directions and, if the settings ask for it, delays them (F2-T06).
 *
 * Call it as soon as the room is joined. It stays in place when the SDK
 * reconnects, because the SDK keeps the same transport and events objects.
 */
export function tapTransport(connection: TappableConnection, latency: LatencySettings, counters: TransportCounters): void {
  const { transport, events } = connection;
  const send = transport.send.bind(transport);
  const onMessage = events.onmessage;
  const onClose = events.onclose;
  const simulated = latency.rttMs > 0 || latency.jitterMs > 0;

  const outgoing = new DelayLine<Uint8Array>(latency, send);
  const incoming = new DelayLine<MessageEvent>(latency, (event) => onMessage?.(event));

  transport.send = (data) => {
    counters.sent();
    // The SDK reuses its send buffer, so a message that waits needs its own copy.
    if (simulated) outgoing.push(data.slice());
    else send(data);
  };
  events.onmessage = (event) => {
    counters.received();
    if (simulated) incoming.push(event);
    else onMessage?.(event);
  };
  events.onclose = (event) => {
    // What the server sent before closing arrives first. What we were still sending is lost,
    // and must not turn up on the next connection.
    outgoing.discard();
    incoming.flush();
    onClose?.(event);
  };
}
