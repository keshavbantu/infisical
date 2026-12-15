import { useEffect, useRef, useState } from "react";
import { Loader2Icon, PauseIcon, PlayIcon } from "lucide-react";

import {
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@app/components/v3";
import { useWebAppRecording } from "@app/hooks/api/pam/session-playback";
import { createLatestFrameRenderer, decodeJpeg } from "@app/lib/pam-web-app/frame-renderer";
import {
  chunksCovering,
  PREFETCH_AHEAD_MS,
  resolveFrame,
  TChunkTimeline
} from "@app/lib/pam-web-app/recording-window";
import {
  CLICK_VISIBLE_MS,
  clicksAt,
  createReplayClock
} from "@app/lib/pam-web-app/replay-timeline";

const SPEEDS = ["0.5", "1", "2", "4"];
const CLICK_RADIUS = 14;

const formatMs = (ms: number) => {
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60)
    .toString()
    .padStart(2, "0");
  const ss = (s % 60).toString().padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

const base64ToBytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

type TNavigation = TChunkTimeline["navigations"][number];

type Props = {
  sessionId: string;
  isActive: boolean;
};

export const WebAppReplayView = ({ sessionId, isActive }: Props) => {
  const recording = useWebAppRecording(sessionId, isActive);
  const { store, chunks, durationMs, missingChunks, version } = recording;

  const frameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const clickCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const seekRef = useRef<HTMLInputElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const [clock] = useState(() => createReplayClock({ durationMs: 0 }));
  const recordingRef = useRef({ store, chunks, durationMs });
  const resumeAfterBufferRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [failedChunk, setFailedChunk] = useState<{ index: number; message: string } | null>(null);
  const [speed, setSpeed] = useState("1");
  const [pageSize, setPageSize] = useState({ width: 1280, height: 800 });
  const [navigations, setNavigations] = useState<TNavigation[]>([]);

  useEffect(() => {
    recordingRef.current = { store, chunks, durationMs };
    clock.setDuration(durationMs);
  }, [clock, store, chunks, durationMs]);

  // Chunks are dropped from memory as playback moves on, so the pages visited are kept here.
  useEffect(() => {
    if (!store) return;
    setNavigations((previous) => {
      const seen = new Map(previous.map((nav) => [`${nav.elapsedMs}-${nav.url}`, nav]));
      store.loadedTimelines().forEach((timeline) => {
        timeline.navigations.forEach((nav) => seen.set(`${nav.elapsedMs}-${nav.url}`, nav));
      });
      return seen.size === previous.length
        ? previous
        : [...seen.values()].sort((a, b) => a.elapsedMs - b.elapsedMs);
    });
  }, [store, version]);

  useEffect(() => {
    const renderer = createLatestFrameRenderer({
      decode: decodeJpeg,
      draw: (image) => {
        const canvas = frameCanvasRef.current;
        const overlay = clickCanvasRef.current;
        if (!canvas || !overlay) return;
        if (canvas.width !== image.width || canvas.height !== image.height) {
          canvas.width = image.width;
          canvas.height = image.height;
          overlay.width = image.width;
          overlay.height = image.height;
          setPageSize({ width: image.width, height: image.height });
        }
        canvas.getContext("2d")?.drawImage(image, 0, 0);
      }
    });

    let shownKey = "";
    let wantedKey = "";
    let wantedFrom: typeof store = null;
    let hadClicks = false;
    let wasPlaying = false;
    let raf = 0;

    const tick = () => {
      const {
        store: currentStore,
        chunks: currentChunks,
        durationMs: total
      } = recordingRef.current;
      const ms = clock.currentMs();

      if (currentStore) {
        const get = (index: number) => currentStore.get(index);
        const resolved = resolveFrame(currentChunks, ms, get);
        const ahead = chunksCovering(currentChunks, ms, ms + PREFETCH_AHEAD_MS);
        const neededIndex = resolved.kind === "need" ? resolved.chunkIndex : null;
        const needed = currentChunks.filter((c) => c.chunkIndex === neededIndex);
        const wanted = [...needed, ...ahead.filter((c) => c.chunkIndex !== neededIndex)];
        const key = wanted.map((c) => c.chunkIndex).join(",");
        if (key !== wantedKey || currentStore !== wantedFrom) {
          wantedKey = key;
          wantedFrom = currentStore;
          currentStore.want(wanted);
        }

        if (resolved.kind === "need") {
          const message = currentStore.error(resolved.chunkIndex);
          if (message) {
            clock.pause();
            resumeAfterBufferRef.current = false;
            setFailedChunk({ index: resolved.chunkIndex, message });
          } else if (clock.isPlaying()) {
            clock.pause();
            resumeAfterBufferRef.current = true;
            setIsBuffering(true);
          }
        } else {
          if (resumeAfterBufferRef.current) {
            resumeAfterBufferRef.current = false;
            setIsBuffering(false);
            clock.play();
          }
          if (resolved.kind === "frame" && resolved.key !== shownKey) {
            shownKey = resolved.key;
            renderer.push(base64ToBytes(resolved.payload));
          }
        }

        const overlay = clickCanvasRef.current;
        const ctx = overlay?.getContext("2d");
        const visible = chunksCovering(currentChunks, ms - CLICK_VISIBLE_MS, ms).flatMap((c) =>
          clicksAt(get(c.chunkIndex)?.clicks ?? [], ms)
        );
        if (overlay && ctx && (visible.length > 0 || hadClicks)) {
          ctx.clearRect(0, 0, overlay.width, overlay.height);
          visible.forEach((click) => {
            ctx.beginPath();
            ctx.arc(click.x, click.y, CLICK_RADIUS, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(250, 204, 21, ${0.45 * click.opacity})`;
            ctx.strokeStyle = `rgba(250, 204, 21, ${click.opacity})`;
            ctx.lineWidth = 2;
            ctx.fill();
            ctx.stroke();
          });
          hadClicks = visible.length > 0;
        }
      }

      if (seekRef.current) {
        seekRef.current.max = String(total);
        if (document.activeElement !== seekRef.current) seekRef.current.value = String(ms);
      }
      if (timeRef.current) {
        timeRef.current.textContent = `${formatMs(ms)} / ${formatMs(total)}`;
      }

      const playing = clock.isPlaying() || resumeAfterBufferRef.current;
      if (playing !== wasPlaying) {
        wasPlaying = playing;
        setIsPlaying(playing);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      renderer.stop();
      clock.pause();
    };
  }, [clock]);

  if (recording.error || failedChunk) {
    return (
      <div className="flex flex-col gap-1 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
        <span>Playback halted: recording chunks are unavailable or corrupted.</span>
        <span className="text-danger/70">
          {failedChunk ? `Chunk ${failedChunk.index}: ${failedChunk.message}` : recording.error}
        </span>
      </div>
    );
  }

  if (!recording.isLoadingList && chunks.length === 0) {
    return <p className="p-10 text-center text-sm text-muted">This recording is empty.</p>;
  }

  const onPlayPause = () => {
    if (isPlaying) {
      clock.pause();
      resumeAfterBufferRef.current = false;
      setIsBuffering(false);
    } else {
      clock.play();
    }
    setIsPlaying(clock.isPlaying());
  };

  const onSeek = (ms: number) => {
    setFailedChunk(null);
    clock.seek(ms);
  };

  return (
    <div className="flex flex-col gap-3">
      {missingChunks.length > 0 && (
        <p className="rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs text-warning">
          Part of this recording is missing ({missingChunks.length} of its chunks weren&apos;t
          found), so the replay skips those moments.
        </p>
      )}
      <button
        type="button"
        onClick={onPlayPause}
        aria-label={isPlaying ? "Pause" : "Play"}
        className="relative w-full cursor-pointer overflow-hidden rounded-md border border-border bg-black focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none"
        style={{ aspectRatio: `${pageSize.width} / ${pageSize.height}` }}
      >
        <canvas
          ref={frameCanvasRef}
          className="absolute inset-0 h-full w-full object-contain"
          aria-label="Web app session replay"
        />
        <canvas
          ref={clickCanvasRef}
          className="pointer-events-none absolute inset-0 h-full w-full object-contain"
        />
        {(isBuffering || recording.isLoadingList) && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40">
            <div className="flex items-center gap-2 rounded-md bg-black/70 px-3 py-1.5 text-xs text-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
              <span>Buffering...</span>
            </div>
          </div>
        )}
      </button>
      <div className="flex items-center gap-3">
        <IconButton
          variant="project"
          size="sm"
          onClick={onPlayPause}
          aria-label={isPlaying ? "Pause" : "Play"}
        >
          {isPlaying ? <PauseIcon /> : <PlayIcon />}
        </IconButton>
        <input
          ref={seekRef}
          type="range"
          min={0}
          step={1}
          defaultValue={0}
          aria-label="Seek"
          className="flex-1 accent-foreground"
          onChange={(e) => onSeek(Number(e.target.value))}
        />
        <span ref={timeRef} className="font-mono text-xs text-muted tabular-nums">
          {formatMs(0)} / {formatMs(durationMs)}
        </span>
        <Select
          value={speed}
          onValueChange={(value) => {
            setSpeed(value);
            clock.setSpeed(Number(value));
          }}
        >
          <SelectTrigger size="sm" aria-label="Playback speed">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SPEEDS.map((s) => (
              <SelectItem key={s} value={s}>
                {s}×
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {navigations.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted">Pages visited so far</span>
          {navigations.map((nav) => (
            <button
              key={`${nav.elapsedMs}-${nav.url}`}
              type="button"
              onClick={() => onSeek(nav.elapsedMs)}
              className="flex cursor-pointer items-center gap-3 rounded px-2 py-1 text-left text-xs hover:bg-foreground/5"
            >
              <span className="font-mono text-muted tabular-nums">{formatMs(nav.elapsedMs)}</span>
              <span className="truncate">{nav.url}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default WebAppReplayView;
