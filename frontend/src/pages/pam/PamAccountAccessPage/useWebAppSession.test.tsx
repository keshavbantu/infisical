// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";

import { useWebAppSession } from "./useWebAppSession";

const api = vi.hoisted(() => ({ post: vi.fn() }));

vi.mock("@app/config/request", () => ({ apiRequest: api }));
vi.mock("@app/pages/pam/components/useMfaChallenge", () => ({
  extractMfaSessionId: () => null,
  useMfaChallenge: () => vi.fn()
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class FakeWebSocket {
  static opened: string[] = [];

  binaryType = "blob";

  readyState = 0;

  constructor(url: string) {
    FakeWebSocket.opened.push(url);
  }

  addEventListener = vi.fn();

  send = vi.fn();

  close = vi.fn();
}

const Session = () => {
  const { canvasRef } = useWebAppSession({ accountId: "account-1" });
  return <canvas ref={canvasRef} />;
};

afterEach(() => {
  api.post.mockReset();
  FakeWebSocket.opened = [];
  document.body.innerHTML = "";
});

describe("useWebAppSession", () => {
  test("asks for a single ticket when React mounts it twice in development", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    api.post.mockResolvedValue({ data: { ticket: "user-1:abc" } });
    const container = document.body.appendChild(document.createElement("div"));
    const root = createRoot(container);

    act(() => {
      root.render(
        <StrictMode>
          <Session />
        </StrictMode>
      );
    });
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 10);
      });
    });

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.opened).toHaveLength(1);
    act(() => root.unmount());
  });
});
