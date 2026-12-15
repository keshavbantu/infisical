import { createStreamDecoder, encodeInput, type TWebAppNavigation } from "./protocol";

export interface TWebAppSessionSocket {
  binaryType: BinaryType;
  readonly readyState: number;
  send(data: Uint8Array<ArrayBuffer>): void;
  close(): void;
  addEventListener(type: "message" | "close", listener: (event: Event) => void): void;
}

export type TWebAppSessionEnd =
  | { kind: "ended"; reason: string }
  | { kind: "disconnected" }
  | { kind: "error"; message: string };

type THandlers = {
  onReady: (page: { width: number; height: number }) => void;
  onPage: (url: string) => void;
  onFrame: (jpeg: Uint8Array) => void;
  onEnd: (end: TWebAppSessionEnd) => void;
};

const OPEN = 1;

const parseBackendSessionEnd = (text: string): string | null => {
  try {
    const value = JSON.parse(text) as { type?: unknown; reason?: unknown };
    if (value?.type === "session_end" && typeof value.reason === "string") return value.reason;
  } catch {
    return null;
  }
  return null;
};

export const attachWebAppSession = (
  openSocket: () => TWebAppSessionSocket,
  handlers: THandlers
) => {
  const decoder = createStreamDecoder();
  let ready = false;
  let finished = false;

  const socket = openSocket();
  socket.binaryType = "arraybuffer";

  const finish = (end: TWebAppSessionEnd) => {
    if (finished) return;
    finished = true;
    handlers.onEnd(end);
    if (socket.readyState === OPEN) socket.close();
  };

  socket.addEventListener("message", (rawEvent: Event) => {
    if (finished) return;
    const event = rawEvent as MessageEvent;
    if (typeof event.data === "string") {
      const reason = parseBackendSessionEnd(event.data);
      if (reason) finish({ kind: "ended", reason });
      return;
    }
    let messages;
    try {
      messages = decoder.push(new Uint8Array(event.data as ArrayBuffer));
    } catch (err) {
      finish({ kind: "error", message: (err as Error).message });
      return;
    }
    messages.forEach((message) => {
      if (finished) return;
      if (message.kind === "ready") {
        ready = true;
        handlers.onReady({ width: message.width, height: message.height });
      } else if (message.kind === "frame") {
        handlers.onFrame(message.jpeg);
      } else if (message.kind === "page") {
        handlers.onPage(message.url);
      } else {
        finish({ kind: "ended", reason: message.reason });
      }
    });
  });

  socket.addEventListener("close", () => {
    finish(
      ready
        ? { kind: "disconnected" }
        : {
            kind: "error",
            message: "Couldn't open the web app. The gateway closed the connection."
          }
    );
  });

  const send = (bytes: Uint8Array<ArrayBuffer>) => {
    if (!finished && socket.readyState === OPEN) socket.send(bytes);
  };

  return {
    send,
    navigate: (action: TWebAppNavigation) => {
      const bytes = encodeInput({ type: "navigate", action });
      if (ready && bytes) send(bytes);
    },
    close: () => finish({ kind: "ended", reason: "You disconnected" })
  };
};
