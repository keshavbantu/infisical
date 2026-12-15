import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "@infisical/cipher/ui/alert";
import { EmptyState } from "@infisical/cipher/ui/empty";
import { Stack } from "@infisical/cipher/ui/layout";
import { SessionReplay, type SessionReplayEvent } from "@infisical/cipher/ui/session-replay";
import { Skeleton } from "@infisical/cipher/ui/skeleton";
import { Spinner } from "@infisical/cipher/ui/spinner";

import type { TWebAppRecording } from "@app/hooks/api/pam/session-playback/web-app-recording";
import { createLatestFrameRenderer, decodeJpeg } from "@app/lib/pam-web-app/frame-renderer";
import { chunksToLoad, resolveFrame, visibleClicks } from "@app/lib/pam-web-app/recording-window";
import { base64ToBytes, drawClicks, drawFrame } from "@app/lib/pam-web-app/replay-canvas";
import type { TReplayTimeline } from "@app/lib/pam-web-app/replay-timeline";

import { useV4Adapter } from "../../data/adapters";

import styles from "./web-app-replay.module.css";

const DEFAULT_PAGE = { width: 1280, height: 800 };

type TFailedChunk = { index: number; message: string };

const WebAppViewport = memo(
  ({
    recording,
    time,
    onFailed
  }: {
    recording: TWebAppRecording;
    time: number;
    onFailed: (failed: TFailedChunk) => void;
  }) => {
    const { store, chunks, version } = recording;
    const frameRef = useRef<HTMLCanvasElement>(null);
    const clickRef = useRef<HTMLCanvasElement>(null);
    const rendererRef = useRef<ReturnType<typeof createLatestFrameRenderer> | null>(null);
    const shownRef = useRef("");
    const [buffering, setBuffering] = useState(false);

    useEffect(() => {
      const renderer = createLatestFrameRenderer({
        decode: decodeJpeg,
        draw: (image) => {
          if (frameRef.current && clickRef.current)
            drawFrame(frameRef.current, clickRef.current, image);
        }
      });
      rendererRef.current = renderer;
      return () => {
        renderer.stop();
        rendererRef.current = null;
        shownRef.current = "";
      };
    }, []);

    useEffect(() => {
      if (!store) return;
      const get = (index: number) => store.get(index);
      const resolved = resolveFrame(chunks, time, get);
      store.want(chunksToLoad(chunks, time, resolved));

      if (resolved.kind === "need") {
        const message = store.error(resolved.chunkIndex);
        if (message) onFailed({ index: resolved.chunkIndex, message });
        setBuffering(!message);
      } else {
        setBuffering(false);
        if (resolved.kind === "frame" && resolved.key !== shownRef.current) {
          shownRef.current = resolved.key;
          rendererRef.current?.push(base64ToBytes(resolved.payload));
        }
      }

      if (clickRef.current) drawClicks(clickRef.current, visibleClicks(chunks, time, get));
    }, [store, chunks, version, time, onFailed]);

    return (
      <div className={styles.stage}>
        <div className={styles.frame}>
          <canvas
            ref={frameRef}
            width={DEFAULT_PAGE.width}
            height={DEFAULT_PAGE.height}
            className={styles.canvas}
            aria-label="Web app session replay"
          />
          <canvas
            ref={clickRef}
            width={DEFAULT_PAGE.width}
            height={DEFAULT_PAGE.height}
            className={`${styles.canvas} ${styles.clicks}`}
          />
        </div>
        {(buffering || !store) && (
          <div className={styles.buffering}>
            <Spinner label="Buffering..." />
          </div>
        )}
      </div>
    );
  }
);
WebAppViewport.displayName = "WebAppViewport";

type TListedEvent = SessionReplayEvent & { id: string };

export const mergeReplayEvents = (
  previous: Map<string, TListedEvent>,
  timelines: TReplayTimeline[]
) => {
  const next = new Map(previous);
  timelines.forEach((timeline) => {
    timeline.navigations.forEach((nav) => {
      const id = `page-${nav.elapsedMs}-${nav.url}`;
      next.set(id, { id, time: nav.elapsedMs, label: nav.url, kind: "page" });
    });
    timeline.clicks.forEach((click) => {
      const id = `click-${click.elapsedMs}-${click.x}-${click.y}`;
      next.set(id, {
        id,
        time: click.elapsedMs,
        label: `Click at ${click.x}, ${click.y}`,
        kind: "mouse"
      });
    });
  });
  return next.size === previous.size ? previous : next;
};

export const WebAppReplay = ({ sessionId, isActive }: { sessionId: string; isActive: boolean }) => {
  const recording = useV4Adapter("pam").useWebAppRecording(sessionId, isActive);
  const { store, chunks, durationMs, missingChunks, version } = recording;
  const [failed, setFailed] = useState<TFailedChunk | null>(null);
  const [seen, setSeen] = useState<Map<string, TListedEvent>>(() => new Map());

  // Chunks are dropped from memory as playback moves on, so the clicks and pages seen are kept here.
  useEffect(() => {
    if (!store) return;
    setSeen((previous) => mergeReplayEvents(previous, store.loadedTimelines()));
  }, [store, version]);

  const events = useMemo(() => [...seen.values()].sort((a, b) => a.time - b.time), [seen]);

  const renderViewport = useCallback(
    ({ time }: { time: number }) => (
      <WebAppViewport recording={recording} time={time} onFailed={setFailed} />
    ),
    [recording]
  );

  if (recording.error || failed)
    return (
      <Alert tone="bad" title="Playback halted: recording chunks are unavailable or corrupted.">
        {failed ? `Chunk ${failed.index}: ${failed.message}` : recording.error}
      </Alert>
    );
  if (recording.isLoadingList) return <Skeleton height={320} />;
  if (chunks.length === 0)
    return <EmptyState size="sm" icon="monitor" title="No recording for this session" />;

  return (
    <Stack gap={12}>
      {missingChunks.length > 0 && (
        <Alert tone="warn">
          {`Part of this recording is missing (${missingChunks.length} of its chunks weren't found), so the replay skips those moments.`}
        </Alert>
      )}
      <SessionReplay
        aria-label="Web app session replay"
        events={events}
        duration={durationMs}
        emptyLabel="No clicks or pages recorded so far"
        viewport={renderViewport}
      />
    </Stack>
  );
};

export default WebAppReplay;
