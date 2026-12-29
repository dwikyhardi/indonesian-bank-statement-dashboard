// Every button, box, toggle and fold of the app, so each has one shape. Pages use these and no raw
// <input>, <select>, <details> or <button>; tests/controls.test.ts checks that. Sizes are tokens in styles.css.
import { useEffect, useId, useRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ChangeEvent, type CSSProperties, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type SelectHTMLAttributes } from 'react';
import { groupInput } from '../../shared/money.ts';

const ICONS = {
  flow: 'M3 6c9 0 9 5 18 5M3 13c9 0 9 5 18 5', list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01', bars: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  flag: 'M6 21V4M6 4.5h11.5l-2.8 4 2.8 4H6', repeat: 'M4 11a7 7 0 0 1 12-4l3 3M19 4v6h-6M20 13a7 7 0 0 1-12 4l-3-3M5 20v-6h6', down: 'M3 6l7 7 4-4 7 8M21 11v6h-6', up: 'M3 18l7-7 4 4 7-8M21 13V7h-6', line: 'M3 17l5-6 4 3 8-9M3 21h18',
  stack: 'M12 3l9 5-9 5-9-5 9-5zM3 13l9 5 9-5', import: 'M12 3v12M7 10l5 5 5-5M4 20h16', gear: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4', out: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h9',
  income: 'M17 7L7 17M7 9v8h8', expense: 'M7 17L17 7M9 7h8v8',
  more: 'M5 12h.01M12 12h.01M19 12h.01', close: 'M6 6l12 12M18 6L6 18', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', open: 'M5 9l7 7 7-7', check: 'M5 13l4 4L19 7', warn: 'M12 4l9 16H3L12 4zM12 10v4M12 17h.01',
  info: 'M12 11v6M12 7.5h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', swap: 'M4 8h14l-3-3M20 16H6l3 3', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4', lock: 'M6 11h12v9H6zM9 11V8a3 3 0 0 1 6 0v3', plus: 'M12 5v14M5 12h14', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  eye: 'M2.5 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', hide: 'M4 4l16 16M9.500 5.900A9 9 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a17 17 0 0 1-3 3.700M6 7.700A17 17 0 0 0 2.500 12S6 18.500 12 18.500a9 9 0 0 0 4-.9M10 10a3 3 0 0 0 4 4',
  moon: 'M20 14.500A8.500 8.500 0 0 1 9.500 4a8.500 8.500 0 1 0 10.500 10.500z', sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2.500v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400',
  date: 'M4 6h16v14H4zM4 10.500h16M8 3.500V8M16 3.500V8', table: 'M4 5h16v14H4zM4 10h16M4 14.500h16M10 10v9', target: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16.500a4.500 4.500 0 1 0 0-9 4.500 4.500 0 0 0 0 9zM12 12h.01',
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === 'more' ? 3 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[name]} /></svg>
);

/** `link` is a button in the accent colour without a box; `text` is an underlined word inside a table or sentence. `small` is for actions inside a row. */
interface Look { kind?: 'plain' | 'primary' | 'danger' | 'ghost' | 'link' | 'text'; small?: boolean; icon?: IconName }
const look = ({ kind = 'plain', small }: Look, more = '') => `btn ${kind}${small ? ' small' : ''} ${more}`.trim();
export function Button({ kind, small, busy, icon, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & Look & { busy?: boolean }) {
  return <button type="button" {...rest} disabled={rest.disabled || busy} className={look({ kind, small }, className)}>{busy ? <span className="spin" /> : icon && <Icon name={icon} size={16} />}{children}</button>;
}
/** A link that looks like a button, for addresses and downloads. */
export function LinkButton({ kind, small, icon, children, className, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & Look) {
  return <a {...rest} className={look({ kind, small }, className)}>{icon && <Icon name={icon} size={16} />}{children}</a>;
}
/** One of a few quick choices; `aria-pressed` fills it. */
export const Chip = ({ icon, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName }) => (
  <button type="button" {...rest} className="chip">{icon && <Icon name={icon} size={14} />}{children}</button>
);

/** `wide` takes more room in a form row. */
export const Field = ({ label, hint, wide, children }: { label: string; hint?: ReactNode; wide?: boolean; children: ReactNode }) => (
  <label className={wide ? 'field wide' : 'field'}><span className="label">{label}</span>{children}{hint && <small>{hint}</small>}</label>
);
/** A box to type in. `before` and `after` are a short sign or icon inside the box, such as Rp or %. */
export const Input = ({ before, after, className = '', ...rest }: InputHTMLAttributes<HTMLInputElement> & { before?: ReactNode; after?: ReactNode }) => (
  <span className={`control ${className}`}>{before && <span className="sign lead">{before}</span>}{after && <span className="sign tail">{after}</span>}<input {...rest} data-focus={rest.autoFocus || undefined} /></span>
);
/** An amount in rupiah, with its dots put in while it is typed. */
export function MoneyInput({ onChange, ...rest }: InputHTMLAttributes<HTMLInputElement> & { before?: ReactNode }) {
  const change = (e: ChangeEvent<HTMLInputElement>) => {
    const box = e.target, text = box.value, { inputType = '', data = null } = e.nativeEvent as InputEvent;
    const next = groupInput(text, String(rest.value ?? ''), inputType.startsWith('delete') || (data !== null && !data.includes('.')));
    if (next !== text) {
      // The cursor stays behind the same digit. Deleting forwards steps over a dot, or it would stop there.
      let digits = text.slice(0, box.selectionStart ?? text.length).replaceAll('.', '').length, at = 0;
      while (digits > 0) if (next[at++] !== '.') digits--;
      if (inputType === 'deleteContentForward' && next[at] === '.') at++;
      box.value = next;
      box.setSelectionRange(at, at);
    }
    onChange?.(e);
  };
  return <Input before="Rp" inputMode="decimal" autoComplete="off" {...rest} onChange={change} />;
}
/** `options` come as [value, name] pairs; `children` adds groups below them. */
export function Select<T extends string>({ options = [], value, onChange, children, className = '', ...rest }: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> & {
  options?: readonly (readonly [T, string])[]; value?: T; onChange?: (v: T) => void;
}) {
  return (
    <span className={`control ${className}`}>
      <span className="sign tail"><Icon name="open" size={16} /></span>
      <select {...rest} data-focus={rest.autoFocus || undefined} value={value} onChange={onChange && ((e) => onChange(e.target.value as T))}>{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}{children}</select>
    </span>
  );
}

export const Check = ({ children, ...rest }: InputHTMLAttributes<HTMLInputElement>) => <label className="tick"><input type="checkbox" {...rest} />{children}</label>;
/** One answer out of a few that are all visible. `quiet` keeps the question for screen readers only. */
export function Choice<T extends string>({ legend, quiet, inline, value, options, onChange }: { legend: string; quiet?: boolean; inline?: boolean; value?: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void }) {
  const name = useId();
  return (
    <fieldset className={inline ? 'choice inline' : 'choice'}>
      <legend className={quiet ? 'sr' : 'label'}>{legend}</legend>
      {options.map(([id, text]) => <label key={id} className="tick"><input type="radio" name={name} checked={value === id} onChange={() => onChange(id)} />{text}</label>)}
    </fieldset>
  );
}
export const Slider = ({ value, max, ...rest }: InputHTMLAttributes<HTMLInputElement> & { value: number; max: number }) => (
  <input type="range" className="slider" min={0} max={max} value={value} style={{ '--at': value / max } as CSSProperties} {...rest} />
);

/** One of two to five short choices that change what is on screen at once. The thumb slides to the chosen one. For answers in a form, use Choice. */
export function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T | null; options: readonly (readonly [T, string, string?])[]; onChange: (v: T) => void }) {
  const at = options.findIndex(([id]) => id === value);
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = (Math.max(at, 0) + step + options.length) % options.length;
    onChange(options[next]![0]);
    e.currentTarget.querySelectorAll('button')[next]!.focus();
  };
  return (
    <div className="segmented" role="radiogroup" aria-label={label} style={{ '--n': options.length, '--at': at } as CSSProperties} data-none={at < 0 || undefined} onKeyDown={onKeyDown}>
      {options.map(([id, name, full], i) => <button key={id} type="button" role="radio" aria-checked={i === at} aria-label={full} title={full} tabIndex={i === Math.max(at, 0) ? 0 : -1} onClick={() => onChange(id)}>{name}</button>)}
    </div>
  );
}
/** A button with only an icon. `label` is read aloud and shown on hover. */
export const IconButton = ({ icon, label, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) => (
  <button type="button" title={label} aria-label={label} {...rest} className="icon-btn"><Icon name={icon} size={19} /></button>
);
/** A button that opens a small panel under it. It closes with a click elsewhere, Escape, or `close`. */
export function Menu({ label, icon, name, look: kind = 'control', end, children }: { /** Read aloud when the name alone is not clear. */ label?: string; icon?: IconName; name: ReactNode; look?: 'control' | 'btn primary'; /** Lines the panel up with the right edge. */ end?: boolean; children: (close: () => void) => ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const close = () => void (ref.current && (ref.current.open = false));
  // The focus goes back to the button first, so a dialog opened from here returns it to something that is still there.
  const leave = () => (close(), ref.current?.querySelector('summary')?.focus());
  useEffect(() => {
    const away = (e: Event) => ref.current?.open && !ref.current.contains(e.target as Node) && close();
    // On the document, because a button that is disabled by its own click loses the focus.
    const key = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && ref.current?.open && leave();
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => (document.removeEventListener('pointerdown', away), document.removeEventListener('keydown', key));
  }, []);
  return (
    <details className="picker" ref={ref} data-end={end || undefined}>
      <summary className={kind} aria-label={label}>{icon && <Icon name={icon} size={16} />}<span>{name}</span>{kind === 'control' && <Icon name="open" size={16} />}</summary>
      <div>{children(leave)}</div>
    </details>
  );
}
/** How far something is, from 0 to 1. `mark` draws a line at another value, such as the usual amount. */
export const Bar = ({ value, mark, color, label }: { value: number; mark?: number; color?: string; label?: string }) => {
  const part = (n: number) => `${Math.min(1, Math.max(0, n)) * 100}%`;
  return <span className="bar-track" style={{ '--c': color, '--v': part(value) } as CSSProperties} role={label ? 'img' : undefined} aria-label={label} aria-hidden={!label || undefined}><i />{mark !== undefined && <b style={{ left: part(mark) }} />}</span>;
};

/** Text that opens on demand. */
export const Fold = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
  <details className="fold"><summary><Icon name="right" size={14} />{title}</summary>{children}</details>
);
/** One step back or on, such as a month or a page. */
export const Stepper = ({ unit, first, last, onStep, children }: { unit: string; first?: boolean; last?: boolean; onStep: (n: 1 | -1) => void; children: ReactNode }) => (
  <span className="stepper">
    <Button kind="ghost" icon="left" aria-label={`Previous ${unit}`} disabled={first} onClick={() => onStep(-1)} />
    <b aria-live="polite">{children}</b>
    <Button kind="ghost" icon="right" aria-label={`Next ${unit}`} disabled={last} onClick={() => onStep(1)} />
  </span>
);
