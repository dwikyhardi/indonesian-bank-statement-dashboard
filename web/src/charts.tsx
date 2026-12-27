import { useLayoutEffect, useState, type ReactNode } from 'react';

/** Width of an element, kept up to date. The element may appear later. */
export function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [el, ref] = useState<T | null>(null);
  const [width, set] = useState(0);
  useLayoutEffect(() => {
    if (!el) return;
    const read = () => set(Math.floor(el.clientWidth));
    read();
    const o = new ResizeObserver(read);
    o.observe(el);
    return () => o.disconnect();
  }, [el]);
  return [ref, width];
}

export interface TipAt { x: number; y: number }
/** Floats beside a point of its positioned parent, on whichever side has room. */
export const Tip = ({ at, width, children }: { at: TipAt; width: number; children: ReactNode }) => (
  <div className="chart-tip" role="presentation" style={{ left: at.x, top: at.y, transform: `translate(${at.x > width / 2 ? 'calc(-100% - 12px)' : '12px'}, ${at.y < 90 ? '8px' : 'calc(-100% - 8px)'})` }}>{children}</div>
);

/** A round step that gives about four gridlines for values up to `max`. */
export function ticks(max: number): number[] {
  if (max <= 0) return [0];
  const raw = max / 4, power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((m) => m * power >= raw)! * power;
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

/** A column with a rounded top, flat on the baseline. */
export function column(x: number, top: number, w: number, base: number) {
  const r = Math.min(4, w / 2, base - top);
  return `M${x},${base}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${base}Z`;
}
