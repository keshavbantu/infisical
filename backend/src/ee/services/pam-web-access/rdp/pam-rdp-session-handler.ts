import { TSessionContext, TSessionHandlerResult } from "../pam-web-access-types";
import { relayBinaryWebSocketToTcp } from "../shared/pam-binary-relay";

export const handleRdpSession = (ctx: TSessionContext): Promise<TSessionHandlerResult> =>
  relayBinaryWebSocketToTcp(ctx, { logPrefix: "rdp session", displayName: "RDP" });
