# Money dashboard: personal finance from Indonesian bank statements

A private personal finance dashboard and expense tracker for your own bank statements. It runs on your
own computer, reads PDF and CSV statements from BCA, blu by BCA Digital, CIMB Niaga, BRI and, once you
name the columns, other banks. It shows where the money went: a flow chart from income to merchants, spending and
budgets, what changed this month, subscriptions, debts, a forecast, savings goals and net worth. Search
works from anywhere with ⌘K, and one button hides every amount while somebody looks on.

It makes no outside requests, has no analytics and uses no AI service.

*Bahasa Indonesia: dasbor keuangan pribadi yang membaca mutasi rekening dan e-statement bank (PDF atau
CSV), lalu menampilkan pemasukan, pengeluaran, anggaran, langganan, utang dan kekayaan bersih. Semua data
tetap di komputer Anda. Tampilan aplikasinya berbahasa Inggris.*

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png">
  <img src="docs/screenshots/overview-light.png" alt="The Overview: what is left over, what changed this month, and a flow chart from salary to each category">
</picture>

| Trends per category | Cash over the next 90 days |
| --- | --- |
| ![Spending per month against the average, and each category with a bar for every month and whether it is rising, falling or steady](docs/screenshots/trends.png) | ![A line chart of the expected balance, with the lowest point and the usual day-to-day spending](docs/screenshots/forecast.png) |

The screenshots show the built-in demo. Every name and amount in them is made up.

## The Mac app

`npm run app` makes `release/arm64/Money.app` for a Mac with an Apple processor, and a zip of it to pass
on. `npm run app -- x64` makes the one for Intel. Whoever gets it needs nothing else: no Node.js and no
terminal. Opening the app starts the server and shows the pages in the browser. Quit it from the Dock.

The build ends by running the finished app from another folder, with no data and no tools, and fails if
it does not work there. The app is not signed with an Apple Developer ID yet, so another Mac blocks it
until its user allows it under System Settings, Privacy & Security.

The app and `npm start` use the same data folder and the same port, so run one of them at a time.

## Start from the source

You need [Node.js](https://nodejs.org) 26 or newer.

```sh
npm install
npm start
```

Open <http://127.0.0.1:4870> on the same computer and choose a password. Stop the app with Ctrl+C.

To look around first, switch to the demo. Its data is made up, is kept in a separate file, and the
demo does not accept your own statements.

| Command | What it does |
| --- | --- |
| `npm start` | Builds the pages and starts the app |
| `npm run serve` | Starts the app without building again |
| `npm test` | Checks types and runs all tests, with made-up data only |
| `npm run password` | Sets a new password from the terminal. Restart the app afterwards to sign out every device |
| `npm run app` | Makes the Mac app, see above |

`PORT=5000 npm start` uses another port.

## Import a statement

1. Open **Import** and choose a PDF or CSV file. If the PDF is locked, type its password. The
   password is used once and not stored.
2. Check the rows and the balance check. "Opening balance + all rows = closing balance" has to hold
   for a statement to count as complete.
3. Choose the account and save. Nothing is saved before this step.

You can import the same or an overlapping statement again: transactions that are already there are
not added twice. An import can be taken back later.

These layouts are recognised on their own: BCA account (PDF), blu by BCA Digital (PDF and CSV), CIMB
Niaga account (PDF), CIMB Niaga credit card (PDF) and BRI credit card (PDF). For any other bank, say
which column is which; the app can remember that layout for next time.

### Scanned statements

A scan holds pictures instead of text. To read those, install Tesseract, which also runs locally:

```sh
brew install tesseract
```

Digits in a scan can be misread, so a scan can only be saved once its opening balance, every row,
every running balance and its closing balance agree. Correct the marked rows by comparing them with
the paper. The check cannot notice a wrong date or name, so look at those yourself.

## Your data

Everything is stored in `~/.money-dashboard`, outside this project. Set `MONEY_DATA_DIR` to use
another folder.

| File | Content |
| --- | --- |
| `real.db` (with `-wal` and `-shm` while running) | Your accounts, transactions and corrections |
| `demo.db` | Made-up demo data |
| `auth.json` | A slow hash of your password, not the password |
| `real-before-restore-DATE-TIME.db`, `real-before-update.db` | Safety copies from before a restore or an update |

Statement files are read in memory and are not kept.

**Back up**: make an encrypted backup in **Settings & data**, under **Your data**. It is one complete
file, locked with a password you choose (AES-256-GCM, with a key from scrypt). The password is not kept
anywhere: lose it and nobody can open the backup, not even the app. A plain backup is still there for
other tools, but it is not encrypted, so store it somewhere safe. The CSV and JSON exports are for other
programs and cannot be restored.

**Restore**: choose **Restore a backup** in the same place. The app reads and checks the whole file
first; a wrong password, a damaged file or a file from a newer version changes nothing. Your data from
before is kept as `real-before-restore-DATE-TIME.db`, one file per restore. Your password stays the same.

A plain backup can also be restored by hand, for example one larger than 20 MB. Stop the app first,
then replace the database and start again:

```sh
cd ~/.money-dashboard
mv real.db real-before-restore.db
rm -f real.db-wal real.db-shm
cp ~/Downloads/money-backup-real-DATE.db real.db
chmod 600 real.db
```

When everything looks right, delete `real-before-restore.db`.

**If the app cannot open your data**, for example after going back to an older version, it says so on
every page. An update keeps the data from before it as `real-before-update.db`, and an older version can
read that copy; it lacks everything changed since the update. To use it, stop the app, then:

```sh
cd ~/.money-dashboard
mv real.db real-not-opened.db
rm -f real.db-wal real.db-shm
cp real-before-update.db real.db
```

Or move `real.db` aside the same way and start the app with no data, then restore a backup in the app.

**Forgot the password**: in the Mac app, choose **Money > Choose a new password…** in the menu bar; it asks
for Touch ID or the password of your Mac first. From the source, run `npm run password`. Your data stays. This is the sign-in password only:
nothing opens an encrypted backup whose password is lost.

**Delete everything**: use **Settings & data** in the app, or stop the app and delete
`~/.money-dashboard`. The app also removes its safety copies, `real-before-restore-…` and
`real-before-update.db`. Backups and exports you downloaded are yours to delete.

## Privacy and its limits

- The app only listens on this computer (`127.0.0.1`), and all data needs the password.
- The data folder can only be read by your user account, but **the database is not encrypted**. Turn
  on FileVault (or another disk encryption). Anyone who can use your account on this computer, or is
  its administrator, can read the files without the app's password.
- Until you have chosen a password, anyone using this computer could choose it. Do that first.
- Logs hold only the time and the kind of an error, never what a statement says.

## Limits

- Rupiah only. A statement in another currency must not be imported.
- One user for each installation. Sessions are kept in memory, so a restart signs you out.
- A transfer between your own accounts is only recognised with certainty when both statements are
  imported. Check the suggested transfers.
- Numbers are as complete as the statements you import. The forecast is an estimate that starts at
  your latest statement, not today.

## Roadmap

What comes next, in the planned order. Every item keeps the rules in [AGENTS.md](AGENTS.md): no outside
requests, amounts in whole sen, and every import still proves itself with its balance check.

### Next

1. **Pending entries.** Note a card or bank purchase before its statement arrives. A pending entry counts
   in totals and the forecast like any other, but it is never part of an import or its balance check.
   When a statement row matches it (same account, same amount, a date a few days apart at most), the
   statement row takes its place and keeps its category and note. A pending entry that no statement shows
   after its period has closed is listed for review, never dropped: keep it, change it or delete it.
2. **E-wallet statements.** Read e-wallet exports, so top-ups stop showing as "E-wallets not imported" and
   the real spending shows. A built-in layout needs one sample statement; tests use made-up rows in its
   layout.
3. **Card due dates and minimum payments**, read from the card statement instead of typed, and shown in
   Forecast. The interest rate too, when the statement prints it.
4. **Running it on a small server** over Tailscale, to use it from a phone. The steps in
   [docs/deploy.md](docs/deploy.md) have not been tried. The bank data then lives on that server's disk,
   so the disk must be encrypted.

### Smaller fixes

- **Stop moving withdrawals from a date.** Now this is refused while the cash account has entries. An end
  date would keep the cash before it as it is.
- **Restore when the data cannot be opened.** The page then only says why, and the steps by hand are
  above.

### Not planned

- **AI categorising and bank sync.** Both send statements to another service.
- **More currencies.** Every amount is rupiah in sen; mixing currencies needs exchange rates from outside.
- **More users, or a hosted version.** This is one person's app.
- **Selling it, or ads.** [Why not](docs/decisions.md#as-a-product).

More: [why it works this way](docs/decisions.md) and [running it on a small server](docs/deploy.md),
which has not been done.

## Licence

[MIT](LICENSE).
