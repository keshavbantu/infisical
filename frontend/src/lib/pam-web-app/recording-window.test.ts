import { describe, expect, test, vi } from "vitest";

import {
  chunksCovering,
  createChunkStore,
  MAX_LOOKBACK_CHUNKS,
  resolveFrame,
  TChunkMeta,
  TChunkTimeline
} from "./recording-window";

const chunk = (chunkIndex: number, startElapsedMs: number, endElapsedMs: number, bytes = 100) => ({
  chunkIndex,
  startElapsedMs,
  endElapsedMs,
  ciphertextBytes: bytes
});

const frames = (...times: number[]): TChunkTimeline => ({
  frames: times.map((t) => ({ elapsedMs: t, payload: `f${t}` })),
  clicks: [],
  navigations: []
});

const CHUNKS = [
  chunk(0, 0, 1000),
  chunk(1, 1000, 2000),
  chunk(2, 2000, 3000),
  chunk(3, 3000, 4000)
];

describe("chunksCovering", () => {
  test("returns the chunks that overlap the time range, in order", () => {
    expect(chunksCovering(CHUNKS, 1500, 2500).map((c) => c.chunkIndex)).toEqual([1, 2]);
  });

  test("falls back to the last chunk that started before a time in a gap or past the end", () => {
    const withGap = [chunk(0, 0, 1000), chunk(2, 2000, 3000)];
    expect(chunksCovering(withGap, 1500, 1600).map((c) => c.chunkIndex)).toEqual([0]);
    expect(chunksCovering(CHUNKS, 9000, 9500).map((c) => c.chunkIndex)).toEqual([3]);
  });

  test("returns nothing for a recording with no chunks", () => {
    expect(chunksCovering([], 0, 1000)).toEqual([]);
  });
});

describe("resolveFrame", () => {
  test("finds the newest frame at or before the time in the chunk that covers it", () => {
    const loaded = new Map([[1, frames(1100, 1400, 1900)]]);
    expect(resolveFrame(CHUNKS, 1500, (i) => loaded.get(i))).toEqual({
      kind: "frame",
      key: "1:1",
      payload: "f1400"
    });
  });

  test("looks back to earlier chunks when the page didn't change for a while", () => {
    const loaded = new Map([
      [0, frames(100, 900)],
      [1, frames()],
      [2, frames(2600)]
    ]);
    expect(resolveFrame(CHUNKS, 2500, (i) => loaded.get(i))).toEqual({
      kind: "frame",
      key: "0:1",
      payload: "f900"
    });
  });

  test("asks for the chunk it needs when that chunk isn't loaded yet", () => {
    const loaded = new Map([[2, frames(2600)]]);
    expect(resolveFrame(CHUNKS, 2500, (i) => loaded.get(i))).toEqual({
      kind: "need",
      chunkIndex: 1
    });
  });

  test("gives up after looking back a bounded number of chunks", () => {
    const many = Array.from({ length: MAX_LOOKBACK_CHUNKS + 5 }, (_, i) =>
      chunk(i, i * 10, i * 10 + 10)
    );
    const empty = frames();
    expect(resolveFrame(many, many.length * 10, () => empty)).toEqual({ kind: "none" });
  });

  test("shows the first frame for a time just before it, as when an idle live session starts", () => {
    const lateStart = [chunk(0, 150, 150)];
    const loaded = new Map([[0, frames(150)]]);
    expect(resolveFrame(lateStart, 0, (i) => loaded.get(i))).toEqual({
      kind: "frame",
      key: "0:0",
      payload: "f150"
    });
  });

  test("waits for the first chunk when a time before it isn't loaded yet", () => {
    const lateStart = [chunk(0, 150, 150)];
    expect(resolveFrame(lateStart, 0, () => undefined)).toEqual({ kind: "need", chunkIndex: 0 });
  });

  test("shows nothing for a recording with no frames yet", () => {
    expect(resolveFrame(CHUNKS, 100, () => frames())).toEqual({ kind: "none" });
  });
});

describe("createChunkStore", () => {
  const deferred = () => {
    const pending = new Map<
      number,
      { resolve: (t: TChunkTimeline) => void; reject: (e: Error) => void }
    >();
    const load = vi.fn(
      (meta: TChunkMeta) =>
        new Promise<TChunkTimeline>((resolve, reject) => {
          pending.set(meta.chunkIndex, { resolve, reject });
        })
    );
    return { load, pending };
  };

  const flush = () =>
    new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

  test("loads wanted chunks one at a time, in the order asked", async () => {
    const { load, pending } = deferred();
    const store = createChunkStore({ load, maxBytes: 1000, onChange: () => {} });

    store.want([CHUNKS[1], CHUNKS[2]]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.calls[0][0].chunkIndex).toBe(1);

    pending.get(1)?.resolve(frames(1100));
    await flush();
    expect(load).toHaveBeenCalledTimes(2);
    expect(load.mock.calls[1][0].chunkIndex).toBe(2);
    expect(store.get(1)).toEqual(frames(1100));
  });

  test("doesn't load a chunk twice, and skips chunks no longer wanted", async () => {
    const { load, pending } = deferred();
    const store = createChunkStore({ load, maxBytes: 1000, onChange: () => {} });

    store.want([CHUNKS[0], CHUNKS[1]]);
    store.want([CHUNKS[0], CHUNKS[3]]);
    pending.get(0)?.resolve(frames(100));
    await flush();

    expect(load.mock.calls.map((c) => c[0].chunkIndex)).toEqual([0, 3]);
  });

  test("drops the least recently wanted chunks once over the size budget, never wanted ones", async () => {
    const { load, pending } = deferred();
    const big = [chunk(0, 0, 1000, 400), chunk(1, 1000, 2000, 400), chunk(2, 2000, 3000, 400)];
    const store = createChunkStore({ load, maxBytes: 800, onChange: () => {} });

    store.want([big[0]]);
    pending.get(0)?.resolve(frames(100));
    await flush();
    store.want([big[1]]);
    pending.get(1)?.resolve(frames(1100));
    await flush();
    store.want([big[2]]);
    pending.get(2)?.resolve(frames(2100));
    await flush();

    expect(store.get(0)).toBeUndefined();
    expect(store.get(1)).toBeDefined();
    expect(store.get(2)).toBeDefined();
  });

  test("records a chunk that fails to load and tells the caller", async () => {
    const { load, pending } = deferred();
    const onChange = vi.fn();
    const store = createChunkStore({ load, maxBytes: 1000, onChange });

    store.want([CHUNKS[0]]);
    pending.get(0)?.reject(new Error("checksum mismatch"));
    await flush();

    expect(store.error(0)).toBe("checksum mismatch");
    expect(onChange).toHaveBeenCalled();
  });

  test("stops loading after stop", async () => {
    const { load, pending } = deferred();
    const onChange = vi.fn();
    const store = createChunkStore({ load, maxBytes: 1000, onChange });

    store.want([CHUNKS[0], CHUNKS[1]]);
    store.stop();
    pending.get(0)?.resolve(frames(100));
    await flush();

    expect(load).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });
});
