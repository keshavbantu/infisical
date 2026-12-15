import { describe, expect, test, vi } from "vitest";

import { PamAccountType } from "../pam/pam-enums";
import { SESSION_HANDLERS } from "./pam-session-handlers";
import { TSessionContext } from "./pam-web-access-types";
import { relayBinaryWebSocketToTcp } from "./shared/pam-binary-relay";

vi.mock("./shared/pam-binary-relay", () => ({
  relayBinaryWebSocketToTcp: vi.fn(async () => ({ cleanup: async () => {} }))
}));

describe("web app sessions", () => {
  test("open in the browser and reach the gateway as a web-app session", () => {
    expect(SESSION_HANDLERS[PamAccountType.WebApp]?.gatewayAccountType).toBe(PamAccountType.WebApp);
  });

  test("pass bytes through untouched, over the same relay as RDP", async () => {
    const ctx = { sessionId: "session-1" } as TSessionContext;
    await SESSION_HANDLERS[PamAccountType.WebApp]?.handler(ctx, { connectionDetails: {}, credentials: {} });
    expect(relayBinaryWebSocketToTcp).toHaveBeenCalledWith(ctx, {
      logPrefix: "web app session",
      displayName: "Web app"
    });
  });
});
