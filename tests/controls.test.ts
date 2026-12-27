// Pages build forms from web/src/controls.tsx, so every box and button keeps one shape.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const root = path.join(import.meta.dirname, '../web/src');
// Not form controls: rows, tabs, menu entries and cards that can be pressed, the file drop zone, the
// hidden name for password managers, and the read-only report.
const ALLOWED = /^<(button (key=\{[\w.]+\} )?(className="(nav-link|tx|cat)\b|role="tab"|type="button" onClick=\{\(\) => onChoose)|input type="(file"|text" name="username")|textarea ref=\{box\})/;

test('pages use the shared controls and no raw ones', () => {
  const raw = fs.globSync('**/*.tsx', { cwd: root }).filter((f) => f !== 'controls.tsx').flatMap((f) =>
    [...fs.readFileSync(path.join(root, f), 'utf8').matchAll(/<(?:input|select|textarea|button)\b.{0,90}|<details\b.{0,90}/g)]
      .map((m) => m[0]).filter((tag) => !ALLOWED.test(tag) && !tag.startsWith('<details className="picker"')).map((tag) => `${f}: ${tag}`));
  assert.deepEqual(raw, []);
});

test('heights and corners of controls come from the tokens', () => {
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  for (const rule of ['.btn', '.btn.small', '.chip', '.control > input, .control > select, summary.control, textarea', '.stepper'])
    assert.match(css, new RegExp(`^${rule.replace(/[.>*]/g, '\\$&')} \\{[^}]*height: var\\(--control`, 'm'), rule);
  for (const f of fs.globSync('pages/*.css', { cwd: root }))
    assert.doesNotMatch(fs.readFileSync(path.join(root, f), 'utf8'), /(\.btn|\.control|\.chip|input|select)[^{},]*\{[^}]*(min-height|font-size|border-radius|[ ;]height):/, f);
});

test('pages format money through web/src/money.ts, so hidden amounts are hidden everywhere', () => {
  const around = fs.globSync('**/*.{ts,tsx}', { cwd: root }).filter((f) => f !== 'money.ts')
    .filter((f) => /import \{[^}]*\bformat(IDR|Short)\b[^}]*\} from '[^']*shared\/money\.ts'/.test(fs.readFileSync(path.join(root, f), 'utf8')));
  assert.deepEqual(around, []);
});
