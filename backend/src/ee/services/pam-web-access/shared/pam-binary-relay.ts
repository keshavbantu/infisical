import net from "node:net";

import { logger } from "@app/lib/logger";

import { TSessionContext, TSessionHandlerResult } from "../pam-web-access-types";

type TBinaryRelayLabels = {
  logPrefix: string;
  displayName: string;
};

const RELAY_CONNECT_TIMEOUT_MS = 30_000;
const WS_HIGH_WATER_MARK = 1024 * 1024;

const wsRawToBuffer = (raw: Buffer | ArrayBuffer | Buffer[]): Buffer => {
  if (Buffer.isBuffer(raw)) return raw;
  if (Array.isArray(raw)) return Buffer.concat(raw);
  return Buffer.from(raw);
};

export const relayBinaryWebSocketToTcp = async (
  ctx: TSessionContext,
  { logPrefix, displayName }: TBinaryRelayLabels
): Promise<TSessionHandlerResult> => {
  const { socket, relayPort, sessionId, onCleanup, earlyMessages, releaseEarlyBuffer } = ctx;

  const tcpSocket = new net.Socket();
  let cleanedUp = false;

  const teardown = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    try {
      tcpSocket.destroy();
    } catch (err) {
      logger.debug(err, `${logPrefix}: error destroying tcp socket`);
    }
  };

  return new Promise<TSessionHandlerResult>((resolve, reject) => {
    const connectTimeout = setTimeout(() => {
      logger.error({ sessionId }, `${logPrefix}: relay connect timed out`);
      if (!cleanedUp) onCleanup();
      teardown();
      reject(new Error(`${displayName} relay connection timed out`));
    }, RELAY_CONNECT_TIMEOUT_MS);

    tcpSocket.once("connect", () => {
      clearTimeout(connectTimeout);
      tcpSocket.removeAllListeners("error");

      releaseEarlyBuffer();
      for (const msg of earlyMessages) {
        if (msg.isBinary && tcpSocket.writable) {
          tcpSocket.write(msg.data);
        }
      }

      socket.on("message", (raw: Buffer | ArrayBuffer | Buffer[], isBinary: boolean) => {
        if (cleanedUp || tcpSocket.destroyed || !tcpSocket.writable) return;
        if (!isBinary) return;
        const buf = wsRawToBuffer(raw);
        if (buf.length === 0) return;
        try {
          tcpSocket.write(buf);
        } catch {
          if (!cleanedUp) onCleanup();
          teardown();
        }
      });

      tcpSocket.on("data", (chunk: Buffer) => {
        if (cleanedUp || socket.readyState !== socket.OPEN) return;
        if (socket.bufferedAmount > WS_HIGH_WATER_MARK) {
          tcpSocket.pause();
        }
        socket.send(chunk, { binary: true }, (err) => {
          if (err) {
            logger.error(err, `${logPrefix}: ws send failed`);
            if (!cleanedUp) onCleanup();
            teardown();
            return;
          }
          if (tcpSocket.isPaused() && socket.bufferedAmount <= WS_HIGH_WATER_MARK) {
            tcpSocket.resume();
          }
        });
      });

      tcpSocket.on("close", () => {
        logger.info({ sessionId }, `${logPrefix}: tcp socket closed`);
        if (!cleanedUp) onCleanup();
        teardown();
        try {
          socket.close();
        } catch (err) {
          logger.debug(err, `${logPrefix}: error closing ws after tcp close`);
        }
      });

      tcpSocket.on("error", (err) => {
        logger.error(err, `${logPrefix}: tcp socket error`);
        if (!cleanedUp) onCleanup();
        teardown();
      });

      resolve({
        cleanup: async () => {
          teardown();
        }
      });
    });

    tcpSocket.once("error", (err) => {
      clearTimeout(connectTimeout);
      logger.error(err, `${logPrefix}: failed to connect to relay`);
      if (!cleanedUp) onCleanup();
      teardown();
      reject(err);
    });

    tcpSocket.connect(relayPort, "127.0.0.1");
  });
};
