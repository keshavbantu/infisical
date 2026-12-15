import { useEffect, useMemo, useRef, useState } from "react";

import { parseWebAppRecordingEvent, TWebAppRecordingEvent } from "@app/lib/pam-web-app/recording";
import {
  createChunkStore,
  MAX_LOADED_BYTES,
  TChunkMeta,
  TChunkTimeline
} from "@app/lib/pam-web-app/recording-window";
import { buildReplayTimeline } from "@app/lib/pam-web-app/replay-timeline";

import { decryptOneChunk, detectChunkGaps, importSessionKeyFromBase64 } from "./decrypt";
import { useGetPamSessionPlayback } from "./queries";
import type { TPamPlaybackChunk, TPamSessionPlayback } from "./types";

type TChunkStore = ReturnType<typeof createChunkStore>;

const fallbackUrlFor = (sessionId: string) => (chunkIndex: number) =>
  `/api/v1/pam/sessions/${sessionId}/chunks/${chunkIndex}/ciphertext`;

export const useWebAppRecording = (sessionId: string, isActive: boolean) => {
  const playbackQuery = useGetPamSessionPlayback(sessionId, Boolean(sessionId), isActive);
  const playback = playbackQuery.data;
  const playbackRef = useRef<TPamSessionPlayback | undefined>(playback);
  const refetchRef = useRef(playbackQuery.refetch);
  const [store, setStore] = useState<TChunkStore | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    playbackRef.current = playback;
    refetchRef.current = playbackQuery.refetch;
  }, [playback, playbackQuery.refetch]);

  const sessionKeyB64 = playback?.sessionKey;
  useEffect(() => {
    if (!sessionKeyB64) return undefined;
    let cancelled = false;
    let created: TChunkStore | null = null;
    const fallbackUrlBuilder = fallbackUrlFor(sessionId);

    const decryptChunk = async (sessionKey: CryptoKey, chunk: TPamPlaybackChunk) => {
      const { current } = playbackRef;
      return decryptOneChunk({
        chunk,
        sessionKey,
        projectId: current?.projectId ?? "",
        sessionId,
        fallbackUrlBuilder,
        linkError: current?.playbackLinkError
      });
    };

    importSessionKeyFromBase64(sessionKeyB64)
      .then((sessionKey) => {
        if (cancelled) return;
        const findChunk = (index: number) =>
          playbackRef.current?.chunks.find((c) => c.chunkIndex === index);

        const load = async (meta: TChunkMeta): Promise<TChunkTimeline> => {
          const chunk = findChunk(meta.chunkIndex);
          if (!chunk) throw new Error(`Chunk ${meta.chunkIndex} is no longer in the recording`);
          let result = await decryptChunk(sessionKey, chunk);
          // Storage links expire a few minutes after the playback list is fetched, and a long
          // recording is watched for longer than that, so a failed download gets fresh links once.
          if (!result.ok && result.reason === "fetch") {
            await refetchRef.current();
            const refreshed = findChunk(meta.chunkIndex);
            if (refreshed) result = await decryptChunk(sessionKey, refreshed);
          }
          if (!result.ok) throw new Error(result.message);
          const parsed: TWebAppRecordingEvent[] = [];
          result.events.forEach((event) => {
            const ev = parseWebAppRecordingEvent(event);
            if (ev) parsed.push(ev);
          });
          const { frames, clicks, navigations } = buildReplayTimeline(parsed);
          return { frames, clicks, navigations };
        };

        created = createChunkStore({
          load,
          maxBytes: MAX_LOADED_BYTES,
          onChange: () => setVersion((v) => v + 1)
        });
        setStore(created);
      })
      .catch((err: unknown) => {
        if (!cancelled) setKeyError(`Invalid session key: ${(err as Error).message}`);
      });

    return () => {
      cancelled = true;
      created?.stop();
      setStore(null);
    };
  }, [sessionId, sessionKeyB64]);

  const chunks = useMemo<TChunkMeta[]>(
    () =>
      [...(playback?.chunks ?? [])]
        .sort((a, b) => a.chunkIndex - b.chunkIndex)
        .map(({ chunkIndex, startElapsedMs, endElapsedMs, ciphertextBytes }) => ({
          chunkIndex,
          startElapsedMs,
          endElapsedMs,
          ciphertextBytes
        })),
    [playback?.chunks]
  );

  const durationMs = chunks.reduce((max, c) => Math.max(max, c.endElapsedMs), 0);
  const missingChunks = useMemo(
    () => (playback?.sessionComplete ? detectChunkGaps(playback.chunks) : []),
    [playback]
  );

  return {
    store,
    chunks,
    durationMs,
    missingChunks,
    version,
    isLoadingList: playbackQuery.isPending,
    error: keyError ?? (playbackQuery.error ? (playbackQuery.error as Error).message : null)
  };
};

export type TWebAppRecording = ReturnType<typeof useWebAppRecording>;
