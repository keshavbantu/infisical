import { describe, expect, test } from "vitest";

import { parseWebAppRecordingEvent } from "./recording";

const entry = (data: unknown, channelType = "web") => ({
  timestamp: "2026-12-15T10:00:00Z",
  eventType: "web",
  channelType,
  elapsedTime: 1,
  data: btoa(JSON.stringify(data))
});

describe("parseWebAppRecordingEvent", () => {
  test("reads a frame, keeping its picture as base64 until it is shown", () => {
    expect(
      parseWebAppRecordingEvent(
        entry({ type: "frame", payload: "/9j/AA==", elapsedNs: 1_500_000_000 })
      )
    ).toEqual({ type: "frame", elapsedMs: 1500, payload: "/9j/AA==" });
  });

  test("reads mouse, scroll and navigation events", () => {
    expect(
      parseWebAppRecordingEvent(
        entry({ type: "mouse", action: "down", x: 10, y: 20, button: "left", elapsedNs: 2_000_000 })
      )
    ).toEqual({ type: "mouse", elapsedMs: 2, action: "down", x: 10, y: 20, button: "left" });
    expect(
      parseWebAppRecordingEvent(
        entry({ type: "scroll", x: 1, y: 2, deltaX: 0, deltaY: 120, elapsedNs: 0 })
      )
    ).toEqual({ type: "scroll", elapsedMs: 0, x: 1, y: 2, deltaX: 0, deltaY: 120 });
    expect(
      parseWebAppRecordingEvent(
        entry({ type: "navigation", url: "https://app.corp/reports", elapsedNs: 3_000_000 })
      )
    ).toEqual({ type: "navigation", elapsedMs: 3, url: "https://app.corp/reports" });
  });

  test("reads a key, and a masked key with no key or code", () => {
    expect(
      parseWebAppRecordingEvent(
        entry({ type: "key", action: "down", key: "a", code: "KeyA", elapsedNs: 0 })
      )
    ).toEqual({ type: "key", elapsedMs: 0, action: "down", key: "a", code: "KeyA", masked: false });
    expect(
      parseWebAppRecordingEvent(entry({ type: "key", action: "down", masked: true, elapsedNs: 0 }))
    ).toEqual({ type: "key", elapsedMs: 0, action: "down", key: "", code: "", masked: true });
  });

  test("skips types it doesn't know, other channels, and data it can't read", () => {
    expect(
      parseWebAppRecordingEvent(entry({ type: "clipboard", text: "x", elapsedNs: 0 }))
    ).toBeNull();
    expect(
      parseWebAppRecordingEvent(entry({ type: "frame", payload: "x", elapsedNs: 0 }, "rdp"))
    ).toBeNull();
    expect(parseWebAppRecordingEvent({ ...entry({}), data: "%%%not-base64" })).toBeNull();
    expect(parseWebAppRecordingEvent({ ...entry({}), data: btoa("[1,2]") })).toBeNull();
    expect(parseWebAppRecordingEvent(entry({ type: "frame", elapsedNs: 0 }))).toBeNull();
    expect(parseWebAppRecordingEvent(null)).toBeNull();
  });
});
