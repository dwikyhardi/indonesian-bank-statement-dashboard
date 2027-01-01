# Rules for anyone changing this project, person or AI agent

This app holds one person's real bank data. These rules stand for every task, also when a task does
not repeat them.

## Privacy

- `/RekKoran/` holds real statements. It is ignored by git: never commit it, never remove its line
  from `.gitignore`, and never move or copy its files elsewhere. Do not read it unless the user asked
  for work on the importers.
- Real names, account numbers, balances, transactions and file names (some contain account numbers)
  never appear in code, tests, fixtures, docs, logs, screenshots, commits or chat messages.
- Fixtures are invented. They may match the layout of a statement, never its content.
- Do not open the user's data folder (`~/.money-dashboard`). Develop with demo mode or with
  `MONEY_DATA_DIR` set to a temporary folder.
- Nothing from a statement goes to another service or AI provider. The app itself makes no outside
  requests: no CDN, web font, analytics, update check or AI call.
- Never log request content, statement text or passwords, and never store a PDF password. An
  unexpected error logs its kind and place only.
- The server listens on `127.0.0.1` only and refuses unknown Host and Origin headers. Every data
  route needs a session. Keep it that way.
- Do not commit, push, publish or deploy unless the user asks for it.

## Money

- Amounts are whole numbers of sen (1/100 rupiah). Never use fractions for money.
- Negative is money leaving the account, positive is money coming in. On a card, a purchase is
  negative and a payment to the card is positive.
- A row that cannot be read is shown to the user. It is never dropped silently or read as zero.
- Opening balance + rows = closing balance is the proof of an import. Never change an amount to make
  it fit, and never guess a digit.
- A transfer between own accounts, a wallet top-up or a card payment is not income or spending.
- Refunds reduce the spending they belong to.
- Importing a statement twice adds nothing. Two equal purchases on one day are both kept.
- Totals are calculated on the server, in `server/logic/` and `server/api.ts`. Pages show them and do
  not add up money on their own.
- A split transaction counts through its parts. Anything that adds up by category reads the view
  `entries`, not `ledger`.
- An entry typed into an account with statements is provisional. It is dated after the last statement, and
  the next one takes its place row by row. One that a complete statement does not show is decided by the
  user, never kept or dropped silently. Typed entries are never part of the balance check of an import.
- A lump sum for a difference goes only into accounts without statements: no row would ever replace it.
- The user's corrections always win over rules, also after the rules change.

## Commands

| Command | Use |
| --- | --- |
| `npm start` | Build and run on port 4870 |
| `npm test` | Types and all tests. Run it before you call a change done |
| `npm run app` | Makes the Mac app in `release/` and checks it. Never open that app to test it: it uses the user's data folder. Run its inner program with `MONEY_DATA_DIR`, `PORT` and `MONEY_NO_BROWSER=1`, as `scripts/package-mac.ts` does |
| `npm run check:real` | Reads `/RekKoran/` through the importers. It prints counts only; keep it that way. Only with the user's permission |
| `node scripts/load-real.ts` | Saves those same files into the data folder, and prints counts only. Only when the user asks for it |

## Where things are

| Path | Content |
| --- | --- |
| `shared/` | Money, dates, categories, and the types of API replies |
| `server/main.ts`, `http.ts`, `auth.ts`, `paths.ts` | Start-up, request checks and headers, sign-in, data folder |
| `server/api.ts`, `routes/` | Data routes; `routes/` holds one file per feature (choose, split, categories, cash, backup, trends, goals) |
| `server/input.ts`, `databases.ts`, `db.ts` | Input checks and shared query parts; the two open databases; the schema and its update steps |
| `server/import/` | Reading files: `pdf`, `ocr`, `csv`, then `formats` (known banks) or `guess`, `statement` (rows and balance check), `typed` (entries it replaces), `commit` (duplicates, saving) |
| `server/logic/` | Merchants, their shared names, transfers, flow, balances, recurring payments, debts, forecast, trends, goals, what changed this month |
| `server/demo.ts`, `demo-files.ts` | Made-up data and made-up sample files |
| `desktop/launcher.swift`, `scripts/package-mac.ts` | The Mac app: the program around the server, and the script that puts it together |
| `web/src/` | The pages, in React. Charts are drawn here as SVG |
| `web/src/ui.tsx`, `list.tsx` | Page parts: heads, tabs, cards, dialogs, filters; and the loading of long lists |
| `web/src/ledger.tsx`, `tx.tsx`, `choose.tsx` | The list of transactions on Transactions, Income and Expenses; its table; and saving a choice from a row, with Undo |
| `web/src/money.ts`, `prefs.ts` | How pages write amounts, which hides them when asked; the theme and that choice |
| `web/src/marks.tsx` | The icon and hue of each category, account and known brand |
| `web/src/palette.tsx` | Search with ⌘K |
| `web/src/controls.tsx` | Every button, box, toggle and fold. Pages use these, not raw `<input>`, `<select>` or `<button>` |
| `tests/` | `node --test`. `server.ts` starts a real server in a temporary folder |
| `docs/decisions.md` | Why things are the way they are. Add a line when you change one |

## Code

- Node runs the TypeScript directly: imports end in `.ts`, and there are no enums or parameter
  properties.
- A list is the last thing on its page, tab, card or panel, also when it is short. What belongs to it
  goes above it or into a dialog. A page with more than one list uses `Tabs`, or `Views` inside a tab.
  The numbers behind a chart open with `AsTable`. Explanations go in `help` of `PageHead`.
- Lists load while they are read: `useRows` for pages from the server, `useShown` for rows that are
  already loaded, then `ListEnd` after the list and `Count` above it. Only lists that stay short by
  nature (categories, months, accounts, debts) go without.
- Pages take `formatIDR` and `formatShort` from `web/src/money.ts`, never from `shared/`, or hidden amounts show.
- The CSS of a page stays loaded after leaving it, so its class names need a prefix of their own.
- Use what Node and the browser offer before adding a dependency. The app should stay under 150 MB
  of memory when idle.
- After changing the rules in `server/logic/merchants.ts`, raise `RULES_VERSION`.
- A schema change is a new step at the end of `STEPS` in `server/db.ts`. Never edit an earlier step: real
  databases already ran it. Extend `tests/migrate.test.ts` so an old database keeps every row.
