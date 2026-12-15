import { ArrowLeft, ArrowRight, House, RotateCw, TriangleAlert } from "lucide-react";

import { Button, IconButton, PageLoader } from "@app/components/v3";
import { TPamAccount } from "@app/hooks/api/pam";
import type { TWebAppNavigation } from "@app/lib/pam-web-app/protocol";

import { DisconnectedScreen } from "./DisconnectedScreen";
import { useWebAppSession } from "./useWebAppSession";
import { WebAccessStatusCard } from "./WebAccessStatusCard";

type Props = {
  account: TPamAccount;
  reason?: string;
  mfaSessionId?: string;
};

const STATUS_BAR: Record<string, { label: string; dot: string }> = {
  connecting: { label: "Connecting", dot: "bg-warning" },
  "verifying-device": { label: "Waiting for device verification", dot: "bg-warning" },
  live: { label: "Connected", dot: "bg-success" },
  ended: { label: "Session ended", dot: "bg-muted" },
  disconnected: { label: "Disconnected", dot: "bg-muted" },
  error: { label: "Error", dot: "bg-danger" }
};

const NAVIGATION: { action: TWebAppNavigation; label: string; Icon: typeof House }[] = [
  { action: "back", label: "Back", Icon: ArrowLeft },
  { action: "forward", label: "Forward", Icon: ArrowRight },
  { action: "reload", label: "Reload", Icon: RotateCw },
  { action: "home", label: "Home", Icon: House }
];

export const WebAppContent = ({ account, reason, mfaSessionId }: Props) => {
  const { canvasRef, status, pageUrl, navigate, disconnect, reconnect } = useWebAppSession({
    accountId: account.id,
    reason,
    mfaSessionId
  });
  const bar = STATUS_BAR[status.kind];

  return (
    <div className="flex h-dvh w-screen flex-col bg-background">
      {status.kind === "live" && (
        <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border bg-card px-2">
          {NAVIGATION.map(({ action, label, Icon }) => (
            <IconButton
              key={action}
              variant="ghost-muted"
              size="xs"
              aria-label={label}
              title={label}
              onClick={() => navigate(action)}
            >
              <Icon />
            </IconButton>
          ))}
          <span
            className="ml-1 min-w-0 flex-1 truncate rounded-sm bg-background px-3 py-1 font-mono text-xs text-muted"
            title={pageUrl}
          >
            {pageUrl}
          </span>
        </div>
      )}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
        <canvas
          ref={canvasRef}
          tabIndex={0}
          aria-label={`${account.name} web app`}
          className="h-full w-full cursor-default object-contain outline-none"
        />
        {status.kind === "connecting" && (
          <div className="absolute inset-0 z-10">
            <PageLoader text="Opening the web app..." />
          </div>
        )}
        {status.kind === "error" && (
          <WebAccessStatusCard
            overlay
            tone="danger"
            icon={TriangleAlert}
            title="Couldn't open the web app"
            description={status.message}
          >
            <Button variant="pam" isFullWidth onClick={reconnect}>
              Reconnect
            </Button>
          </WebAccessStatusCard>
        )}
        {status.kind === "ended" && (
          <DisconnectedScreen
            onReconnect={reconnect}
            title="Session ended"
            description={`${status.reason.replace(/\.$/, "")}. Reconnect to start a new session.`}
          />
        )}
        {status.kind === "disconnected" && (
          <DisconnectedScreen
            onReconnect={reconnect}
            title="Connection lost"
            description="The connection to the web app dropped. Reconnect to start a new session."
          />
        )}
      </div>
      <div className="flex h-[33px] shrink-0 items-center justify-between border-t border-border bg-card px-3 text-xs">
        <span className="flex items-center gap-1.5">
          <span className={`inline-block size-2 rounded-full ${bar.dot}`} />
          <span className="text-muted">{bar.label}</span>
          {status.kind === "live" && (
            <button
              type="button"
              onClick={disconnect}
              className="ml-2 text-muted hover:text-danger"
            >
              Disconnect
            </button>
          )}
        </span>
        <span>
          <span className="text-muted">Account:</span>{" "}
          <span className="text-muted">{account.name}</span>
        </span>
      </div>
    </div>
  );
};
