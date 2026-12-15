import { expect, test } from "vitest";

import { keyCodeOf } from "./key-codes";

test.each([
  ["KeyZ", 90],
  ["Digit9", 57],
  ["Numpad5", 101],
  ["F12", 123],
  ["Enter", 13],
  ["ArrowLeft", 37],
  ["Slash", 191],
  ["IntlRo", 0]
])("%s has key code %i", (code, keyCode) => {
  expect(keyCodeOf(code)).toBe(keyCode);
});
