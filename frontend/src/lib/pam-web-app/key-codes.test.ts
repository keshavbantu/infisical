import { describe, expect, test } from "vitest";

import { keyCodeOf } from "./key-codes";

describe("keyCodeOf", () => {
  test("gives letters and digits their key codes from the physical key", () => {
    expect(keyCodeOf("KeyA")).toBe(65);
    expect(keyCodeOf("KeyZ")).toBe(90);
    expect(keyCodeOf("Digit0")).toBe(48);
    expect(keyCodeOf("Digit9")).toBe(57);
    expect(keyCodeOf("Numpad5")).toBe(101);
  });

  test("gives editing, navigation, modifier and function keys their key codes", () => {
    expect(keyCodeOf("Enter")).toBe(13);
    expect(keyCodeOf("Backspace")).toBe(8);
    expect(keyCodeOf("Tab")).toBe(9);
    expect(keyCodeOf("Escape")).toBe(27);
    expect(keyCodeOf("Space")).toBe(32);
    expect(keyCodeOf("ArrowLeft")).toBe(37);
    expect(keyCodeOf("ArrowDown")).toBe(40);
    expect(keyCodeOf("Delete")).toBe(46);
    expect(keyCodeOf("ShiftLeft")).toBe(16);
    expect(keyCodeOf("ControlRight")).toBe(17);
    expect(keyCodeOf("AltLeft")).toBe(18);
    expect(keyCodeOf("MetaLeft")).toBe(91);
    expect(keyCodeOf("F1")).toBe(112);
    expect(keyCodeOf("F12")).toBe(123);
  });

  test("gives punctuation keys their US layout key codes", () => {
    expect(keyCodeOf("Period")).toBe(190);
    expect(keyCodeOf("Slash")).toBe(191);
    expect(keyCodeOf("Minus")).toBe(189);
  });

  test("gives a key with no key code 0", () => {
    expect(keyCodeOf("IntlRo")).toBe(0);
    expect(keyCodeOf("")).toBe(0);
  });
});
