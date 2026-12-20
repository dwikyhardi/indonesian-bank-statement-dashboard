import { useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { addEdge, moveEdge, removeEdge, ROLES, setRole, type Cut, type Role } from './roles.ts';
import { Button } from './ui.tsx';

export interface PageView { n: number; width: number; height: number; lines: { y: number; items: { x: number; w: number; s: string }[] }[] }

export function RoleSelect({ value, onChange, label }: { value: Role; onChange: (r: Role) => void; label: string }) {
  return <select aria-label={label} value={value} className={value === 'skip' ? 'category todo' : undefined} onChange={(e) => onChange(e.target.value as Role)}>{ROLES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>;
}

/** One page of the statement as positioned text, with column borders to drag or move by keyboard. */
export function ColumnEditor({ page, pages, onPage, cut, onChange }: { page: PageView; pages: number; onPage: (n: number) => void; cut: Cut; onChange: (c: Cut) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const { edges, roles } = cut;
  const toX = (clientX: number) => {
    const box = svg.current!.getBoundingClientRect();
    return ((clientX - box.left) / box.width) * page.width;
  };
  const key = (e: KeyboardEvent, k: number) => {
    const step = e.shiftKey ? 20 : 2;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') onChange({ edges: moveEdge(edges, k, edges[k]! + (e.key === 'ArrowLeft' ? -step : step)), roles });
    else if (e.key === 'Delete' || e.key === 'Backspace') onChange(removeEdge(cut, k));
    else return;
    e.preventDefault();
  };
  const drag = (e: PointerEvent, k: number) => {
    if (e.type === 'pointerdown') e.currentTarget.setPointerCapture(e.pointerId);
    else if (e.currentTarget.hasPointerCapture(e.pointerId)) onChange({ edges: moveEdge(edges, k, toX(e.clientX)), roles });
  };
  const widest = () => {
    const k = edges.slice(1).reduce((b, e, i) => (e - edges[i]! > edges[b + 1]! - edges[b]! ? i : b), 0);
    onChange(addEdge(cut, Math.round((edges[k]! + edges[k + 1]!) / 2)));
  };
  return (
    <div className="col-editor">
      <ol className="col-roles">
        {roles.map((r, i) => <li key={i}><span aria-hidden="true">{i + 1}</span><RoleSelect label={`Column ${i + 1}`} value={r} onChange={(role) => onChange({ edges, roles: setRole(roles, i, role) })} /></li>)}
      </ol>
      <div className="row">
        <Button icon="plus" onClick={widest}>Add a border</Button>
        {pages > 1 && <span className="stepper"><Button kind="ghost" icon="left" aria-label="Previous page" disabled={page.n <= 1} onClick={() => onPage(page.n - 1)} />Page {page.n} of {pages}<Button kind="ghost" icon="right" aria-label="Next page" disabled={page.n >= pages} onClick={() => onPage(page.n + 1)} /></span>}
        <span className="muted hint">Drag a border, or select it and use the arrow keys. Delete removes it. Double-click the page to add one.</span>
      </div>
      <div className="page-scroll">
        <svg ref={svg} viewBox={`0 0 ${page.width} ${page.height}`} role="group" aria-label={`Page ${page.n} with ${roles.length} columns`} onDoubleClick={(e) => onChange(addEdge(cut, Math.round(toX(e.clientX))))}>
          {roles.map((r, i) => <rect key={i} className={r === 'skip' ? 'col skip' : 'col'} x={edges[i]} y={0} width={edges[i + 1]! - edges[i]!} height={page.height} />)}
          {page.lines.map((l, i) => l.items.map((t, j) => <text key={`${i}.${j}`} x={t.x} y={l.y} textLength={Math.max(1, t.w)} lengthAdjust="spacingAndGlyphs">{t.s}</text>))}
          {roles.map((_, i) => <text key={i} className="col-no" x={(edges[i]! + edges[i + 1]!) / 2} y={18} textAnchor="middle">{i + 1}</text>)}
          {edges.slice(1, -1).map((x, i) => (
            <g key={i} className="edge" role="slider" tabIndex={0} aria-label={`Border between columns ${i + 1} and ${i + 2}`} aria-orientation="horizontal" aria-valuemin={edges[i]} aria-valuemax={edges[i + 2]} aria-valuenow={x}
              onKeyDown={(e) => key(e, i + 1)} onPointerDown={(e) => drag(e, i + 1)} onPointerMove={(e) => drag(e, i + 1)} onDoubleClick={(e) => e.stopPropagation()}>
              <rect x={x - 6} y={0} width={12} height={page.height} /><line x1={x} x2={x} y1={0} y2={page.height} />
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

/** The first lines of a CSV file with a role to choose above every column. */
export function CsvColumns({ grid, headerRow, roles, onChange }: { grid: string[][]; headerRow: number; roles: Role[]; onChange: (r: Role[]) => void }) {
  return (
    <div className="scroll csv-view" tabIndex={0} role="region" aria-label="First lines of the file">
      <table>
        <thead><tr><th scope="col"><span className="sr">Line</span></th>{roles.map((r, i) => <th key={i} scope="col"><RoleSelect label={`Column ${i + 1}${headerRow >= 0 && grid[headerRow]?.[i] ? `, ${grid[headerRow][i]}` : ''}`} value={r} onChange={(role) => onChange(setRole(roles, i, role))} /></th>)}</tr></thead>
        <tbody>
          {grid.map((row, n) => (
            <tr key={n} className={n === headerRow ? 'head' : n < headerRow ? 'above' : undefined}>
              <td className="muted">{n + 1}</td>
              {roles.map((r, i) => <td key={i} className={r === 'skip' ? 'muted' : undefined}>{row[i]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
