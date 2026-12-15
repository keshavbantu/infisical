import { describe, expect, test, vi } from "vitest";

import { WebAppMessageType } from "./protocol";
import { attachWebAppSession, type TWebAppSessionSocket } from "./session";

class FakeSocket extends EventTarget implements TWebAppSessionSocket {
  binaryType: BinaryType = "blob";

  readyState = 1;

  sent: Uint8Array[] = [];

  closed = false;

  send(data: Uint8Array) {
    this.sent.push(data);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }

  receive(data: ArrayBuffer | string) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  drop() {
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
}

const message = (type: number, body: Uint8Array) => {
  const out = new Uint8Array(5 + body.length);
  new DataView(out.buffer).setUint32(0, body.length + 1);
  out[4] = type;
  out.set(body, 5);
  return out.buffer;
};
const control = (value: unknown) =>
  message(WebAppMessageType.Control, new TextEncoder().encode(JSON.stringify(value)));
const frame = (...bytes: number[]) =>
  message(WebAppMessageType.Frame, new Uint8Array([0xff, 0xd8, ...bytes]));

const setup = () => {
  const socket = new FakeSocket();
  const handlers = { onReady: vi.fn(), onPage: vi.fn(), onFrame: vi.fn(), onEnd: vi.fn() };
  const session = attachWebAppSession(() => socket, handlers);
  return { socket, session, ...handlers };
};

describe("attachWebAppSession", () => {
  test("reports the page size on ready, then each frame", () => {
    const { socket, onReady, onFrame } = setup();
    expect(socket.binaryType).toBe("arraybuffer");
    socket.receive(control({ type: "ready", width: 1280, height: 800 }));
    socket.receive(frame(1));
    expect(onReady).toHaveBeenCalledWith({ width: 1280, height: 800 });
    expect(onFrame).toHaveBeenCalledWith(new Uint8Array([0xff, 0xd8, 1]));
  });

  test("reports the current page and sends navigation once ready", () => {
    const { socket, session, onPage } = setup();
    session.navigate("back");
    expect(socket.sent).toHaveLength(0);
    socket.receive(control({ type: "ready", width: 1280, height: 800 }));
    socket.receive(control({ type: "page", url: "https://app.corp/orders" }));
    expect(onPage).toHaveBeenCalledWith("https://app.corp/orders");
    session.navigate("back");
    expect(new TextDecoder().decode(socket.sent[0].subarray(5))).toBe(
      '{"type":"navigate","action":"back"}'
    );
  });

  test("ends with the gateway's reason", () => {
    const { socket, onEnd } = setup();
    socket.receive(control({ type: "ready", width: 1280, height: 800 }));
    socket.receive(control({ type: "ended", reason: "The app closed the page" }));
    socket.drop();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith({ kind: "ended", reason: "The app closed the page" });
  });

  test("ends with the backend's reason from a text session_end", () => {
    const { socket, onEnd } = setup();
    socket.receive(control({ type: "ready", width: 1280, height: 800 }));
    socket.receive(
      JSON.stringify({ type: "output", data: "Maximum concurrent sessions reached\n" })
    );
    socket.receive(JSON.stringify({ type: "session_end", reason: "This session was terminated" }));
    socket.drop();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith({ kind: "ended", reason: "This session was terminated" });
  });

  test("reports a dropped connection as disconnected, not as a normal end", () => {
    const { socket, onEnd } = setup();
    socket.receive(control({ type: "ready", width: 1280, height: 800 }));
    socket.drop();
    expect(onEnd).toHaveBeenCalledWith({ kind: "disconnected" });
  });

  test("reports a connection that closes before the page is ready as a failure", () => {
    const { socket, onEnd } = setup();
    socket.drop();
    expect(onEnd).toHaveBeenCalledWith({
      kind: "error",
      message: expect.stringMatching(/couldn't/i)
    });
  });

  test("closes the session when the stream can't be read", () => {
    const { socket, onEnd, onFrame } = setup();
    socket.receive(message(0x7f, new Uint8Array([1])));
    socket.receive(frame(1));
    expect(socket.closed).toBe(true);
    expect(onFrame).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith({
      kind: "error",
      message: expect.stringMatching(/unknown message type/)
    });
  });

  test("sends input only while the socket is open", () => {
    const { socket, session } = setup();
    session.send(new Uint8Array([1]));
    socket.drop();
    session.send(new Uint8Array([2]));
    expect(socket.sent).toEqual([new Uint8Array([1])]);
  });

  test("a disconnect the user asked for ends the session as ended", () => {
    const { socket, session, onEnd } = setup();
    socket.receive(control({ type: "ready", width: 1280, height: 800 }));
    session.close();
    expect(socket.closed).toBe(true);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledWith({ kind: "ended", reason: "You disconnected" });
  });

  test("closes a socket that is still connecting when the user leaves", () => {
    const { socket, session } = setup();
    socket.readyState = 0;
    session.close();
    expect(socket.closed).toBe(true);
  });
});
