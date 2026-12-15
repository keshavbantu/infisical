import { useEffect, useState } from "react";

import type { TWebAppRecording } from "@app/hooks/api/pam/session-playback";
import {
  createChunkStore,
  MAX_LOADED_BYTES,
  type TChunkMeta
} from "@app/lib/pam-web-app/recording-window";
import type { TReplayTimeline } from "@app/lib/pam-web-app/replay-timeline";

import { DEMO_WEB_APP_URL, renderDemoWebAppJpeg, rowCenter } from "../web-access/demo-web-app";

const CHUNK_MS = 15_000;
const FRAME_EVERY_MS = 1_500;
const ROW_COUNT = 5;
const LOAD_DELAY_MS = 400;

const CHUNKS: TChunkMeta[] = Array.from({ length: 4 }, (_, index) => ({
  chunkIndex: index,
  startElapsedMs: index * CHUNK_MS + (index === 0 ? 120 : 0),
  endElapsedMs: (index + 1) * CHUNK_MS,
  ciphertextBytes: 200_000
}));

const toBase64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};

const rowAtTime = (ms: number) => Math.floor(ms / 6_000) % ROW_COUNT;

const loadDemoChunk = async (meta: TChunkMeta): Promise<TReplayTimeline> => {
  await new Promise((resolve) => {
    window.setTimeout(resolve, LOAD_DELAY_MS);
  });
  const times: number[] = [];
  for (let ms = meta.startElapsedMs; ms < meta.endElapsedMs; ms += FRAME_EVERY_MS) times.push(ms);
  const frames = await Promise.all(
    times.map(async (ms) => {
      const selectedRow = rowAtTime(ms);
      const jpeg = await renderDemoWebAppJpeg({ selectedRow, cursor: rowCenter(selectedRow) });
      return { elapsedMs: ms, payload: toBase64(jpeg) };
    })
  );
  const clicks = times
    .filter((ms) => ms > 0 && rowAtTime(ms - FRAME_EVERY_MS) !== rowAtTime(ms))
    .map((ms) => ({ elapsedMs: ms - 100, ...rowCenter(rowAtTime(ms)) }));
  const navigations: TReplayTimeline["navigations"] = [];
  if (meta.chunkIndex === 0)
    navigations.push({ elapsedMs: meta.startElapsedMs, url: DEMO_WEB_APP_URL });
  if (meta.chunkIndex === 2) {
    navigations.push({
      elapsedMs: meta.startElapsedMs + 2_000,
      url: `${DEMO_WEB_APP_URL}?service=checkout`
    });
  }
  return { frames, clicks, navigations };
};

export const useDemoWebAppRecording = (): TWebAppRecording => {
  const [version, setVersion] = useState(0);
  const [store, setStore] = useState<TWebAppRecording["store"]>(null);

  useEffect(() => {
    const created = createChunkStore({
      load: loadDemoChunk,
      maxBytes: MAX_LOADED_BYTES,
      onChange: () => setVersion((v) => v + 1)
    });
    setStore(created);
    return () => created.stop();
  }, []);

  return {
    store,
    chunks: CHUNKS,
    durationMs: CHUNKS[CHUNKS.length - 1].endElapsedMs,
    missingChunks: [],
    version,
    isLoadingList: false,
    error: null
  };
};
