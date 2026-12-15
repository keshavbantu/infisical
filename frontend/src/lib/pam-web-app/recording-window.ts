import { CLICK_VISIBLE_MS, clicksAt, frameIndexAt, TReplayTimeline } from "./replay-timeline";

const PREFETCH_AHEAD_MS = 10_000;
export const MAX_LOOKBACK_CHUNKS = 20;
export const MAX_LOADED_BYTES = 256 * 1024 * 1024;

export type TChunkMeta = {
  chunkIndex: number;
  startElapsedMs: number;
  endElapsedMs: number;
  ciphertextBytes: number;
};

const lastStartedAtOrBefore = (chunks: TChunkMeta[], ms: number) => {
  let found = -1;
  chunks.forEach((c, i) => {
    if (c.startElapsedMs <= ms) found = i;
  });
  return found;
};

export const chunksCovering = (chunks: TChunkMeta[], fromMs: number, toMs: number) => {
  const overlapping = chunks.filter((c) => c.endElapsedMs >= fromMs && c.startElapsedMs <= toMs);
  if (overlapping.length > 0) return overlapping;
  const fallback = lastStartedAtOrBefore(chunks, fromMs);
  return fallback >= 0 ? [chunks[fallback]] : [];
};

type TResolvedFrame =
  | { kind: "frame"; key: string; payload: string }
  | { kind: "need"; chunkIndex: number }
  | { kind: "none" };

export const resolveFrame = (
  chunks: TChunkMeta[],
  ms: number,
  getTimeline: (chunkIndex: number) => TReplayTimeline | undefined
): TResolvedFrame => {
  let position = lastStartedAtOrBefore(chunks, ms);
  for (let looked = 0; position >= 0 && looked < MAX_LOOKBACK_CHUNKS; looked += 1) {
    const { chunkIndex } = chunks[position];
    const timeline = getTimeline(chunkIndex);
    if (!timeline) return { kind: "need", chunkIndex };
    const index = frameIndexAt(timeline.frames, ms);
    if (index >= 0) {
      return {
        kind: "frame",
        key: `${chunkIndex}:${index}`,
        payload: timeline.frames[index].payload
      };
    }
    position -= 1;
  }
  if (position >= 0) return { kind: "none" };

  // A recording's first frame usually lands a few milliseconds after 0, so a time before it
  // shows that frame rather than a blank player.
  for (let i = 0; i < chunks.length && i < MAX_LOOKBACK_CHUNKS; i += 1) {
    const { chunkIndex } = chunks[i];
    const timeline = getTimeline(chunkIndex);
    if (!timeline) return { kind: "need", chunkIndex };
    if (timeline.frames.length > 0) {
      return { kind: "frame", key: `${chunkIndex}:0`, payload: timeline.frames[0].payload };
    }
  }
  return { kind: "none" };
};

// The chunk the current picture is waiting for comes first, then the ones about to play.
export const chunksToLoad = (chunks: TChunkMeta[], ms: number, resolved: TResolvedFrame) => {
  const neededIndex = resolved.kind === "need" ? resolved.chunkIndex : null;
  return [
    ...chunks.filter((c) => c.chunkIndex === neededIndex),
    ...chunksCovering(chunks, ms, ms + PREFETCH_AHEAD_MS).filter(
      (c) => c.chunkIndex !== neededIndex
    )
  ];
};

export const visibleClicks = (
  chunks: TChunkMeta[],
  ms: number,
  getTimeline: (chunkIndex: number) => TReplayTimeline | undefined
) =>
  chunksCovering(chunks, ms - CLICK_VISIBLE_MS, ms).flatMap((c) =>
    clicksAt(getTimeline(c.chunkIndex)?.clicks ?? [], ms)
  );

export const createChunkStore = ({
  load,
  maxBytes,
  onChange
}: {
  load: (chunk: TChunkMeta) => Promise<TReplayTimeline>;
  maxBytes: number;
  onChange: () => void;
}) => {
  const loaded = new Map<number, { timeline: TReplayTimeline; bytes: number; wantedAt: number }>();
  const errors = new Map<number, string>();
  let wanted: TChunkMeta[] = [];
  let wantedSet = new Set<number>();
  let wantCount = 0;
  let loading: number | null = null;
  let stopped = false;

  const evict = () => {
    let total = [...loaded.values()].reduce((sum, entry) => sum + entry.bytes, 0);
    const candidates = [...loaded.entries()]
      .filter(([index]) => !wantedSet.has(index))
      .sort((a, b) => a[1].wantedAt - b[1].wantedAt);
    for (let i = 0; i < candidates.length && total > maxBytes; i += 1) {
      const [index, entry] = candidates[i];
      loaded.delete(index);
      total -= entry.bytes;
    }
  };

  const next = () => {
    if (stopped || loading !== null) return;
    const meta = wanted.find((c) => !loaded.has(c.chunkIndex) && !errors.has(c.chunkIndex));
    if (!meta) return;
    loading = meta.chunkIndex;
    load(meta)
      .then(
        (timeline) => {
          if (stopped) return;
          loaded.set(meta.chunkIndex, {
            timeline,
            bytes: meta.ciphertextBytes,
            wantedAt: wantCount
          });
          evict();
          onChange();
        },
        (err: unknown) => {
          if (stopped) return;
          errors.set(meta.chunkIndex, err instanceof Error ? err.message : String(err));
          onChange();
        }
      )
      .finally(() => {
        loading = null;
        next();
      });
  };

  return {
    want: (chunks: TChunkMeta[]) => {
      wantCount += 1;
      wanted = chunks;
      wantedSet = new Set(chunks.map((c) => c.chunkIndex));
      chunks.forEach((c) => {
        const entry = loaded.get(c.chunkIndex);
        if (entry) entry.wantedAt = wantCount;
      });
      next();
    },
    get: (chunkIndex: number) => loaded.get(chunkIndex)?.timeline,
    error: (chunkIndex: number) => errors.get(chunkIndex),
    loadedTimelines: () => [...loaded.values()].map((entry) => entry.timeline),
    stop: () => {
      stopped = true;
    }
  };
};
