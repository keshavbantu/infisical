import { TSessionContext, TSessionHandlerResult } from "../pam-web-access-types";
import { relayBinaryWebSocketToTcp } from "../shared/pam-binary-relay";

export const handleWebAppSession = (ctx: TSessionContext): Promise<TSessionHandlerResult> =>
  relayBinaryWebSocketToTcp(ctx, { logPrefix: "web app session", displayName: "Web app" });
