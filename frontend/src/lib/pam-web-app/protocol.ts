export enum WebAppMessageType {
  Frame = 0x01,
  Control = 0x02,
  Input = 0x10
}

const HEADER_BYTES = 5;
const LENGTH_BYTES = 4;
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

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

const parseControl = (body: Uint8Array): TWebAppServerMessage => {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new Error("The gateway sent a control message that isn't JSON");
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
  throw new Error("The gateway sent a control message this page doesn't understand");
};

export const createStreamDecoder = () => {
  let pending = new Uint8Array(0);

  const push = (chunk: Uint8Array): TWebAppServerMessage[] => {
    const bytes = new Uint8Array(pending.length + chunk.length);
    bytes.set(pending);
    bytes.set(chunk, pending.length);
    const view = new DataView(bytes.buffer);

    const messages: TWebAppServerMessage[] = [];
    let offset = 0;
    while (bytes.length - offset >= HEADER_BYTES) {
      const length = view.getUint32(offset);
      if (length < 1 || length > MAX_MESSAGE_BYTES) {
        throw new Error(`The gateway sent a message with an invalid length (${length} bytes)`);
      }
      const type = bytes[offset + LENGTH_BYTES];
      if (type !== WebAppMessageType.Frame && type !== WebAppMessageType.Control) {
        throw new Error(`The gateway sent an unknown message type (0x${type.toString(16)})`);
      }
      const end = offset + LENGTH_BYTES + length;
      if (bytes.length < end) break;
      const body = bytes.subarray(offset + HEADER_BYTES, end);
      messages.push(
        type === WebAppMessageType.Frame ? { kind: "frame", jpeg: body } : parseControl(body)
      );
      offset = end;
    }
    pending = bytes.slice(offset);
    return messages;
  };

  return { push };
};

export const encodeInput = (message: TWebAppInput): Uint8Array<ArrayBuffer> => {
  const body = new TextEncoder().encode(JSON.stringify(message));
  const out = new Uint8Array(HEADER_BYTES + body.length);
  new DataView(out.buffer).setUint32(0, body.length + 1);
  out[LENGTH_BYTES] = WebAppMessageType.Input;
  out.set(body, HEADER_BYTES);
  return out;
};
