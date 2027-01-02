# Statement formats

Notes on the layouts the app knows by itself. Every example below is invented; `9` stands for any digit.
The code is in `server/import/formats.ts`. Anything else goes through the mapping step in the app, where
you point at the columns once and can save the layout.

A statement only counts as checked when opening balance + all rows = closing balance, to the sen.

## Built-in layouts

| Layout | Dates | Numbers | Money out is shown by |
| --- | --- | --- | --- |
| blu by BCA Digital, CSV | day first, with year | `9999.99` | a minus sign |
| blu by BCA Digital, PDF | `99 Mmm 9999`, time below | `9.999.999,99` | a minus sign and a space before the amount |
| BCA account, PDF | `99/99`, no year | `9,999,999.99` | `DB` in its own column; no mark means money in |
| BCA credit card, PDF | `99-MMM` twice, no year | `9.999.999` | no mark; `CR` means a payment or refund |
| CIMB Niaga account, PDF | `99 Mmm 9999`, time below | `9,999,999.99` | the Debit column |
| CIMB Niaga credit card, PDF | `99/99` twice, no year | `9,999,999.99` | no mark; `CR` means a payment or refund |
| BRI credit card, PDF | `99-99-9999` twice | `9.999.999` | no mark; `CR` right after the amount means a payment or refund |
| Jenius credit card, PDF | `99 Mmm 9999` twice | `9,999,999.99` | no mark; `CR` after the amount means a payment or refund |

### blu by BCA Digital

- **CSV:** a few lines about the account come first, then the heading `Tanggal / Date, Keterangan, ...`.
  `Saldo Awal` and `Saldo Akhir` are in the lines around the table. The period runs from the month of the
  earliest row to the month of the latest.
- **PDF:** one transaction takes several lines. The date is on the first, the amount and balance sit a
  little lower, then the time and the details. Every row has a balance.
- The PDF prints `Saldo Awal` and `Saldo Akhir` at the top of page 1 and again at the end. The month is
  under `Periode / Period`.
- The CSV and the PDF of the same month hold the same transactions. Importing both adds nothing twice.
- `Dana Masuk dari bluSaving` and `Transfer Dana ke bluSaving` at the start of the details are moves from and to a
  pocket inside the account. The name of the pocket follows. The balance in the pocket is not printed.

### BCA account

- The year comes from `PERIODE : MMMM 9999` at the top.
- The first row, `SALDO AWAL`, is the opening balance, not a transaction.
- The balance is printed only on some rows, so a check can span several rows.
- A block at the end repeats `SALDO AWAL :` and gives `SALDO AKHIR :`.
- `Bersambung ke halaman berikut` and the repeated page heading are not part of any transaction.

### BCA credit card

- The first date is the transaction, the second the posting. The app uses the first.
- The year comes from `TANGGAL REKENING : 99 MMMM 9999`.
- `TAGIHAN SEBELUMNYA`, in the box at the foot of page 1, is the opening and `TAGIHAN BARU` the closing
  balance, both money you owe.
- `SUBTOTAL TRANSAKSI`, `SUBTOTAL` and `TOTAL` have no date and are not transactions.

### CIMB Niaga account

- The period is at the top right: `Periode: 99 Mmm 9999 - 99 Mmm 9999`.
- `Saldo Awal`, `Total Kredit`, `Total Debit` and `Saldo Akhir` follow the table.

### CIMB Niaga credit card

- The first date is the transaction, the second the posting. The app uses the first.
- The year comes from `Tgl. Statement 99/99/99`.
- `LAST BALANCE` is the opening and `ENDING BALANCE` the closing balance. Both are money you owe, so the
  app stores them as negative.

### BRI credit card

- The PDF is usually locked with a password. The app uses it once and does not keep it.
- Page 1 is only a picture. The text pages hold the whole statement, so page 1 is not read and the app
  names it as unread.
- `Tagihan Bulan Lalu` is the opening and `Tagihan Bulan Ini` the closing balance, both money you owe.

### Jenius credit card

- The first date is the transaction, the second the posting. The app uses the first.
- `Tagihan Sebelumnya` is the opening and `Total Tagihan` the closing balance, both money you owe. `(9.99) CR`
  means the bank owes you.
- A purchase in foreign currency has two lines of text, centred on its row: the first stands a little above
  the line with the date and the amount.
- `NEW RETAIL PAYMENT PLAN ... CR` takes back a purchase that became instalments. It is a refund, not a payment.

## Opening and closing balance

- In a layout that is not built in, the app looks for the usual names, such as `Saldo Awal` and
  `Saldo Akhir`. The name must start its cell or its piece of the line. A line that begins with a date, or
  belongs to a transaction, is never used: `TOTAL TAGIHAN` can also be what was paid.
- `CR` after a balance is normal on a bank account, and `DB` or `DR` means overdrawn. On a card or loan,
  `CR` means the bank owes you.

## Dates without a year

The app takes the statement's last day and gives each date the latest year that does not put it after
that day. A December purchase on a January statement therefore lands in the year before. If the last day
cannot be found, the app asks for it and does not guess.

## Scans

A page without text is read by Tesseract on the computer that runs the app. Nothing is sent anywhere, and
no picture is written to disk.

- Text pages never use Tesseract. In a mixed PDF, pictures are skipped when the text pages already add up
  from the opening to the closing balance.
- Each page is drawn at 300 dpi, its paper evened out to white, and read twice: once as loose text and
  once as one column. The more confident reading wins. If the two disagree on a digit, the row is marked.
- Tilt up to about 2.5 degrees and a shifted or slightly scaled page are corrected. Built-in layouts use
  the table's heading words for that. The BRI and Jenius cards have no heading words set, and the BCA card has too
  few on one line, so a shifted scan of these can fail and must then be corrected by hand.
- A scan can be saved only when both balances are known, the rows add up exactly and every printed running
  balance agrees. The server enforces this, not only the page.

### What goes wrong, and what the app does

| Misread | Result |
| --- | --- |
| A wrong digit in an amount | The balance check fails. Saving is blocked until you correct the row. |
| A dot read as a comma, or an amount cut at a wide gap | Put back together when the result is a well-formed amount. Digits are never changed. |
| A day read as letters, such as `O9` or `Tl` | The line is not turned into a row. It is listed as skipped, and you can add it by hand. |
| A wrong but valid date | **The balance check cannot see this.** Dates out of order or outside the period are marked, but a wrong date that still fits the order is not. |
| A wrong letter in a description | Not detected. It can also stop the app from recognising the same purchase in another file. |

Use the bank's own PDF or CSV when you have it. Scans at 200 dpi or more read best. Handwriting, photos
taken at an angle and pages turned sideways are not supported.
