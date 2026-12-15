import { describe, expect, test } from "vitest";

import type { TWebAppRecordingEvent } from "./recording";
import { buildReplayTimeline, clicksAt, createReplayClock, frameIndexAt } from "./replay-timeline";

const frame = (elapsedMs: number, payload = `f${elapsedMs}`): TWebAppRecordingEvent => ({
  type: "frame",
  elapsedMs,
  payload
});
const click = (elapsedMs: number, x: number, y: number): TWebAppRecordingEvent => ({
  type: "mouse",
  elapsedMs,
  action: "down",
  x,
  y,
  button: "left"
});

describe("buildReplayTimeline", () => {
  test("orders frames, keeps clicks and pages visited, and measures the duration", () => {
    const timeline = buildReplayTimeline([
      frame(200),
      click(150, 5, 6),
      frame(0),
      { type: "mouse", elapsedMs: 160, action: "move", x: 1, y: 1, button: "left" },
      { type: "navigation", elapsedMs: 50, url: "https://app.corp/" },
      { type: "key", elapsedMs: 300, action: "down", key: "", code: "", masked: true }
    ]);
    expect(timeline.frames.map((f) => f.elapsedMs)).toEqual([0, 200]);
    expect(timeline.clicks).toEqual([{ elapsedMs: 150, x: 5, y: 6 }]);
    expect(timeline.navigations).toEqual([{ elapsedMs: 50, url: "https://app.corp/" }]);
    expect(timeline.durationMs).toBe(300);
  });

  test("an empty recording has no frames and no length", () => {
    expect(buildReplayTimeline([])).toMatchObject({ frames: [], durationMs: 0 });
  });
});

describe("frameIndexAt", () => {
  const { frames } = buildReplayTimeline([frame(100), frame(200), frame(400)]);

  test("shows nothing before the first frame", () => {
    expect(frameIndexAt(frames, 0)).toBe(-1);
    expect(frameIndexAt(frames, 99)).toBe(-1);
  });

  test("shows the last frame at or before the time", () => {
    expect(frameIndexAt(frames, 100)).toBe(0);
    expect(frameIndexAt(frames, 399)).toBe(1);
    expect(frameIndexAt(frames, 400)).toBe(2);
  });

  test("keeps the last frame past the end", () => {
    expect(frameIndexAt(frames, 10_000)).toBe(2);
  });
});

describe("clicksAt", () => {
  const { clicks } = buildReplayTimeline([click(1000, 10, 20), click(1300, 30, 40)]);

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
