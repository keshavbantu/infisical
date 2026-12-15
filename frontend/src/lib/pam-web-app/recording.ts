export type TWebAppRecordingEvent =
  | { type: "frame"; elapsedMs: number; payload: string }
  | {
      type: "mouse";
      elapsedMs: number;
      action: "down" | "up" | "move";
      x: number;
      y: number;
      button: string;
    }
  | { type: "scroll"; elapsedMs: number; x: number; y: number; deltaX: number; deltaY: number }
  | {
      type: "key";
      elapsedMs: number;
      action: "down" | "up";
      key: string;
      code: string;
      masked: boolean;
    }
  | { type: "navigation"; elapsedMs: number; url: string };

const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const str = (value: unknown) => (typeof value === "string" ? value : "");

export const parseWebAppRecordingEvent = (entry: unknown): TWebAppRecordingEvent | null => {
  const wrapper = entry as { channelType?: unknown; data?: unknown } | null;
  if (wrapper?.channelType !== "web" || typeof wrapper.data !== "string") return null;

  let record: Record<string, unknown>;
  try {
    const value: unknown = JSON.parse(atob(wrapper.data));
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    record = value as Record<string, unknown>;
  } catch {
    return null;
  }

  const elapsedMs = num(record.elapsedNs) / 1e6;
  switch (record.type) {
    case "frame":
      return typeof record.payload === "string" && record.payload
        ? { type: "frame", elapsedMs, payload: record.payload }
        : null;
    case "mouse":
      return {
        type: "mouse",
        elapsedMs,
        action: record.action === "down" || record.action === "up" ? record.action : "move",
        x: num(record.x),
        y: num(record.y),
        button: str(record.button) || "left"
      };
    case "scroll":
      return {
        type: "scroll",
        elapsedMs,
        x: num(record.x),
        y: num(record.y),
        deltaX: num(record.deltaX),
        deltaY: num(record.deltaY)
      };
    case "key":
      return {
        type: "key",
        elapsedMs,
        action: record.action === "up" ? "up" : "down",
        key: str(record.key),
        code: str(record.code),
        masked: record.masked === true
      };
    case "navigation":
      return { type: "navigation", elapsedMs, url: str(record.url) };
    default:
      return null;
  }
};
