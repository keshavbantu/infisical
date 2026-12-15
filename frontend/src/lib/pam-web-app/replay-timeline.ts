export const CLICK_VISIBLE_MS = 800;

type TFrame = { elapsedMs: number; payload: string };
type TClick = { elapsedMs: number; x: number; y: number };

export type TReplayTimeline = {
  frames: TFrame[];
  clicks: TClick[];
  navigations: { elapsedMs: number; url: string }[];
};

const decodeEntry = (entry: unknown): Record<string, unknown> | null => {
  const wrapper = entry as { channelType?: unknown; data?: unknown } | null;
  if (wrapper?.channelType !== "web" || typeof wrapper.data !== "string") return null;
  try {
    return JSON.parse(atob(wrapper.data));
  } catch {
    return null;
  }
};

// Keeps only what the replay shows: pictures, mouse presses and page changes.
export const buildReplayTimeline = (entries: unknown[]): TReplayTimeline => {
  const frames: TFrame[] = [];
  const clicks: TClick[] = [];
  const navigations: TReplayTimeline["navigations"] = [];

  entries.forEach((entry) => {
    const event = decodeEntry(entry);
    if (!event) return;
    // Chunk times are whole milliseconds, so an unrounded last frame would land after the end.
    const elapsedMs = Math.floor(Number(event.elapsedNs) / 1e6);
    if (event.type === "frame") {
      frames.push({ elapsedMs, payload: String(event.payload) });
    } else if (event.type === "mouse" && event.action === "down") {
      clicks.push({ elapsedMs, x: Number(event.x), y: Number(event.y) });
    } else if (event.type === "navigation") {
      navigations.push({ elapsedMs, url: String(event.url) });
    }
  });

  return { frames, clicks, navigations };
};

export const frameIndexAt = (frames: TFrame[], ms: number): number => {
  let low = 0;
  let high = frames.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (frames[mid].elapsedMs <= ms) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
};

export const clicksAt = (clicks: TClick[], ms: number) =>
  clicks
    .filter((c) => c.elapsedMs <= ms && ms - c.elapsedMs < CLICK_VISIBLE_MS)
    .map((c) => ({ x: c.x, y: c.y, opacity: 1 - (ms - c.elapsedMs) / CLICK_VISIBLE_MS }));

export const createReplayClock = ({
  durationMs,
  now = () => performance.now()
}: {
  durationMs: number;
  now?: () => number;
}) => {
  let total = durationMs;
  let speed = 1;
  let baseMs = 0;
  let startedAt: number | null = null;

  const clamp = (ms: number) => Math.min(Math.max(ms, 0), total);
  const raw = () => (startedAt === null ? baseMs : baseMs + (now() - startedAt) * speed);

  const currentMs = () => {
    const ms = clamp(raw());
    if (startedAt !== null && ms >= total) {
      baseMs = total;
      startedAt = null;
    }
    return ms;
  };

  return {
    currentMs,
    isPlaying: () => {
      currentMs();
      return startedAt !== null;
    },
    play: () => {
      if (currentMs() >= total) baseMs = 0;
      if (startedAt === null) startedAt = now();
    },
    pause: () => {
      baseMs = currentMs();
      startedAt = null;
    },
    seek: (ms: number) => {
      baseMs = clamp(ms);
      if (startedAt !== null) startedAt = now();
    },
    setSpeed: (next: number) => {
      baseMs = currentMs();
      if (startedAt !== null) startedAt = now();
      speed = next;
    },
    setDuration: (ms: number) => {
      total = ms;
    }
  };
};
