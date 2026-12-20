# Money dashboard

A private dashboard for one person's bank statements. It runs on your own computer, reads PDF and
CSV statements, and shows where the money went: a flow chart from income to merchants, spending and
budgets, subscriptions, debts, a forecast and net worth.

It makes no outside requests, has no analytics and uses no AI service.

## Start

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

Statement files are read in memory and are not kept.

**Back up**: download a backup in **Settings & data**. It is one complete, unencrypted database file,
so store it somewhere safe. The CSV and JSON exports are for other programs and cannot be restored.

**Restore**: stop the app first, then replace the database and start again:

```sh
cd ~/.money-dashboard
mv real.db real-before-restore.db
rm -f real.db-wal real.db-shm
cp ~/Downloads/money-backup-real-DATE.db real.db
chmod 600 real.db
```

When everything looks right, delete `real-before-restore.db`.

**Forgot the password**: run `npm run password`. Your data stays.

**Delete everything**: use **Settings & data** in the app, or stop the app and delete
`~/.money-dashboard`. Backups and exports you downloaded are yours to
delete, and so is `real-before-restore.db` if you ever restored a backup.

## Privacy and its limits

- The app only listens on this computer (`127.0.0.1`), and all data needs the password.
- The data folder can only be read by your user account, but **the database is not encrypted**. Turn
  on FileVault (or another disk encryption). Anyone who can use your account on this computer, or is
  its administrator, can read the files without the app's password.
- Until you have chosen a password, anyone using this computer could choose it. Do that first.
- Logs hold only the time and the kind of an error, never what a statement says.

## Limits

- Rupiah only. A statement in another currency must not be imported.
- One user. Sessions are kept in memory, so a restart signs you out.
- A transfer between your own accounts is only recognised with certainty when both statements are
  imported. Check the suggested transfers.
- Numbers are as complete as the statements you import. The forecast is an estimate that starts at
  your latest statement, not today.

More: [why it works this way](docs/decisions.md) and [running it on a small server](docs/deploy.md),
which has not been done.
