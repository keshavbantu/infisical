import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@infisical/cipher/ui/button";
import { RemoteDesktop, type RemoteDesktopStatus } from "@infisical/cipher/ui/remote-desktop";
import { isAxiosError } from "axios";
import { ArrowLeft, ArrowRight, House, RotateCw } from "lucide-react";

import type { TPamAccount } from "@app/hooks/api/pam";
import { createLatestFrameRenderer, decodeJpeg } from "@app/lib/pam-web-app/frame-renderer";
import { createInputController } from "@app/lib/pam-web-app/input";
import { keyCodeOf } from "@app/lib/pam-web-app/key-codes";
import type { TWebAppNavigation } from "@app/lib/pam-web-app/protocol";
import { attachWebAppSession, type TWebAppSessionEnd } from "@app/lib/pam-web-app/session";

import { errorMessage } from "../../access/toast";
import { useV4Adapter } from "../../data/adapters";
import { MFA_FAILED, mfaSessionIdOf } from "./web-access";

import styles from "./web-app-session.module.css";

const DEFAULT_PAGE = { width: 1280, height: 800 };
const NO_MODIFIERS = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

const NAVIGATION: { action: TWebAppNavigation; label: string; icon: typeof House }[] = [
  { action: "back", label: "Back", icon: ArrowLeft },
  { action: "forward", label: "Forward", icon: ArrowRight },
  { action: "reload", label: "Reload", icon: RotateCw },
  { action: "home", label: "Home", icon: House }
];

const endMessage = (end: TWebAppSessionEnd) => {
  if (end.kind === "ended") return end.reason;
  if (end.kind === "error") return end.message;
  return "Connection lost. Reconnect to continue.";
};

export const WebAppSession = ({
  account,
  reason,
  mfaSessionId
}: {
  account: TPamAccount;
  reason?: string;
  mfaSessionId?: string;
}) => {
  const webAccess = useV4Adapter("pam").useWebAccess();
  const runMfa = useV4Adapter("pamAccess").useMfaChallenge();
  const [status, setStatus] = useState<RemoteDesktopStatus>("connecting");
  const [error, setError] = useState<string>();
  const [page, setPage] = useState(DEFAULT_PAGE);
  const [pageUrl, setPageUrl] = useState("");
  const navigateRef = useRef<((action: TWebAppNavigation) => void) | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const generationRef = useRef(0);
  const mfaRef = useRef(mfaSessionId);
  const closeRef = useRef<(() => void) | null>(null);
  const inputRef = useRef<ReturnType<typeof createInputController> | null>(null);
  // Cipher's pointer events don't carry modifier keys, so the last key event's are reused.
  const modifiersRef = useRef(NO_MODIFIERS);

  const teardown = () => {
    closeRef.current?.();
    closeRef.current = null;
    inputRef.current = null;
    navigateRef.current = null;
  };

  const connect = async () => {
    teardown();
    generationRef.current += 1;
    const generation = generationRef.current;
    const isCurrent = () => generation === generationRef.current;
    setStatus("connecting");
    setError(undefined);
    const requestTicket = (ticketMfaSessionId?: string) =>
      webAccess.requestTicket({ accountId: account.id, reason, mfaSessionId: ticketMfaSessionId });
    try {
      // The backend consumes an MFA session on first use, so a reconnect runs a fresh challenge
      const initialMfaSessionId = mfaRef.current;
      mfaRef.current = undefined;
      let ticket: string;
      try {
        ticket = await requestTicket(initialMfaSessionId);
      } catch (ticketError) {
        const challenge = mfaSessionIdOf(ticketError);
        if (!challenge || !isCurrent()) throw ticketError;
        const outcome = await runMfa(challenge);
        if (!isCurrent()) return;
        if (outcome !== "verified") throw new Error(MFA_FAILED[outcome]);
        ticket = await requestTicket(challenge);
      }
      if (!isCurrent()) return;

      let pageSize = DEFAULT_PAGE;
      const renderer = createLatestFrameRenderer({
        decode: decodeJpeg,
        draw: (image) => canvasRef.current?.getContext("2d")?.drawImage(image, 0, 0)
      });
      let session: ReturnType<typeof attachWebAppSession> | null = null;
      // Cipher already scales pointer positions to page pixels, so the frame is the page itself.
      const input = createInputController({
        send: (bytes) => session?.send(bytes),
        getRect: () => ({ left: 0, top: 0, ...pageSize })
      });
      session = attachWebAppSession(() => webAccess.openWebApp({ accountId: account.id, ticket }), {
        onReady: (size) => {
          if (!isCurrent()) return;
          pageSize = size;
          setPage(size);
          input.ready(size);
          setStatus("connected");
        },
        onPage: (url) => {
          if (isCurrent()) setPageUrl(url);
        },
        onFrame: (jpeg) => renderer.push(jpeg),
        onEnd: (end) => {
          input.stop();
          renderer.stop();
          if (!isCurrent()) return;
          inputRef.current = null;
          setStatus("error");
          setError(endMessage(end));
        }
      });
      inputRef.current = input;
      navigateRef.current = (action) => session?.navigate(action);
      closeRef.current = () => {
        input.stop();
        renderer.stop();
        session?.close();
      };
    } catch (connectError) {
      if (!isCurrent()) return;
      let text = "Couldn't start the web app session.";
      if (isAxiosError(connectError)) text = errorMessage(connectError) ?? text;
      else if (connectError instanceof Error && connectError.message) text = connectError.message;
      setStatus("error");
      setError(text);
    }
  };

  const startSession = useEffectEvent(() => {
    connect();
  });

  useEffect(() => {
    // Issuing a ticket replaces the user's previous one, so a mount that is undone straight away
    // (StrictMode in development) must not ask for one, or it can cancel the ticket actually used.
    const startTimer = window.setTimeout(startSession, 0);
    return () => {
      window.clearTimeout(startTimer);
      generationRef.current += 1;
      teardown();
    };
  }, []);

  return (
    <>
      {status === "connected" && (
        <div className={styles.toolbar}>
          {NAVIGATION.map(({ action, label, icon }) => (
            <Button
              key={action}
              variant="ghost"
              size="icon-sm"
              icon={icon}
              iconOnly
              aria-label={label}
              onClick={() => navigateRef.current?.(action)}
            />
          ))}
          <span className={styles.address} title={pageUrl}>
            {pageUrl}
          </span>
        </div>
      )}
      <RemoteDesktop
        label={account.name}
        status={status}
        error={error}
        desktopSize={page}
        canvasRef={canvasRef}
        style={{ flex: 1 }}
        details={[{ label: "Account", value: account.name }]}
        onPointer={(event) =>
          inputRef.current?.pointer({
            action: event.type,
            clientX: event.x,
            clientY: event.y,
            button: event.button,
            ...modifiersRef.current
          })
        }
        onWheel={(event) =>
          inputRef.current?.wheel({
            clientX: event.x,
            clientY: event.y,
            deltaX: event.deltaX,
            deltaY: event.deltaY,
            deltaMode: event.deltaMode
          })
        }
        onKey={(event) => {
          const modifiers = {
            altKey: event.altKey,
            ctrlKey: event.ctrlKey,
            metaKey: event.metaKey,
            shiftKey: event.shiftKey
          };
          modifiersRef.current = modifiers;
          inputRef.current?.key({
            action: event.type,
            key: event.key,
            code: event.code,
            keyCode: keyCodeOf(event.code),
            ...modifiers
          });
        }}
        onDisconnect={() => {
          generationRef.current += 1;
          teardown();
          setStatus("disconnected");
        }}
        onReconnect={connect}
      />
    </>
  );
};
