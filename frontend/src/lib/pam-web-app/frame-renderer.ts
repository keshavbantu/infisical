type TClosable = { close: () => void };

export const createLatestFrameRenderer = <TImage extends TClosable>({
  decode,
  draw
}: {
  decode: (jpeg: Uint8Array) => Promise<TImage>;
  draw: (image: TImage) => void;
}) => {
  let decoding = false;
  let next: Uint8Array | null = null;
  let stopped = false;

  const run = (jpeg: Uint8Array) => {
    decoding = true;
    decode(jpeg)
      .then(
        (image) => {
          if (!stopped) draw(image);
          image.close();
        },
        // A frame that won't decode is dropped; the next one replaces it anyway.
        () => undefined
      )
      .finally(() => {
        decoding = false;
        if (!stopped && next) {
          const queued = next;
          next = null;
          run(queued);
        }
      });
  };

  return {
    push: (jpeg: Uint8Array) => {
      if (stopped) return;
      if (decoding) {
        next = jpeg;
        return;
      }
      run(jpeg);
    },
    stop: () => {
      stopped = true;
      next = null;
    }
  };
};

export const decodeJpeg = (jpeg: Uint8Array) =>
  createImageBitmap(new Blob([jpeg as BlobPart], { type: "image/jpeg" }));
