import { describe, expect, test } from "vitest";

import {
  createStreamDecoder,
  encodeInput,
  MAX_INPUT_BODY_BYTES,
  WebAppMessageType,
  WebAppProtocolError
} from "./protocol";

const frameOf = (type: number, body: Uint8Array) => {
  const out = new Uint8Array(5 + body.length);
  new DataView(out.buffer).setUint32(0, body.length + 1);
  out[4] = type;
  out.set(body, 5);
  return out;
};

const jpeg = (...bytes: number[]) =>
  frameOf(WebAppMessageType.Frame, new Uint8Array([0xff, 0xd8, ...bytes]));
const control = (value: unknown) =>
  frameOf(WebAppMessageType.Control, new TextEncoder().encode(JSON.stringify(value)));

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  parts.forEach((p) => {
    out.set(p, offset);
    offset += p.length;
  });
  return out;
};

describe("createStreamDecoder", () => {
  test("reads a ready message and a frame from one websocket message", () => {
    const decoder = createStreamDecoder();
    const messages = decoder.push(
      concat(control({ type: "ready", width: 1280, height: 800 }), jpeg(1, 2, 3))
    );
    expect(messages).toEqual([
      { kind: "ready", width: 1280, height: 800 },
      { kind: "frame", jpeg: new Uint8Array([0xff, 0xd8, 1, 2, 3]) }
    ]);
  });

  test("reassembles a frame split one byte per websocket message, header included", () => {
    const decoder = createStreamDecoder();
    const bytes = concat(jpeg(9, 8, 7), jpeg(6));
    const messages = Array.from(bytes).flatMap((b) => decoder.push(new Uint8Array([b])));
    expect(messages).toEqual([
      { kind: "frame", jpeg: new Uint8Array([0xff, 0xd8, 9, 8, 7]) },
      { kind: "frame", jpeg: new Uint8Array([0xff, 0xd8, 6]) }
    ]);
  });

  test("keeps a partial message until the rest arrives", () => {
    const decoder = createStreamDecoder();
    const bytes = jpeg(1, 2, 3, 4);
    expect(decoder.push(bytes.subarray(0, 3))).toEqual([]);
    expect(decoder.push(bytes.subarray(3, 7))).toEqual([]);
    expect(decoder.push(bytes.subarray(7))).toEqual([
      { kind: "frame", jpeg: new Uint8Array([0xff, 0xd8, 1, 2, 3, 4]) }
    ]);
  });

  test("reads the ended message and its reason", () => {
    expect(createStreamDecoder().push(control({ type: "ended", reason: "Login failed" }))).toEqual([
      { kind: "ended", reason: "Login failed" }
    ]);
  });

  test("refuses a declared length of zero", () => {
    expect(() => createStreamDecoder().push(new Uint8Array([0, 0, 0, 0]))).toThrow(
      WebAppProtocolError
    );
  });

  test("refuses a declared length far bigger than any frame, before buffering it", () => {
    const header = new Uint8Array(5);
    new DataView(header.buffer).setUint32(0, 100 * 1024 * 1024);
    header[4] = WebAppMessageType.Frame;
    expect(() => createStreamDecoder().push(header)).toThrow(WebAppProtocolError);
  });

  test("refuses an empty frame", () => {
    expect(() =>
      createStreamDecoder().push(frameOf(WebAppMessageType.Frame, new Uint8Array()))
    ).toThrow(WebAppProtocolError);
  });

  test("refuses message types the gateway never sends", () => {
    expect(() => createStreamDecoder().push(frameOf(0x7f, new Uint8Array([1])))).toThrow(
      WebAppProtocolError
    );
    expect(() =>
      createStreamDecoder().push(frameOf(WebAppMessageType.Input, new Uint8Array([1])))
    ).toThrow(WebAppProtocolError);
  });

  test("refuses control messages that aren't valid JSON or aren't ready or ended", () => {
    const bad = [
      frameOf(WebAppMessageType.Control, new TextEncoder().encode("{not json")),
      control({ type: "navigate", url: "https://evil" }),
      control({ type: "ready", width: "1280", height: 800 }),
      control({ type: "ready", width: 0, height: 800 }),
      control({ type: "ended" }),
      control(["ready"])
    ];
    bad.forEach((bytes) =>
      expect(() => createStreamDecoder().push(bytes)).toThrow(WebAppProtocolError)
    );
  });
});

describe("encodeInput", () => {
  const decodeBody = (bytes: Uint8Array) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      length: view.getUint32(0),
      type: bytes[4],
      body: JSON.parse(new TextDecoder().decode(bytes.subarray(5)))
    };
  };

  test("frames an input message with a big-endian length and type 0x10", () => {
    const message = { type: "scroll", x: 10, y: 20, deltaX: 0, deltaY: -120 } as const;
    const bytes = encodeInput(message) as Uint8Array;
    expect(decodeBody(bytes)).toEqual({ length: bytes.length - 4, type: 0x10, body: message });
  });

  test("returns null rather than send a body over 4 KB", () => {
    const key = (text: string) =>
      ({
        type: "key",
        action: "down",
        key: "a",
        code: "KeyA",
        keyCode: 65,
        text,
        modifiers: 0
      }) as const;
    const base = new TextEncoder().encode(JSON.stringify(key(""))).length;
    expect(encodeInput(key("a".repeat(MAX_INPUT_BODY_BYTES - base)))).not.toBeNull();
    expect(encodeInput(key("a".repeat(MAX_INPUT_BODY_BYTES - base + 1)))).toBeNull();
  });
});
