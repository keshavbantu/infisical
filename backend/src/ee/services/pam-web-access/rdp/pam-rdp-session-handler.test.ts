import { EventEmitter } from "node:events";
import net from "node:net";

import { afterEach, describe, expect, test, vi } from "vitest";
import type WebSocket from "ws";

import { TEarlyBufferedMsg, TSessionContext } from "../pam-web-access-types";
import { handleRdpSession } from "./pam-rdp-session-handler";

vi.mock("@app/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const HIGH_WATER_MARK = 1024 * 1024;

class FakeSocket extends EventEmitter {
  readonly OPEN = 1;

  readyState = 1;

  bufferedAmount = 0;

  sent: Buffer[] = [];

  pendingCallbacks: ((err?: Error) => void)[] = [];

  holdCallbacks = false;

  failSends = false;

  closed = false;

  send(data: Buffer, _opts: { binary: boolean }, cb: (err?: Error) => void) {
    this.sent.push(Buffer.from(data));
    if (this.failSends) {
      cb(new Error("send failed"));
      return;
    }
    if (this.holdCallbacks) {
      this.pendingCallbacks.push(cb);
      return;
    }
    cb();
  }

  close() {
    this.closed = true;
    this.readyState = 3;
  }
}

type TRelayTarget = {
  port: number;
  received: () => Buffer;
  connections: net.Socket[];
  connected: Promise<net.Socket>;
  close: () => Promise<void>;
};

const startRelayTarget = async (): Promise<TRelayTarget> => {
  const chunks: Buffer[] = [];
  const connections: net.Socket[] = [];
  let onConnection: (s: net.Socket) => void = () => {};
  const connected = new Promise<net.Socket>((resolve) => {
    onConnection = resolve;
  });
  const server = net.createServer((conn) => {
    connections.push(conn);
    conn.on("data", (d: Buffer) => chunks.push(d));
    conn.on("error", () => {});
    onConnection(conn);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    port: (server.address() as net.AddressInfo).port,
    received: () => Buffer.concat(chunks),
    connections,
    connected,
    close: () =>
      new Promise<void>((resolve) => {
        connections.forEach((c) => c.destroy());
        server.close(() => resolve());
      })
  };
};

const freePort = async () => {
  const target = await startRelayTarget();
  await target.close();
  return target.port;
};

const until = async (check: () => boolean, timeoutMs = 2000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("condition not met in time");
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
};

const buildContext = (socket: FakeSocket, relayPort: number, earlyMessages: TEarlyBufferedMsg[] = []) => {
  const onCleanup = vi.fn();
  const releaseEarlyBuffer = vi.fn();
  const ctx = {
    socket: socket as unknown as WebSocket,
    relayPort,
    resourceName: "box",
    sessionId: "session-1",
    sendMessage: vi.fn(),
    sendSessionEnd: vi.fn(),
    isNearSessionExpiry: () => false,
    onCleanup,
    earlyMessages,
    releaseEarlyBuffer
  } satisfies TSessionContext;
  return { ctx, onCleanup, releaseEarlyBuffer };
};

const targets: TRelayTarget[] = [];
const newTarget = async () => {
  const target = await startRelayTarget();
  targets.push(target);
  return target;
};

afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await Promise.all(targets.splice(0).map((t) => t.close()));
});

describe("handleRdpSession byte relay", () => {
  test("sends early binary messages first, in order, then live binary messages unchanged", async () => {
    const target = await newTarget();
    const socket = new FakeSocket();
    const { ctx, releaseEarlyBuffer } = buildContext(socket, target.port, [
      { data: Buffer.from("early-1|"), isBinary: true },
      { data: Buffer.from("early-text|"), isBinary: false },
      { data: Buffer.from("early-2|"), isBinary: true }
    ]);

    await handleRdpSession(ctx);
    expect(releaseEarlyBuffer).toHaveBeenCalled();

    socket.emit("message", Buffer.from("live-1|"), true);
    socket.emit("message", Buffer.from("live-text|"), false);
    socket.emit("message", Buffer.alloc(0), true);
    socket.emit("message", [Buffer.from("li"), Buffer.from("ve-2|")], true);
    socket.emit("message", new Uint8Array(Buffer.from("live-3")).buffer, true);

    await until(() => target.received().toString().endsWith("live-3"));
    expect(target.received().toString()).toBe("early-1|early-2|live-1|live-2|live-3");
  });

  test("passes bytes from the relay to the socket as they arrive", async () => {
    const target = await newTarget();
    const socket = new FakeSocket();
    const { ctx } = buildContext(socket, target.port);

    await handleRdpSession(ctx);
    const conn = await target.connected;
    conn.write(Buffer.from([0, 1, 2, 255]));

    await until(() => socket.sent.length > 0);
    expect(Buffer.concat(socket.sent)).toEqual(Buffer.from([0, 1, 2, 255]));
  });

  test("stops reading from the relay while the socket holds more than 1MB, and resumes once it drains", async () => {
    const target = await newTarget();
    const socket = new FakeSocket();
    socket.holdCallbacks = true;
    socket.bufferedAmount = HIGH_WATER_MARK + 1;
    const { ctx } = buildContext(socket, target.port);

    await handleRdpSession(ctx);
    const conn = await target.connected;
    conn.write("first");
    await until(() => socket.sent.length === 1);

    conn.write("second");
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    expect(socket.sent.map(String)).toEqual(["first"]);

    socket.bufferedAmount = 0;
    socket.holdCallbacks = false;
    socket.pendingCallbacks.splice(0).forEach((cb) => cb());

    await until(() => Buffer.concat(socket.sent).toString() === "firstsecond");
  });

  test("when the relay closes, cleans up once and closes the socket", async () => {
    const target = await newTarget();
    const socket = new FakeSocket();
    const { ctx, onCleanup } = buildContext(socket, target.port);

    await handleRdpSession(ctx);
    const conn = await target.connected;
    conn.end();

    await until(() => socket.closed);
    expect(onCleanup).toHaveBeenCalledTimes(1);
  });

  test("when a send to the socket fails, cleans up once and drops the relay", async () => {
    const target = await newTarget();
    const socket = new FakeSocket();
    socket.failSends = true;
    const { ctx, onCleanup } = buildContext(socket, target.port);

    await handleRdpSession(ctx);
    const conn = await target.connected;
    const relayClosed = new Promise((resolve) => {
      conn.on("close", resolve);
    });
    conn.write("frame");
    conn.write("frame");

    await relayClosed;
    expect(onCleanup).toHaveBeenCalledTimes(1);
  });

  test("the returned cleanup drops the relay connection", async () => {
    const target = await newTarget();
    const socket = new FakeSocket();
    const { ctx } = buildContext(socket, target.port);

    const result = await handleRdpSession(ctx);
    const conn = await target.connected;
    const relayClosed = new Promise((resolve) => {
      conn.on("close", resolve);
    });

    await result.cleanup();
    await relayClosed;
  });

  test("rejects and cleans up once when nothing is listening on the relay port", async () => {
    const socket = new FakeSocket();
    const { ctx, onCleanup } = buildContext(socket, await freePort());

    await expect(handleRdpSession(ctx)).rejects.toThrow();
    expect(onCleanup).toHaveBeenCalledTimes(1);
  });

  test("gives up after 30 seconds if the relay never connects", async () => {
    vi.useFakeTimers();
    vi.spyOn(net.Socket.prototype, "connect").mockImplementation(function noConnect(this: net.Socket) {
      return this;
    });
    const socket = new FakeSocket();
    const { ctx, onCleanup } = buildContext(socket, 1);

    const pending = handleRdpSession(ctx);
    const assertion = expect(pending).rejects.toThrow("RDP relay connection timed out");
    vi.advanceTimersByTime(29_999);
    expect(onCleanup).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await assertion;
    expect(onCleanup).toHaveBeenCalledTimes(1);
  });
});
