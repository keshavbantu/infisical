import { useEffect, useMemo, useRef, useState } from "react";

import {
  createChunkStore,
  MAX_LOADED_BYTES,
  type TChunkMeta
} from "@app/lib/pam-web-app/recording-window";
import { buildReplayTimeline } from "@app/lib/pam-web-app/replay-timeline";

import { decryptOneChunk, detectChunkGaps, importSessionKeyFromBase64 } from "./decrypt";
import { fallbackUrlBuilderFor, useGetPamSessionPlayback } from "./queries";
import type { TPamSessionPlayback } from "./types";

type TChunkStore = ReturnType<typeof createChunkStore>;

export const useWebAppRecording = (sessionId: string, isActive: boolean) => {
  const {
    data: playback,
    refetch,
    isPending,
    error
  } = useGetPamSessionPlayback(sessionId, true, isActive);
  const playbackRef = useRef(playback);
  const [store, setStore] = useState<TChunkStore | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    playbackRef.current = playback;
  }, [playback]);

  const sessionKeyB64 = playback?.sessionKey;
  useEffect(() => {
    if (!sessionKeyB64) return undefined;
    let cancelled = false;
    let created: TChunkStore | null = null;

    const decryptChunk = (
      sessionKey: CryptoKey,
      chunkIndex: number,
      from?: TPamSessionPlayback
    ) => {
      const chunk = from?.chunks.find((c) => c.chunkIndex === chunkIndex);
      if (!from || !chunk) throw new Error(`Chunk ${chunkIndex} is no longer in the recording`);
      return decryptOneChunk({
        chunk,
        sessionKey,
        projectId: from.projectId,
        sessionId,
        fallbackUrlBuilder: fallbackUrlBuilderFor(sessionId),
        linkError: from.playbackLinkError
      });
    };

    importSessionKeyFromBase64(sessionKeyB64)
      .then((sessionKey) => {
        if (cancelled) return;
        const load = async ({ chunkIndex }: TChunkMeta) => {
          let result = await decryptChunk(sessionKey, chunkIndex, playbackRef.current);
          // Storage links expire a few minutes after the playback list is fetched, and a long
          // recording is watched for longer than that, so a failed download gets fresh links once.
          if (!result.ok && result.reason === "fetch") {
            const { data: refreshed } = await refetch();
            result = await decryptChunk(sessionKey, chunkIndex, refreshed);
          }
          if (!result.ok) throw new Error(result.message);
          return buildReplayTimeline(result.events);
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
  }, [sessionId, sessionKeyB64, refetch]);

  const chunks = useMemo<TChunkMeta[]>(
    () => [...(playback?.chunks ?? [])].sort((a, b) => a.chunkIndex - b.chunkIndex),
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
    isLoadingList: isPending,
    error: keyError ?? error?.message ?? null
  };
};

export type TWebAppRecording = ReturnType<typeof useWebAppRecording>;
