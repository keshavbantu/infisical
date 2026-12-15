import { describe, expect, test } from "vitest";

import { mergeReplayEvents } from "./web-app-replay";

const timeline = (overrides: object = {}) => ({
  frames: [],
  clicks: [{ elapsedMs: 900, x: 10, y: 20 }],
  navigations: [{ elapsedMs: 100, url: "https://app.example/home" }],
  ...overrides
});

describe("mergeReplayEvents", () => {
  test("keeps events from chunks that were dropped from memory", () => {
    const first = mergeReplayEvents(new Map(), [timeline()]);
    const later = mergeReplayEvents(first, [
      timeline({ clicks: [], navigations: [{ elapsedMs: 20_000, url: "https://app.example/b" }] })
    ]);
    expect([...later.values()].map((event) => event.time)).toEqual([100, 900, 20_000]);
  });

  test("returns the same map when nothing new loaded, so the list doesn't re-render", () => {
    const first = mergeReplayEvents(new Map(), [timeline()]);
    expect(mergeReplayEvents(first, [timeline()])).toBe(first);
  });
});
