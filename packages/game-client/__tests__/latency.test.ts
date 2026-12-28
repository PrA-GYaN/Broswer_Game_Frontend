/** The latency simulator never drops or reorders a message, whatever its settings (F2-T08, FTEST-01). */
import { describe, expect, it } from "vitest";
import type { LatencySettings } from "../src/config.js";
import { DelayLine } from "../src/net/DelayLine.js";
import { tapTransport } from "../src/net/tapTransport.js";
import { FakeHost } from "./fakeHost.js";

function run(settings: LatencySettings, { count = 1000, everyMs = 1000 / 30, earlyMs = 0 } = {}) {
  const host = new FakeHost();
  host.earlyMs = earlyMs;
  const delivered: Array<{ id: number; delay: number }> = [];
  const line = new DelayLine<{ id: number; at: number }>(settings, ({ id, at }) => delivered.push({ id, delay: host.now() - at }), host);
  for (let id = 0; id < count; id++) {
    host.advanceTo(id * everyMs);
    line.push({ id, at: host.now() });
  }
  host.advanceTo(count * everyMs + 100_000);
  return delivered;
}

const SETTINGS: LatencySettings[] = [0, 20, 150, 800].flatMap((rttMs) =>
  [0, 30, 500].flatMap((jitterMs) => [0, 2, 50, 100].map((stallPercent) => ({ rttMs, jitterMs, stallPercent }))),
);

describe("DelayLine", () => {
  it.each(SETTINGS)("delivers every message once and in order: rtt $rttMs, jitter $jitterMs, stall $stallPercent %", (settings) => {
    for (const earlyMs of [0, 3]) {
      const delivered = run(settings, { earlyMs });
      expect(delivered.map(({ id }) => id)).toEqual(Array.from({ length: 1000 }, (_, id) => id));
    }
  });

  it("takes half the RTT in each direction", () => {
    for (const { delay } of run({ rttMs: 150, jitterMs: 0, stallPercent: 0 })) expect(delay).toBeCloseTo(75, 0);
  });

  it("varies the delay by up to the jitter, both ways", () => {
    // Far enough apart that no message has to wait for the one before it.
    const delays = run({ rttMs: 150, jitterMs: 30, stallPercent: 0 }, { everyMs: 500 }).map(({ delay }) => delay);
    expect(Math.min(...delays)).toBeGreaterThanOrEqual(44);
    expect(Math.min(...delays)).toBeLessThan(50);
    expect(Math.max(...delays)).toBeLessThanOrEqual(106);
    expect(Math.max(...delays)).toBeGreaterThan(100);
  });

  it("holds a stalled message for one more RTT, and everything behind it", () => {
    const delays = run({ rttMs: 200, jitterMs: 0, stallPercent: 2 }).map(({ delay }) => delay);
    const stalled = delays.findIndex((delay) => delay > 250);
    expect(delays[stalled]).toBeCloseTo(300, 0);
    expect(delays[stalled + 1]).toBeCloseTo(300 - 1000 / 30, 0);
  });
});

describe("tapTransport", () => {
  function tapped(latency: LatencySettings) {
    const log: string[] = [];
    const connection = {
      transport: { send: (data: Uint8Array) => void log.push(`out ${data[0]}`) },
      events: {
        onmessage: (event: MessageEvent) => void log.push(`in ${event.data}`),
        onclose: () => void log.push("closed"),
      },
    };
    const counts = { sent: 0, received: 0 };
    tapTransport(connection, latency, { sent: () => counts.sent++, received: () => counts.received++ });
    return { connection, log, counts };
  }
  const message = (data: number) => ({ data }) as MessageEvent;

  it("passes messages straight on without a simulated latency, and counts them", () => {
    const { connection, log, counts } = tapped({ rttMs: 0, jitterMs: 0, stallPercent: 0 });
    connection.transport.send(Uint8Array.of(1));
    connection.events.onmessage(message(2));
    expect(log).toEqual(["out 1", "in 2"]);
    expect(counts).toEqual({ sent: 1, received: 1 });
  });

  it("copies a delayed message, because the SDK reuses its buffer", async () => {
    const { connection, log } = tapped({ rttMs: 20, jitterMs: 0, stallPercent: 0 });
    const buffer = Uint8Array.of(1);
    connection.transport.send(buffer);
    buffer[0] = 9;
    expect(log).toEqual([]);
    await expect.poll(() => log).toEqual(["out 1"]);
  });

  it("delivers what was received before the close, and never sends old messages on a new connection", async () => {
    const { connection, log } = tapped({ rttMs: 40, jitterMs: 0, stallPercent: 0 });
    connection.transport.send(Uint8Array.of(1));
    connection.events.onmessage(message(2));
    connection.events.onmessage(message(3));
    (connection.events.onclose as (event: CloseEvent) => void)({} as CloseEvent);
    expect(log).toEqual(["in 2", "in 3", "closed"]);
    connection.transport.send(Uint8Array.of(4));
    await expect.poll(() => log).toEqual(["in 2", "in 3", "closed", "out 4"]);
  });
});
