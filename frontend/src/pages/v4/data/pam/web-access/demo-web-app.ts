import { WebAppMessageType } from "@app/lib/pam-web-app/protocol";
import type { TWebAppSessionSocket } from "@app/lib/pam-web-app/session";

export const DEMO_WEB_APP_PAGE = { width: 1280, height: 800 };
export const DEMO_WEB_APP_URL = "https://grafana.internal.example.com/d/ops";

const ROWS = ["api-gateway", "billing-worker", "checkout", "search-indexer", "notifications"];
const ROW_TOP = 220;
const ROW_HEIGHT = 64;

type TPixel = [red: number, green: number, blue: number];

const INK: TPixel = [31, 36, 48];
const ACCENT: TPixel = [47, 111, 237];
const OK: TPixel = [58, 167, 109];
const MUTED: TPixel = [139, 147, 161];
const SELECTED: TPixel = [219, 231, 255];
const HEADER_TEXT: TPixel = [230, 233, 239];
const ROW: TPixel = [242, 243, 245];
const PAGE: TPixel = [246, 247, 249];
const PANEL: TPixel = [255, 255, 255];

const css = ([red, green, blue]: TPixel) => `rgb(${red} ${green} ${blue})`;

export type TDemoWebAppState = { selectedRow: number; cursor?: { x: number; y: number } };

const paint = (context: CanvasRenderingContext2D, { selectedRow, cursor }: TDemoWebAppState) => {
  const { width, height } = DEMO_WEB_APP_PAGE;
  context.fillStyle = css(PAGE);
  context.fillRect(0, 0, width, height);
  context.fillStyle = css(INK);
  context.fillRect(0, 0, width, 64);
  context.fillStyle = css(HEADER_TEXT);
  context.font = "20px sans-serif";
  context.fillText("Ops dashboard", 24, 40);
  context.fillStyle = css(MUTED);
  context.font = "14px monospace";
  context.fillText(DEMO_WEB_APP_URL, 220, 38);
  context.fillStyle = css(PANEL);
  context.fillRect(24, 96, 240, 680);
  context.fillRect(288, 96, 968, 680);
  context.fillStyle = css(INK);
  context.font = "18px sans-serif";
  context.fillText("Services", 312, 136);
  context.fillText("Click a service to select it", 312, 176);
  ROWS.forEach((name, index) => {
    const top = ROW_TOP + index * ROW_HEIGHT;
    context.fillStyle = css(index === selectedRow ? SELECTED : ROW);
    context.fillRect(312, top, 920, ROW_HEIGHT - 12);
    context.fillStyle = css(INK);
    context.font = "16px sans-serif";
    context.fillText(name, 332, top + 32);
    context.fillStyle = css(index === selectedRow ? ACCENT : OK);
    context.fillText(index === selectedRow ? "selected" : "healthy", 1100, top + 32);
  });
  if (cursor) {
    context.fillStyle = css(ACCENT);
    context.beginPath();
    context.arc(cursor.x, cursor.y, 6, 0, Math.PI * 2);
    context.fill();
  }
};

export const rowAt = (y: number) => {
  const index = Math.floor((y - ROW_TOP) / ROW_HEIGHT);
  return index >= 0 && index < ROWS.length ? index : null;
};

export const rowCenter = (index: number) => ({
  x: 700,
  y: ROW_TOP + index * ROW_HEIGHT + (ROW_HEIGHT - 12) / 2
});

export const renderDemoWebAppJpeg = async (state: TDemoWebAppState) => {
  const canvas = document.createElement("canvas");
  canvas.width = DEMO_WEB_APP_PAGE.width;
  canvas.height = DEMO_WEB_APP_PAGE.height;
  const context = canvas.getContext("2d");
  if (context) paint(context, state);
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/jpeg", 0.8);
  });
  return new Uint8Array(blob ? await blob.arrayBuffer() : new ArrayBuffer(0));
};

const serverMessage = (type: WebAppMessageType, body: Uint8Array) => {
  const out = new Uint8Array(5 + body.length);
  new DataView(out.buffer).setUint32(0, 1 + body.length);
  out[4] = type;
  out.set(body, 5);
  return out.buffer;
};

const controlMessage = (value: unknown) =>
  serverMessage(WebAppMessageType.Control, new TextEncoder().encode(JSON.stringify(value)));

const parseInput = (bytes: Uint8Array) => {
  try {
    return JSON.parse(new TextDecoder().decode(bytes.subarray(5))) as {
      type?: string;
      action?: string;
      x?: number;
      y?: number;
    };
  } catch {
    return null;
  }
};

export const openDemoWebApp = (): TWebAppSessionSocket => {
  const listeners: Record<"message" | "close", ((event: Event) => void)[]> = {
    message: [],
    close: []
  };
  const state: TDemoWebAppState = { selectedRow: 0 };
  let readyState = 0;
  let sending = Promise.resolve();

  const emit = (data: ArrayBuffer) =>
    listeners.message.forEach((listener) => listener(new MessageEvent("message", { data })));

  const sendFrame = () => {
    sending = sending.then(async () => {
      const jpeg = await renderDemoWebAppJpeg(state);
      if (readyState === 1 && jpeg.length > 0) emit(serverMessage(WebAppMessageType.Frame, jpeg));
    });
  };

  window.setTimeout(() => {
    readyState = 1;
    emit(controlMessage({ type: "ready", ...DEMO_WEB_APP_PAGE }));
    emit(controlMessage({ type: "page", url: DEMO_WEB_APP_URL }));
    sendFrame();
  }, 600);

  return {
    binaryType: "arraybuffer",
    get readyState() {
      return readyState;
    },
    send: (bytes) => {
      const input = parseInput(bytes);
      if (input?.type !== "mouse" || input.x === undefined || input.y === undefined) return;
      state.cursor = { x: input.x, y: input.y };
      if (input.action === "down") state.selectedRow = rowAt(input.y) ?? state.selectedRow;
      sendFrame();
    },
    close: () => {
      if (readyState === 3) return;
      readyState = 3;
      listeners.close.forEach((listener) => listener(new CloseEvent("close")));
    },
    addEventListener: (type, listener) => {
      listeners[type].push(listener);
    }
  };
};
