import { useEffect, useMemo, useRef, useState } from "react";
import { PauseIcon, PlayIcon } from "lucide-react";

import {
  IconButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from "@app/components/v3";
import { TSessionEvent } from "@app/hooks/api/pam";
import { isBrokenChunkMarker, TBrokenChunkMarker } from "@app/hooks/api/pam/session-playback";
import { createLatestFrameRenderer, decodeJpeg } from "@app/lib/pam-web-app/frame-renderer";
import { parseWebAppRecordingEvent, TWebAppRecordingEvent } from "@app/lib/pam-web-app/recording";
import {
  buildReplayTimeline,
  clicksAt,
  createReplayClock,
  frameIndexAt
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

type Props = {
  events: (TSessionEvent | TBrokenChunkMarker)[];
};

export const WebAppReplayView = ({ events }: Props) => {
  const frameCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const clickCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const seekRef = useRef<HTMLInputElement | null>(null);
  const timeRef = useRef<HTMLSpanElement | null>(null);
  const clockRef = useRef<ReturnType<typeof createReplayClock> | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState("1");
  const [pageSize, setPageSize] = useState({ width: 1280, height: 800 });

  const { timeline, brokenChunk } = useMemo(() => {
    const parsed: TWebAppRecordingEvent[] = [];
    let broken: TBrokenChunkMarker | null = null;
    events.forEach((event) => {
      if (isBrokenChunkMarker(event)) {
        broken = broken ?? event;
        return;
      }
      const ev = parseWebAppRecordingEvent(event);
      if (ev) parsed.push(ev);
    });
    return {
      timeline: buildReplayTimeline(parsed),
      brokenChunk: broken as TBrokenChunkMarker | null
    };
  }, [events]);

  if (!clockRef.current) clockRef.current = createReplayClock({ durationMs: timeline.durationMs });
  const clock = clockRef.current;

  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  useEffect(() => {
    clock.setDuration(timeline.durationMs);
    if (seekRef.current) seekRef.current.max = String(timeline.durationMs);
  }, [timeline.durationMs]);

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

    let shownFrame = -1;
    let hadClicks = false;
    let wasPlaying = false;
    let raf = 0;

    const tick = () => {
      const { frames, clicks, durationMs } = timelineRef.current;
      const ms = clock.currentMs();

      const index = frameIndexAt(frames, ms);
      if (index !== shownFrame && index >= 0) {
        shownFrame = index;
        renderer.push(base64ToBytes(frames[index].payload));
      }

      const overlay = clickCanvasRef.current;
      const visible = clicksAt(clicks, ms);
      const ctx = overlay?.getContext("2d");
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

      if (seekRef.current && document.activeElement !== seekRef.current) {
        seekRef.current.value = String(ms);
      }
      if (timeRef.current) {
        timeRef.current.textContent = `${formatMs(ms)} / ${formatMs(durationMs)}`;
      }

      const playing = clock.isPlaying();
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
  }, []);

  if (brokenChunk) {
    return (
      <div className="flex flex-col gap-1 rounded-md border border-danger/30 bg-danger/5 px-3 py-2 text-xs text-danger">
        <span>Playback halted: recording chunks are unavailable or corrupted.</span>
        <span className="text-danger/70">
          Chunk {brokenChunk.chunkIndex}: {brokenChunk.message}
        </span>
      </div>
    );
  }

  if (timeline.frames.length === 0) {
    return (
      <p className="p-10 text-center text-sm text-muted">This recording has no screen frames.</p>
    );
  }

  const onPlayPause = () => {
    if (clock.isPlaying()) clock.pause();
    else clock.play();
    setIsPlaying(clock.isPlaying());
  };

  return (
    <div className="flex flex-col gap-3">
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
          max={timeline.durationMs}
          step={1}
          defaultValue={0}
          aria-label="Seek"
          className="flex-1 accent-foreground"
          onChange={(e) => clock.seek(Number(e.target.value))}
        />
        <span ref={timeRef} className="font-mono text-xs text-muted tabular-nums">
          {formatMs(0)} / {formatMs(timeline.durationMs)}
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
      {timeline.navigations.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted">Pages visited</span>
          {timeline.navigations.map((nav) => (
            <button
              key={`${nav.elapsedMs}-${nav.url}`}
              type="button"
              onClick={() => clock.seek(nav.elapsedMs)}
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
