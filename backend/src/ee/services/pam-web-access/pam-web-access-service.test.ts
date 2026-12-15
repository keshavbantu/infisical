import { EventEmitter } from "node:events";
import net from "node:net";

import { afterEach, describe, expect, test, vi } from "vitest";

import { setupGatewayProxy } from "@app/lib/gateway-v2/gateway-v2";
import { GatewayProxyProtocol } from "@app/lib/gateway-v2/types";

import { EventBusServiceEvents, TEventBusEvent, TEventBusSubscriber } from "../event-bus/event-bus-types";
import { PamAccountType } from "../pam/pam-enums";
import { pamWebAccessServiceFactory } from "./pam-web-access-service";
import { SessionEndReason } from "./pam-web-access-types";

const relay = vi.hoisted(() => ({ port: 0 }));

vi.mock("@app/lib/logger", () => ({
  logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() }
}));
vi.mock("@app/lib/gateway-v2/gateway-v2", () => ({
  setupGatewayProxy: vi.fn(async () => ({ port: relay.port, cleanup: vi.fn(async () => {}) })),
  withGatewayV2Proxy: vi.fn(async () => {})
}));
vi.mock("../pam-session/pam-session-access-fns", () => ({ assertUserStillActiveInOrg: vi.fn(async () => {}) }));
vi.mock("../pam-session-recording/pam-recording-quota-fns", () => ({
  assertPostgresRecordingQuota: vi.fn(async () => {})
}));
vi.mock("../pam-session/pam-session-fns", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../pam-session/pam-session-fns")>()),
  reportPamSessionEnded: vi.fn(async () => {})
}));

const SESSION_ID = "6f1f5bfa-4d8e-4b1f-9a8e-2f5c3c1d7a10";

class FakeTabSocket extends EventEmitter {
  readonly OPEN = 1;

  readyState = 1;

  received: string[] = [];

  send(data: unknown, optsOrCb?: unknown, cb?: (err?: Error) => void) {
    if (typeof data === "string") this.received.push(data);
    const done = typeof optsOrCb === "function" ? (optsOrCb as (err?: Error) => void) : cb;
    setImmediate(() => done?.());
  }

  close() {
    if (this.readyState !== 1) return;
    this.readyState = 2;
    this.received.push("<closed>");
    setImmediate(() => {
      this.readyState = 3;
      this.emit("close");
    });
  }

  ping = vi.fn();

  terminate() {
    this.close();
  }
}

const fakeEventBus = () => {
  let subscriber: TEventBusSubscriber | null = null;
  return {
    subscribe: (_type: EventBusServiceEvents, callback: TEventBusSubscriber) => {
      subscriber = callback;
      return () => {};
    },
    publishTerminated: () =>
      subscriber?.({
        type: EventBusServiceEvents.PamSessionTerminated,
        timestamp: new Date().toISOString(),
        sourceContainer: "other",
        payload: { sessionId: SESSION_ID }
      } as TEventBusEvent)
  };
};

const servers: net.Server[] = [];
afterEach(() => {
  servers.splice(0).forEach((s) => s.close());
});

const startRelay = async () => {
  const server = net.createServer((conn) => conn.on("error", () => {}));
  servers.push(server);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  relay.port = (server.address() as net.AddressInfo).port;
};

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i += 1) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => {
      setTimeout(resolve, 5);
    });
  }
};

const setup = () => {
  const bus = fakeEventBus();
  const pamSessionDAL = {
    endExpiredWebSessions: vi.fn(async () => {}),
    countActiveWebSessions: vi.fn(async () => 0),
    transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn({})),
    create: vi.fn(async () => ({ id: SESSION_ID })),
    updateById: vi.fn(async () => {}),
    activateSession: vi.fn(async () => {}),
    isSessionTerminated: vi.fn(async () => false),
    endSessionById: vi.fn(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
      return { id: SESSION_ID };
    })
  };
  const json = (value: unknown) => Buffer.from(JSON.stringify(value));
  const service = pamWebAccessServiceFactory({
    pamAccountDAL: {
      findByIdWithDetails: vi.fn(async () => ({
        id: "account-1",
        name: "app",
        projectId: "project-1",
        folderId: "folder-1",
        accountType: PamAccountType.WebApp,
        gatewayId: "gw-1",
        templatePolicies: {},
        encryptedConnectionDetails: Buffer.from("conn"),
        encryptedCredentials: Buffer.from("creds")
      }))
    },
    kmsDataKeyService: {
      createCipherPairWithDataKey: vi.fn(async () => ({
        decryptor: ({ cipherTextBlob }: { cipherTextBlob: Buffer }) =>
          cipherTextBlob.toString() === "conn"
            ? json({ url: "https://app.internal:8443", allowedHosts: [] })
            : json({ username: "u", password: "p" })
      }))
    },
    pamPermissionService: { getLaunchAccessRemainingMs: vi.fn(async () => null) },
    gatewayPoolService: {
      assertGatewayBindingInOrg: vi.fn(async () => {}),
      resolveEffectiveGatewayId: vi.fn(async () => "gw-1"),
      runWithPoolFailover: vi.fn(async (_opts: unknown, fn: (id: string) => Promise<unknown>) => ({
        result: await fn("gw-1"),
        gatewayId: "gw-1"
      }))
    },
    gatewayV2Service: { getPAMConnectionDetails: vi.fn(async () => ({})) },
    pamSessionDAL,
    userDAL: { findById: vi.fn(async () => ({ email: "user@example.com" })) },
    auditLogService: { createAuditLog: vi.fn(async () => {}) },
    eventBusService: bus
  } as never);
  return { service, bus, pamSessionDAL };
};

const connect = async () => {
  await startRelay();
  const { service, bus, pamSessionDAL } = setup();
  const socket = new FakeTabSocket();
  await service.handleWebSocketConnection({
    socket,
    accountId: "account-1",
    projectId: "project-1",
    orgId: "org-1",
    accountName: "app",
    auditLogInfo: {},
    userId: "user-1",
    actorEmail: "user@example.com",
    actorName: "User",
    actorIp: "127.0.0.1",
    actorUserAgent: "test",
    preAuthMessages: [],
    preAuthHandler: () => {}
  } as never);
  return { socket, bus, pamSessionDAL };
};

describe("web app sessions", () => {
  test("open over the normal PAM tunnel, not the RDP one", async () => {
    await connect();
    expect(setupGatewayProxy).toHaveBeenCalledWith(expect.objectContaining({ protocol: GatewayProxyProtocol.Pam }));
  });
});

describe("ending a web access session", () => {
  test("tells the tab the session was terminated before the socket closes", async () => {
    const { socket, bus } = await connect();
    expect(socket.received).toEqual([]);

    await bus.publishTerminated();
    await until(() => socket.readyState === 3);

    expect(socket.received).toEqual([
      JSON.stringify({ type: "session_end", reason: SessionEndReason.Terminated }),
      "<closed>"
    ]);
  });

  test("ends the session right away instead of waiting for the tab", async () => {
    const { socket, bus, pamSessionDAL } = await connect();
    socket.send = () => {};

    await bus.publishTerminated();
    await until(() => pamSessionDAL.endSessionById.mock.calls.length > 0);

    expect(pamSessionDAL.endSessionById).toHaveBeenCalledWith(SESSION_ID);
  });
});
