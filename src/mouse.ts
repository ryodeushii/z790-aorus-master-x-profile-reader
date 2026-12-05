import { type DOMElement, measureElement, useStdin, useStdout } from "ink";
import { useEffect, useRef } from "react";

export type MouseEvent = {
  x: number;
  y: number;
  kind: "click" | "wheel-up" | "wheel-down";
};

// xterm modes 1000 (press/release and wheel) and 1006 (SGR cell coordinates).
const CSI = "\x1b[";
const enableMouse = `${CSI}?1006h${CSI}?1000h`;
const disableMouse = `${CSI}?1000l${CSI}?1006l`;
const prefix = `${CSI}<`;
const maxReportLength = 32;

export function mouseReports() {
  let pending = "";
  return (chunk: string): MouseEvent[] => {
    const input = pending + chunk;
    pending = "";
    const events: MouseEvent[] = [];
    let next = 0;
    for (
      let at = input.indexOf(prefix);
      at >= 0;
      at = input.indexOf(prefix, next)
    ) {
      next = at + prefix.length;
      const report = /^(\d{1,8});(\d{1,8});(\d{1,8})([Mm])/.exec(
        input.slice(next, at + maxReportLength),
      );
      if (report?.[4] !== "M") continue;
      const button = Number(report[1]) & ~28;
      const kind =
        button === 0
          ? "click"
          : button === 64
            ? "wheel-up"
            : button === 65
              ? "wheel-down"
              : undefined;
      const x = Number(report[2]) - 1;
      const y = Number(report[3]) - 1;
      if (kind && x >= 0 && y >= 0) events.push({ kind, x, y });
    }
    const esc = input.lastIndexOf("\x1b");
    if (esc >= 0 && input.length - esc < maxReportLength) {
      const tail = input.slice(esc);
      if (
        prefix.startsWith(tail) ||
        (tail.startsWith(prefix) && /^[\d;]*$/.test(tail.slice(prefix.length)))
      )
        pending = tail;
    }
    return events;
  };
}

export function useMouse(
  onEvent: (event: MouseEvent) => void,
  enabled: boolean,
) {
  const { stdin } = useStdin();
  const { stdout } = useStdout();
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  }, [onEvent]);
  useEffect(() => {
    if (!enabled) return;
    const parse = mouseReports();
    const listener = (chunk: Buffer | string) => {
      for (const event of parse(chunk.toString())) handler.current(event);
    };
    stdin.on("data", listener);
    stdout.write(enableMouse);
    return () => {
      stdin.off("data", listener);
      stdout.write(disableMouse);
    };
  }, [enabled, stdin, stdout]);
}

export function hit(node: DOMElement | null | undefined, event: MouseEvent) {
  if (!node) return;
  const { x, y, width, height } = measureElement(node);
  if (
    event.x >= x &&
    event.x < x + width &&
    event.y >= y &&
    event.y < y + height
  ) {
    return { row: event.y - y };
  }
}
