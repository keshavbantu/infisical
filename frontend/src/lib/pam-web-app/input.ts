import { encodeInput, type TWebAppInput, type TWebAppMouseButton } from "./protocol";

export const MOUSE_MOVES_PER_SECOND = 20;
const MOVE_INTERVAL_MS = 1000 / MOUSE_MOVES_PER_SECOND;
const LINE_HEIGHT_PX = 16;

type TRect = { left: number; top: number; width: number; height: number };
type TPageSize = { width: number; height: number };
type TModifierFlags = { altKey: boolean; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean };

export type TPointerInput = TModifierFlags & {
  action: "down" | "up" | "move";
  clientX: number;
  clientY: number;
  button: number;
};

export type TWheelInput = {
  clientX: number;
  clientY: number;
  deltaX: number;
  deltaY: number;
  deltaMode: number;
};

export type TKeyInput = TModifierFlags & {
  action: "down" | "up";
  key: string;
  code: string;
  keyCode: number;
};

const BUTTONS: Record<number, TWebAppMouseButton> = { 0: "left", 1: "middle", 2: "right" };

export const modifiersOf = ({ altKey, ctrlKey, metaKey, shiftKey }: TModifierFlags) =>
  (altKey ? 1 : 0) + (ctrlKey ? 2 : 0) + (metaKey ? 4 : 0) + (shiftKey ? 8 : 0);

const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);

export const toPagePoint = (clientX: number, clientY: number, rect: TRect, page: TPageSize) => {
  const scale = Math.min(rect.width / page.width, rect.height / page.height);
  const offsetX = rect.left + (rect.width - page.width * scale) / 2;
  const offsetY = rect.top + (rect.height - page.height * scale) / 2;
  const rawX = (clientX - offsetX) / scale;
  const rawY = (clientY - offsetY) / scale;
  const inside = rawX >= 0 && rawX < page.width && rawY >= 0 && rawY < page.height;
  return {
    x: clamp(Math.floor(rawX), page.width - 1),
    y: clamp(Math.floor(rawY), page.height - 1),
    inside
  };
};

const typedText = (key: string, flags: TModifierFlags) =>
  Array.from(key).length === 1 && !flags.ctrlKey && !flags.metaKey ? key : "";

const wheelPixels = (delta: number, deltaMode: number, pageHeight: number) => {
  const factor = [1, LINE_HEIGHT_PX, pageHeight][deltaMode] ?? 1;
  return Math.round(delta * factor) || 0;
};

export const createInputController = ({
  send,
  getRect
}: {
  send: (bytes: Uint8Array<ArrayBuffer>) => void;
  getRect: () => TRect;
}) => {
  let page: TPageSize | null = null;
  let stopped = false;
  const held = new Set<TWebAppMouseButton>();
  let lastMoveAt = Number.NEGATIVE_INFINITY;
  let pendingMove: TWebAppInput | null = null;
  let moveTimer: ReturnType<typeof setTimeout> | null = null;

  const emit = (message: TWebAppInput) => {
    if (stopped || !page) return;
    const bytes = encodeInput(message);
    if (bytes) send(bytes);
  };

  const cancelPendingMove = () => {
    if (moveTimer) clearTimeout(moveTimer);
    moveTimer = null;
    pendingMove = null;
  };

  const flushMove = () => {
    moveTimer = null;
    if (!pendingMove) return;
    const message = pendingMove;
    pendingMove = null;
    lastMoveAt = Date.now();
    emit(message);
  };

  const pointer = (input: TPointerInput) => {
    if (stopped || !page) return;
    const button = BUTTONS[input.button] ?? "left";
    const point = toPagePoint(input.clientX, input.clientY, getRect(), page);
    const message: TWebAppInput = {
      type: "mouse",
      action: input.action,
      x: point.x,
      y: point.y,
      button,
      modifiers: modifiersOf(input)
    };

    if (input.action === "move") {
      if (!point.inside && held.size === 0) return;
      pendingMove = message;
      const wait = lastMoveAt + MOVE_INTERVAL_MS - Date.now();
      if (wait <= 0) flushMove();
      else if (!moveTimer) moveTimer = setTimeout(flushMove, wait);
      return;
    }

    if (input.action === "down") {
      if (!point.inside) return;
      held.add(button);
    } else {
      if (!held.has(button)) return;
      held.delete(button);
    }
    cancelPendingMove();
    emit(message);
  };

  const wheel = (input: TWheelInput) => {
    if (stopped || !page) return;
    const point = toPagePoint(input.clientX, input.clientY, getRect(), page);
    if (!point.inside) return;
    emit({
      type: "scroll",
      x: point.x,
      y: point.y,
      deltaX: wheelPixels(input.deltaX, input.deltaMode, page.height),
      deltaY: wheelPixels(input.deltaY, input.deltaMode, page.height)
    });
  };

  const key = (input: TKeyInput) =>
    emit({
      type: "key",
      action: input.action,
      key: input.key,
      code: input.code,
      keyCode: input.keyCode,
      text: input.action === "down" ? typedText(input.key, input) : "",
      modifiers: modifiersOf(input)
    });

  return {
    ready: (size: TPageSize) => {
      page = size;
    },
    pointer,
    wheel,
    key,
    stop: () => {
      stopped = true;
      cancelPendingMove();
    }
  };
};
