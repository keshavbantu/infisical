export enum WebAppMessageType {
  Frame = 0x01,
  Control = 0x02,
  Input = 0x10
}

const HEADER_BYTES = 5;
const LENGTH_BYTES = 4;
export const MAX_INPUT_BODY_BYTES = 4096;
// A 1280x800 JPEG is well under 1 MB; anything near this is a broken stream, not a picture.
const MAX_MESSAGE_BYTES = 16 * 1024 * 1024;

export type TWebAppMouseButton = "left" | "middle" | "right";

export type TWebAppNavigation = "back" | "forward" | "reload" | "home";

export type TWebAppInput =
  | { type: "navigate"; action: TWebAppNavigation }
  | {
      type: "mouse";
      action: "down" | "up" | "move";
      x: number;
      y: number;
      button: TWebAppMouseButton;
      modifiers: number;
    }
  | { type: "scroll"; x: number; y: number; deltaX: number; deltaY: number }
  | {
      type: "key";
      action: "down" | "up";
      key: string;
      code: string;
      keyCode: number;
      text: string;
      modifiers: number;
    };

export type TWebAppServerMessage =
  | { kind: "frame"; jpeg: Uint8Array }
  | { kind: "ready"; width: number; height: number }
  | { kind: "page"; url: string }
  | { kind: "ended"; reason: string };

export class WebAppProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebAppProtocolError";
  }
}

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

const parseControl = (body: Uint8Array): TWebAppServerMessage => {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new WebAppProtocolError("The gateway sent a control message that isn't JSON");
  }
  const message = value as Record<string, unknown> | null;
  if (message && !Array.isArray(message) && typeof message === "object") {
    if (
      message.type === "ready" &&
      isPositiveInteger(message.width) &&
      isPositiveInteger(message.height)
    ) {
      return { kind: "ready", width: message.width, height: message.height };
    }
    if (message.type === "page" && typeof message.url === "string") {
      return { kind: "page", url: message.url };
    }
    if (message.type === "ended" && typeof message.reason === "string") {
      return { kind: "ended", reason: message.reason };
    }
  }
  throw new WebAppProtocolError("The gateway sent a control message this page doesn't understand");
};

export const createStreamDecoder = () => {
  const chunks: Uint8Array[] = [];
  let buffered = 0;

  const copy = (count: number, consume: boolean): Uint8Array => {
    const first = chunks[0];
    if (consume && first.length === count) {
      chunks.shift();
      buffered -= count;
      return first;
    }
    const out = new Uint8Array(count);
    let filled = 0;
    let index = 0;
    while (filled < count) {
      const chunk = chunks[index];
      const used = Math.min(chunk.length, count - filled);
      out.set(chunk.subarray(0, used), filled);
      filled += used;
      if (consume && used === chunk.length) {
        chunks.shift();
      } else if (consume) {
        chunks[index] = chunk.subarray(used);
      } else {
        index += 1;
      }
    }
    if (consume) buffered -= count;
    return out;
  };

  const peek = (count: number): Uint8Array =>
    chunks[0].length >= count ? chunks[0].subarray(0, count) : copy(count, false);

  const push = (chunk: Uint8Array): TWebAppServerMessage[] => {
    if (chunk.length > 0) {
      chunks.push(chunk);
      buffered += chunk.length;
    }
    const messages: TWebAppServerMessage[] = [];
    for (;;) {
      if (buffered < LENGTH_BYTES) return messages;
      const prefix = peek(LENGTH_BYTES);
      const length = new DataView(prefix.buffer, prefix.byteOffset, LENGTH_BYTES).getUint32(0);
      if (length < 1 || length > MAX_MESSAGE_BYTES) {
        throw new WebAppProtocolError(
          `The gateway sent a message with an invalid length (${length} bytes)`
        );
      }
      if (buffered < HEADER_BYTES) return messages;
      const type = peek(HEADER_BYTES)[LENGTH_BYTES];
      if (type !== WebAppMessageType.Frame && type !== WebAppMessageType.Control) {
        throw new WebAppProtocolError(
          `The gateway sent an unknown message type (0x${type.toString(16)})`
        );
      }
      if (buffered < LENGTH_BYTES + length) return messages;
      const body = copy(LENGTH_BYTES + length, true).subarray(HEADER_BYTES);
      if (type === WebAppMessageType.Frame) {
        if (body.length === 0) throw new WebAppProtocolError("The gateway sent an empty frame");
        messages.push({ kind: "frame", jpeg: body });
      } else {
        messages.push(parseControl(body));
      }
    }
  };

  return { push };
};

export const encodeInput = (message: TWebAppInput): Uint8Array<ArrayBuffer> | null => {
  const body = new TextEncoder().encode(JSON.stringify(message));
  if (body.length > MAX_INPUT_BODY_BYTES) return null;
  const out = new Uint8Array(HEADER_BYTES + body.length);
  new DataView(out.buffer).setUint32(0, body.length + 1);
  out[LENGTH_BYTES] = WebAppMessageType.Input;
  out.set(body, HEADER_BYTES);
  return out;
};
