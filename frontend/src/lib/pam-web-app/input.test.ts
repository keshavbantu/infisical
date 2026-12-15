import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { createInputController, MOUSE_MOVES_PER_SECOND, modifiersOf, toPagePoint } from "./input";
import type { TWebAppInput } from "./protocol";

const decode = (bytes: Uint8Array): TWebAppInput =>
  JSON.parse(new TextDecoder().decode(bytes.subarray(5)));

// A 1000x400 canvas showing a 1280x800 page fits it at half size: 640x400, with 180px bars left and right.
const rect = { left: 100, top: 50, width: 1000, height: 400 };
const page = { width: 1280, height: 800 };
const at = (pageX: number, pageY: number) => ({
  clientX: rect.left + 180 + pageX / 2,
  clientY: rect.top + pageY / 2
});

const setup = () => {
  const sent: TWebAppInput[] = [];
  const controller = createInputController({
    send: (bytes) => sent.push(decode(bytes)),
    getRect: () => rect
  });
  return { sent, controller };
};

const noModifiers = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("modifiersOf", () => {
  test("adds alt 1, ctrl 2, meta 4 and shift 8", () => {
    expect(modifiersOf(noModifiers)).toBe(0);
    expect(modifiersOf({ ...noModifiers, ctrlKey: true })).toBe(2);
    expect(modifiersOf({ altKey: true, ctrlKey: true, metaKey: true, shiftKey: true })).toBe(15);
  });
});

describe("toPagePoint", () => {
  test("maps a point on the scaled picture to the page's own size", () => {
    const { clientX, clientY } = at(640, 400);
    expect(toPagePoint(clientX, clientY, rect, page)).toEqual({ x: 640, y: 400, inside: true });
  });

  test("marks a point in the letterbox bars as outside, clamped to the nearest edge", () => {
    expect(toPagePoint(rect.left + 10, rect.top + 100, rect, page)).toEqual({
      x: 0,
      y: 200,
      inside: false
    });
    expect(toPagePoint(rect.left + rect.width + 50, rect.top - 30, rect, page)).toEqual({
      x: 1279,
      y: 0,
      inside: false
    });
  });

  test("never returns a point outside the page", () => {
    const { x, y } = toPagePoint(at(1280, 800).clientX, at(1280, 800).clientY, rect, page);
    expect(x).toBeLessThanOrEqual(1279);
    expect(y).toBeLessThanOrEqual(799);
  });
});

describe("createInputController", () => {
  test("sends nothing before the gateway says the page is ready", () => {
    const { sent, controller } = setup();
    controller.pointer({ action: "down", ...at(10, 10), button: 0, ...noModifiers });
    controller.key({ action: "down", key: "a", code: "KeyA", keyCode: 65, ...noModifiers });
    controller.wheel({ ...at(10, 10), deltaX: 0, deltaY: 100, deltaMode: 0 });
    expect(sent).toEqual([]);
  });

  test("sends a click at page coordinates with the button and modifiers", () => {
    const { sent, controller } = setup();
    controller.ready(page);
    controller.pointer({
      action: "down",
      ...at(200, 100),
      button: 2,
      ...noModifiers,
      shiftKey: true
    });
    controller.pointer({
      action: "up",
      ...at(200, 100),
      button: 2,
      ...noModifiers,
      shiftKey: true
    });
    expect(sent).toEqual([
      { type: "mouse", action: "down", x: 200, y: 100, button: "right", modifiers: 8 },
      { type: "mouse", action: "up", x: 200, y: 100, button: "right", modifiers: 8 }
    ]);
  });

  test("ignores a click in the letterbox bars", () => {
    const { sent, controller } = setup();
    controller.ready(page);
    controller.pointer({
      action: "down",
      clientX: rect.left + 5,
      clientY: rect.top + 5,
      button: 0,
      ...noModifiers
    });
    expect(sent).toEqual([]);
  });

  test("still sends the release at the nearest edge when a drag ends outside the picture", () => {
    const { sent, controller } = setup();
    controller.ready(page);
    controller.pointer({ action: "down", ...at(1200, 400), button: 0, ...noModifiers });
    controller.pointer({
      action: "up",
      clientX: rect.left + rect.width + 300,
      clientY: rect.top + 200,
      button: 0,
      ...noModifiers
    });
    expect(sent.at(-1)).toEqual({
      type: "mouse",
      action: "up",
      x: 1279,
      y: 400,
      button: "left",
      modifiers: 0
    });
  });

  test("sends no release for a button that was never pressed on the picture", () => {
    const { sent, controller } = setup();
    controller.ready(page);
    controller.pointer({
      action: "up",
      clientX: rect.left + 5,
      clientY: rect.top + 5,
      button: 0,
      ...noModifiers
    });
    expect(sent).toEqual([]);
  });

  test("sends at most 20 mouse moves a second, always ending on the last position", () => {
    const { sent, controller } = setup();
    controller.ready(page);
    for (let i = 0; i < 100; i += 1) {
      controller.pointer({ action: "move", ...at(i * 2, 10), button: 0, ...noModifiers });
      vi.advanceTimersByTime(10);
    }
    vi.advanceTimersByTime(1000);

    const moves = sent.filter((m) => m.type === "mouse" && m.action === "move");
    expect(moves.length).toBeLessThanOrEqual(MOUSE_MOVES_PER_SECOND + 1);
    expect(moves.at(-1)).toMatchObject({ x: 198, y: 10 });
  });

  test("ignores moves over the bars unless a button is held", () => {
    const { sent, controller } = setup();
    controller.ready(page);
    controller.pointer({
      action: "move",
      clientX: rect.left + 5,
      clientY: rect.top + 5,
      button: 0,
      ...noModifiers
    });
    vi.advanceTimersByTime(100);
    expect(sent).toEqual([]);
  });

  test("sends a straight vertical scroll with deltaX of 0, in pixels", () => {
    const { sent, controller } = setup();
    controller.ready(page);
    controller.wheel({ ...at(100, 100), deltaX: 0, deltaY: 3, deltaMode: 1 });
    controller.wheel({ ...at(100, 100), deltaX: -0.4, deltaY: 120.6, deltaMode: 0 });
    expect(sent).toEqual([
      { type: "scroll", x: 100, y: 100, deltaX: 0, deltaY: 48 },
      { type: "scroll", x: 100, y: 100, deltaX: 0, deltaY: 121 }
    ]);
  });

  test("sends what a key types, and empty text for keys that type nothing", () => {
    const { sent, controller } = setup();
    controller.ready(page);
    controller.key({ action: "down", key: "a", code: "KeyA", keyCode: 65, ...noModifiers });
    controller.key({
      action: "down",
      key: "ArrowLeft",
      code: "ArrowLeft",
      keyCode: 37,
      ...noModifiers
    });
    controller.key({
      action: "down",
      key: "a",
      code: "KeyA",
      keyCode: 65,
      ...noModifiers,
      ctrlKey: true
    });
    expect(sent).toEqual([
      { type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, text: "a", modifiers: 0 },
      {
        type: "key",
        action: "down",
        key: "ArrowLeft",
        code: "ArrowLeft",
        keyCode: 37,
        text: "",
        modifiers: 0
      },
      { type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65, text: "", modifiers: 2 }
    ]);
  });

  test("sends nothing once stopped, including a pending mouse move", () => {
    const { sent, controller } = setup();
    controller.ready(page);
    controller.pointer({ action: "move", ...at(10, 10), button: 0, ...noModifiers });
    controller.pointer({ action: "move", ...at(20, 10), button: 0, ...noModifiers });
    controller.stop();
    vi.advanceTimersByTime(1000);
    controller.key({ action: "down", key: "a", code: "KeyA", keyCode: 65, ...noModifiers });
    expect(sent).toHaveLength(1);
  });
});
