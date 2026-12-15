import { describe, expect, test, vi } from "vitest";

import { createLatestFrameRenderer } from "./frame-renderer";

type TFakeImage = { id: number; close: () => void };

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flush = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

const setup = () => {
  const decodes: { jpeg: Uint8Array; job: ReturnType<typeof deferred<TFakeImage>> }[] = [];
  const decode = vi.fn((jpeg: Uint8Array) => {
    const job = deferred<TFakeImage>();
    decodes.push({ jpeg, job });
    return job.promise;
  });
  const drawn: number[] = [];
  const renderer = createLatestFrameRenderer<TFakeImage>({
    decode,
    draw: (img) => drawn.push(img.id)
  });
  const image = (id: number): TFakeImage => ({ id, close: vi.fn() });
  return { decodes, decode, drawn, renderer, image };
};

describe("createLatestFrameRenderer", () => {
  test("draws only the newest frame when frames arrive faster than they decode", async () => {
    const { decodes, drawn, renderer, image } = setup();
    [1, 2, 3, 4].forEach((n) => renderer.push(new Uint8Array([n])));
    expect(decodes).toHaveLength(1);

    decodes[0].job.resolve(image(1));
    await flush();
    expect(decodes.map((d) => d.jpeg[0])).toEqual([1, 4]);

    decodes[1].job.resolve(image(4));
    await flush();
    expect(drawn).toEqual([1, 4]);
  });

  test("skips a frame that fails to decode and draws the next one", async () => {
    const { decodes, drawn, renderer, image } = setup();
    renderer.push(new Uint8Array([1]));
    renderer.push(new Uint8Array([2]));
    decodes[0].job.reject(new Error("bad jpeg"));
    await flush();
    decodes[1].job.resolve(image(2));
    await flush();
    expect(drawn).toEqual([2]);
  });

  test("releases each decoded picture after drawing it", async () => {
    const { decodes, renderer, image } = setup();
    renderer.push(new Uint8Array([1]));
    const first = image(1);
    decodes[0].job.resolve(first);
    await flush();
    expect(first.close).toHaveBeenCalled();
  });

  test("draws nothing once stopped, and releases a picture that finishes decoding afterwards", async () => {
    const { decodes, drawn, renderer, image } = setup();
    renderer.push(new Uint8Array([1]));
    renderer.push(new Uint8Array([2]));
    renderer.stop();
    const late = image(1);
    decodes[0].job.resolve(late);
    await flush();
    expect(drawn).toEqual([]);
    expect(decodes).toHaveLength(1);
    expect(late.close).toHaveBeenCalled();
  });
});
