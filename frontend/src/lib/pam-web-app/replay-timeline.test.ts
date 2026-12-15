import { describe, expect, test } from "vitest";

import { buildReplayTimeline, clicksAt, createReplayClock, frameIndexAt } from "./replay-timeline";

const entry = (data: unknown, channelType = "web") => ({
  timestamp: "2026-12-15T10:00:00Z",
  eventType: "web",
  channelType,
  elapsedTime: 1,
  data: btoa(JSON.stringify(data))
});

describe("buildReplayTimeline", () => {
  test("keeps frames, mouse presses and page changes, with their times in milliseconds", () => {
    expect(
      buildReplayTimeline([
        entry({ type: "navigation", url: "https://app.corp/", elapsedNs: 50e6 }),
        entry({ type: "frame", payload: "/9j/AA==", elapsedNs: 1.5e9 }),
        entry({ type: "mouse", action: "move", x: 1, y: 1, button: "left", elapsedNs: 2e9 }),
        entry({ type: "mouse", action: "down", x: 5, y: 6, button: "left", elapsedNs: 2e9 }),
        entry({ type: "key", action: "down", masked: true, elapsedNs: 3e9 })
      ])
    ).toEqual({
      frames: [{ elapsedMs: 1500, payload: "/9j/AA==" }],
      clicks: [{ elapsedMs: 2000, x: 5, y: 6 }],
      navigations: [{ elapsedMs: 50, url: "https://app.corp/" }]
    });
  });

  test("shows the last frame by the recording's whole-millisecond end", () => {
    const { frames } = buildReplayTimeline([
      entry({ type: "frame", payload: "a", elapsedNs: 0 }),
      entry({ type: "frame", payload: "b", elapsedNs: 2_469_400_000 })
    ]);
    expect(frameIndexAt(frames, 2469)).toBe(1);
  });

  test("skips types it doesn't know, other channels, and data it can't read", () => {
    expect(
      buildReplayTimeline([
        entry({ type: "clipboard", text: "x", elapsedNs: 0 }),
        entry({ type: "frame", payload: "x", elapsedNs: 0 }, "rdp"),
        { ...entry({}), data: "%%%not-base64" },
        null
      ])
    ).toEqual({ frames: [], clicks: [], navigations: [] });
  });
});

describe("frameIndexAt", () => {
  const frames = [100, 200, 400].map((elapsedMs) => ({ elapsedMs, payload: "" }));

  test("finds the last frame at or before the time, or -1 before the first", () => {
    expect(frameIndexAt(frames, 99)).toBe(-1);
    expect(frameIndexAt(frames, 100)).toBe(0);
    expect(frameIndexAt(frames, 399)).toBe(1);
    expect(frameIndexAt(frames, 10_000)).toBe(2);
  });
});

describe("clicksAt", () => {
  const clicks = [
    { elapsedMs: 1000, x: 10, y: 20 },
    { elapsedMs: 1300, x: 30, y: 40 }
  ];

  test("shows a click from the moment it happens, fading out", () => {
    expect(clicksAt(clicks, 999)).toEqual([]);
    expect(clicksAt(clicks, 1000)).toEqual([{ x: 10, y: 20, opacity: 1 }]);
    const [fading] = clicksAt(clicks, 1200);
    expect(fading.opacity).toBeGreaterThan(0);
    expect(fading.opacity).toBeLessThan(1);
  });

  test("drops a click once it has faded", () => {
    expect(clicksAt(clicks, 2000).map((c) => c.x)).toEqual([30]);
    expect(clicksAt(clicks, 5000)).toEqual([]);
  });
});

describe("createReplayClock", () => {
  const setup = (durationMs = 10_000) => {
    let now = 0;
    const clock = createReplayClock({ durationMs, now: () => now });
    return {
      clock,
      advance: (ms: number) => {
        now += ms;
      }
    };
  };

  test("stays still until played, and stops moving when paused", () => {
    const { clock, advance } = setup();
    advance(500);
    expect(clock.currentMs()).toBe(0);
    clock.play();
    advance(1000);
    expect(clock.currentMs()).toBe(1000);
    clock.pause();
    advance(1000);
    expect(clock.currentMs()).toBe(1000);
  });

  test("seeks while playing and keeps going from there", () => {
    const { clock, advance } = setup();
    clock.play();
    advance(1000);
    clock.seek(5000);
    advance(500);
    expect(clock.currentMs()).toBe(5500);
  });

  test("clamps seeks to the recording", () => {
    const { clock } = setup();
    clock.seek(-50);
    expect(clock.currentMs()).toBe(0);
    clock.seek(50_000);
    expect(clock.currentMs()).toBe(10_000);
  });

  test("changing speed mid-play keeps the time already played", () => {
    const { clock, advance } = setup();
    clock.play();
    advance(1000);
    clock.setSpeed(4);
    advance(500);
    expect(clock.currentMs()).toBe(3000);
  });

  test("ends at the end of the recording, and playing again starts over", () => {
    const { clock, advance } = setup(1000);
    clock.play();
    advance(5000);
    expect(clock.currentMs()).toBe(1000);
    expect(clock.isPlaying()).toBe(false);
    clock.play();
    expect(clock.currentMs()).toBe(0);
    expect(clock.isPlaying()).toBe(true);
  });
});
