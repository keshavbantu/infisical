import { useCallback, useContext, useEffect, useRef, useState } from "react";
import axios from "axios";

import { apiRequest } from "@app/config/request";
import { createLatestFrameRenderer, decodeJpeg } from "@app/lib/pam-web-app/frame-renderer";
import { createInputController } from "@app/lib/pam-web-app/input";
import type { TWebAppNavigation } from "@app/lib/pam-web-app/protocol";
import { attachWebAppSession, type TWebAppSessionEnd } from "@app/lib/pam-web-app/session";
import { getAccessErrorMessage } from "@app/pages/pam/access-error";
import { extractMfaSessionId, useMfaChallenge } from "@app/pages/pam/components/useMfaChallenge";
import {
  isDeviceVerificationRequired,
  PamDeviceVerificationContext
} from "@app/pages/pam/PamAccountAccessPage/ReasonGate";

export type TWebAppSessionStatus =
  | { kind: "connecting" }
  | { kind: "live" }
  | TWebAppSessionEnd
  | { kind: "verifying-device" };

// DOM events keep these on the prototype, so spreading an event would drop them.
const modifierFlags = (event: MouseEvent | KeyboardEvent) => ({
  altKey: event.altKey,
  ctrlKey: event.ctrlKey,
  metaKey: event.metaKey,
  shiftKey: event.shiftKey
});

type Options = { accountId: string; reason?: string; mfaSessionId?: string };

const buildSocketUrl = (accountId: string, ticket: string) => {
  const { protocol, host } = window.location;
  const wsProtocol = protocol === "https:" ? "wss:" : "ws:";
  return `${wsProtocol}//${host}/api/v1/pam/accounts/${accountId}/web-access?ticket=${encodeURIComponent(ticket)}`;
};

export const useWebAppSession = ({ accountId, reason, mfaSessionId }: Options) => {
  const { deviceVerificationId, requestDeviceCheck } = useContext(PamDeviceVerificationContext);
  const deviceVerificationIdRef = useRef(deviceVerificationId);
  useEffect(() => {
    deviceVerificationIdRef.current = deviceVerificationId;
  }, [deviceVerificationId]);
  const mfaSessionIdRef = useRef(mfaSessionId);
  const runMfaChallenge = useMfaChallenge();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [status, setStatus] = useState<TWebAppSessionStatus>({ kind: "connecting" });
  const [pageUrl, setPageUrl] = useState("");
  const navigateRef = useRef<((action: TWebAppNavigation) => void) | null>(null);
  const disposeRef = useRef<(() => void) | null>(null);
  const closeRef = useRef<(() => void) | null>(null);
  const generationRef = useRef(0);

  const requestTicket = useCallback(
    async (ticketMfaSessionId?: string) => {
      const { data } = await apiRequest.post<{ ticket: string }>(
        `/api/v1/pam/accounts/${accountId}/web-access-ticket`,
        {
          reason,
          mfaSessionId: ticketMfaSessionId,
          deviceVerificationId: deviceVerificationIdRef.current
        }
      );
      return data.ticket;
    },
    [accountId, reason]
  );

  const obtainTicket = useCallback(
    async (isCurrent: () => boolean): Promise<string | null> => {
      // The backend spends an MFA session on first use, so a reconnect has to run a fresh challenge.
      const initialMfaSessionId = mfaSessionIdRef.current;
      mfaSessionIdRef.current = undefined;
      try {
        return await requestTicket(initialMfaSessionId);
      } catch (err) {
        if (isDeviceVerificationRequired(err)) {
          requestDeviceCheck();
          return null;
        }
        const challengeMfaSessionId = extractMfaSessionId(err);
        if (!challengeMfaSessionId || !isCurrent()) throw err;
        const outcome = await runMfaChallenge(challengeMfaSessionId);
        if (!isCurrent()) return null;
        if (outcome === "blocked") {
          throw new Error(
            "Allow pop-ups for this site to complete MFA verification, then reconnect."
          );
        }
        if (outcome === "failed") {
          throw new Error("MFA verification timed out or failed. Reconnect to try again.");
        }
        return requestTicket(challengeMfaSessionId);
      }
    },
    [requestTicket, requestDeviceCheck, runMfaChallenge]
  );

  const start = useCallback((socketUrl: string) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext("2d");
    const renderer = createLatestFrameRenderer({
      decode: decodeJpeg,
      draw: (image) => context?.drawImage(image, 0, 0, canvas.width, canvas.height)
    });
    let session: ReturnType<typeof attachWebAppSession> | null = null;
    const input = createInputController({
      send: (bytes) => session?.send(bytes),
      getRect: () => canvas.getBoundingClientRect()
    });

    session = attachWebAppSession(() => new WebSocket(socketUrl), {
      onReady: (page) => {
        canvas.width = page.width;
        canvas.height = page.height;
        input.ready(page);
        setStatus({ kind: "live" });
        canvas.focus();
      },
      onPage: setPageUrl,
      onFrame: (jpeg) => renderer.push(jpeg),
      onEnd: (end) => {
        input.stop();
        renderer.stop();
        setStatus(end);
      }
    });

    const onPointer = (action: "down" | "up" | "move") => (event: PointerEvent) => {
      if (action === "down") {
        canvas.focus();
        // Keeps the release coming to the canvas when a drag ends outside it.
        canvas.setPointerCapture(event.pointerId);
      }
      input.pointer({
        ...modifierFlags(event),
        action,
        clientX: event.clientX,
        clientY: event.clientY,
        button: event.button
      });
      if (action !== "move") event.preventDefault();
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      input.wheel(event);
    };
    const onKey = (action: "down" | "up") => (event: KeyboardEvent) => {
      event.preventDefault();
      input.key({
        ...modifierFlags(event),
        action,
        key: event.key,
        code: event.code,
        keyCode: event.keyCode
      });
    };
    const onContextMenu = (event: Event) => event.preventDefault();

    const listeners: [string, EventListener][] = [
      ["pointerdown", onPointer("down") as EventListener],
      ["pointerup", onPointer("up") as EventListener],
      ["pointermove", onPointer("move") as EventListener],
      ["wheel", onWheel as EventListener],
      ["keydown", onKey("down") as EventListener],
      ["keyup", onKey("up") as EventListener],
      ["contextmenu", onContextMenu]
    ];
    listeners.forEach(([type, fn]) => canvas.addEventListener(type, fn, { passive: false }));

    navigateRef.current = (action) => {
      session?.navigate(action);
      canvas.focus();
    };
    closeRef.current = () => session?.close();
    disposeRef.current = () => {
      listeners.forEach(([type, fn]) => canvas.removeEventListener(type, fn));
      input.stop();
      renderer.stop();
      session?.close();
    };
  }, []);

  const connect = useCallback(async () => {
    disposeRef.current?.();
    disposeRef.current = null;
    generationRef.current += 1;
    const generation = generationRef.current;
    const isCurrent = () => generation === generationRef.current;
    setStatus({ kind: "connecting" });

    const ticket = await obtainTicket(isCurrent);
    if (!isCurrent()) return;
    if (!ticket) {
      setStatus({ kind: "verifying-device" });
      return;
    }
    start(buildSocketUrl(accountId, ticket));
  }, [accountId, obtainTicket, start]);

  const handleConnectError = useCallback((err: unknown) => {
    const fallback = "Couldn't start the web app session.";
    let message = fallback;
    if (axios.isAxiosError(err)) message = getAccessErrorMessage(err, fallback);
    else if (err instanceof Error && err.message) message = err.message;
    setStatus({ kind: "error", message });
  }, []);

  useEffect(() => {
    // Issuing a ticket replaces the user's previous one, so a mount that is undone straight away
    // (StrictMode in development) must not ask for one, or it can cancel the ticket actually used.
    const startTimer = setTimeout(() => {
      connect().catch(handleConnectError);
    }, 0);
    return () => {
      clearTimeout(startTimer);
      generationRef.current += 1;
      disposeRef.current?.();
    };
  }, []);

  return {
    canvasRef,
    status,
    pageUrl,
    navigate: (action: TWebAppNavigation) => navigateRef.current?.(action),
    disconnect: () => closeRef.current?.(),
    reconnect: () => {
      connect().catch(handleConnectError);
    }
  };
};
