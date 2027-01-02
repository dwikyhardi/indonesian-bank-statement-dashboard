# Decisions

What was chosen, and why. Newest choices replace older lines; there is no history here.

## As a product

- **It stays a personal tool and is not sold.** Free phone apps do the same job with less work, and nobody has
  shown they would pay for this one. The part others might pay for is reading Indonesian bank PDFs into rows
  that prove themselves by their balances. Ask bookkeepers about that before building anything for it.
- **No ads.** An ad network needs its own code and requests on the page that shows bank data, which breaks the
  rule of no outside requests.
- **No hosted version.** It would make one person the keeper of other people's bank statements.
- **The code is public under the MIT licence.** Others may use and change it. It stays one person's tool, so
  this promises no support.
- **The Mac app is a small launcher around the same server, and the pages open in the browser.** Uploads,
  downloads and password managers work there as they are. The launcher brings its own Node.js, the official
  build, because Homebrew's needs Homebrew. The server stops when the launcher is gone, so a crash leaves
  nothing on the port.
- **A new password in the Mac app needs Touch ID or the Mac's own password.** Otherwise anyone at an unlocked Mac
  could replace it in two clicks and read everything.

## Data and privacy

- **Data lives in `~/.money-dashboard`, not in the project.** No git command, editor search or copied
  project folder can then take it along.
- **The database is not encrypted by the app.** A key on the same disk would add little. Disk
  encryption protects the files when the computer is off, and file permissions do so between users.
- **Demo and real data are two files.** Every address names the one it uses, so no query can mix
  them. The demo accepts only its own sample files, because demo data gets thrown away.
- **Uploaded files stay in memory**: at most three, for 30 minutes. File names are not stored, since
  banks put account numbers in them. A hash of the content tells whether a file was seen before.
- **Sessions are kept in memory.** A restart signs everyone out, and there is no session file to
  steal. Nobody can set the first password through a proxy, only on the computer itself.
- **The database is updated in steps, all in one transaction, after a copy.** Each step brings it one
  version further, and a new database runs them all, so it ends up exactly like an updated one. Before an
  update the file is copied to `real-before-update.db`; a failure leaves the old version as it was. New rules for
  merchants rewrite stored transactions, so they are part of the same update and get the same copy.
- **Backups are encrypted with AES-256-GCM, with a key from scrypt (N = 2^17, r = 8).** The password is never
  kept, so a lost password means a lost backup. A restore reads and checks the whole file first: password,
  app, version, soundness, and a schema identical to the app's own, so a file cannot bring triggers or views.
  Only then is the current data copied to `real-before-restore-<date-time>.db` and replaced in one rename.
  Each restore keeps its own copy, so restoring twice cannot lose the data from before the first. Delete
  everything removes all copies.
- **PDF files are read in a separate process, one at a time, that ends afterwards.** A broken or
  hostile PDF cannot take the app down. It was a worker thread at first, but a thread shares its
  memory with the app: after one scan the app kept about 460 MB. A process gives everything back.

## Money

- **Rupiah only, in whole sen.** Adding fractions goes wrong by small amounts, and a second currency
  would need exchange rates, which means outside requests.
- **An import is proven by its balances**: opening balance + rows = closing balance, plus each printed
  running balance. Rows that could not be read are listed.
- **Duplicates are counted, not only compared.** If a statement holds two equal purchases on one day
  and one is already stored, one is added. Rows that may be the same but differ in text are shown for
  the user to decide.
- **Scans have stricter rules.** Text recognition misreads digits, so a scan is saved only when the
  opening and closing balance are known and everything agrees. The app marks doubtful rows but never
  corrects a digit by itself: more than one change can make the sum fit. Dates and names are outside
  that check, so the user is asked to look at them.
- **A PDF with some text pages is not sent through text recognition when those pages already
  reconcile.** The picture is then only a cover page or an advertisement.

## Flow of money

- **Transfers are either applied or suggested.** With strong evidence a pair is left out of income
  and spending at once and can be undone. Strong means the same amount, close dates, and the same
  name on both sides, or a card payment or top-up that says so on both sides, also with a fee of at
  most Rp10.000. With weaker evidence it is only suggested and still counted until the user confirms
  it, so a wrong guess cannot hide real spending. Shared words in a note are not a name.
- **A confirmed transfer vouches for later ones between the same two accounts and names.** Between two
  people, such as a couple, the two sides never show the same name, so every transfer would wait for the
  user again. Later ones need the exact amount, at most a day apart, and both names, in either direction.
  The names may stand next to a note. It lasts as long as
  one confirmed transfer between the two is left.
- **A pocket is part of its account** (bluSaving). The statement shows only the account's side of a move, so no other
  account can hold the other one: it is applied by itself, never paired, and hidden in the list of transactions
  unless own transfers, a search, a merchant or one statement is asked for. The list says how many are hidden, and
  the chart shows them as Pockets. A pair confirmed before this rule comes apart, and the other side keeps the
  user's answer. The balance in a pocket is not on the statement, so the app does not know it.
- **A card payment or wallet top-up never counts, even while a pair with it is only suggested.**
  Refusing such a pair puts the other side back into the totals, not the payment itself.
- **What the user said about a transfer stays when the other side is removed.** The side that is left
  keeps the answer, and the two join again when the statement comes back.
- **A transfer whose other side is not imported has its own place in the chart.** Wallet top-ups and
  card payments go to "E-wallets not imported" and "Cards not imported". They are not spending, and
  what was bought with them is unknown. When that statement is imported later, the two sides join.
- **Turning a card purchase into instalments undoes the purchase; it is no card payment.** Read as a payment, the
  purchase would count in full and its instalments again. The bank does not say which purchase it was, so the
  credit stays under "Refunds" until the user gives it the category of that purchase.
- **Refunds reduce spending at the same merchant, category and account in the same period.** What is
  left over appears as "Refunds" on the income side, so no bar is ever negative. This needs refund
  wording, or a card, when the merchant has no category yet. Other money in and money out without a
  category stay apart, because they are not known to belong together.
- **All accounts are one bar in the chart.** It used to show each account and the transfers between them. That
  was exact and hard to read: bands crossed, and card payments looked like spending. Now money comes in, passes
  one bar and goes out, and transfers between own accounts are not drawn. To see one account, filter on it.
- **A merchant stands with its category in the chart**, so one that sells food and clothes appears at both. With
  one bar for the accounts, this is what keeps every band from crossing another. Names stand beside the bands,
  never on them.
- **The chart always balances.** What is left has its own bar, "Left over", and is the same number as at the top
  of the page. When more went out than came in, the difference comes in as "From savings or credit".
- **Periods, subscriptions and the forecast count from the latest statement, not from today.**
  Statements arrive weeks later. Counting from today would show an empty month and call every
  subscription ended.
  The 30 days on the page Subscriptions follow the same rule as the forecast: from today when the
  statements are at most a week old, otherwise from the day after the latest one.
- **The forecast plans what is regular and averages the rest, and counts nothing twice.** Each card has
  its own payment, from its last three months; cards that are not imported are taken together. A
  subscription belongs to the account of its latest charge, so one paid by card arrives through the
  card payment. Everything else that left the cash accounts in the last 90 days is day-to-day spending:
  wallet top-ups, money to own accounts that are not counted, and card payments without a steady pace.
- **One merchant can have several subscriptions**, told apart by amount. The user's mark "Not recurring"
  counts for the whole merchant.
- **Charges that have no pace together are searched again per account.** Two people can each pay for the same
  subscription at the same price. This comes last, so one that moved to another account stays one. It takes
  one charge more than usual, because a few visits to a shop fall into a pace by chance.
- **How often a payment repeats can be said by the user**, on the transaction itself. A new or yearly plan has too few
  charges to show a pace. The choice counts for the merchant; when some of its charges already have another pace, it is
  for the rest of them.
- **An instalment plan is followed by its number and month, not by its amount**, because the first
  payment often differs. A plan that is overdue in the account's own statements is dropped.
- **A split payment counts through its parts**, one row each in the view `entries`. An applied transfer wins
  over a split, and the transaction's own category waits unchanged under it. The CSV export has one line per
  part, marked "1 of 2".
- **Cash counts as spending when it is spent, not when it is taken out.** From the day the cash account
  starts, each ATM withdrawal or cash deposit gets a matching row there, paired as an own transfer. Saying
  "Not my own transfer" puts the withdrawal back into spending for good. "Check balance" adds the difference
  between what the user has and what the app expects, so nobody has to type every purchase. Moving
  withdrawals cannot be stopped while the cash account has entries from its start on: the withdrawals would
  count as spending next to the entries. Deleting the cash account stops it.
- **An entry typed into an account with statements is provisional.** It can only be dated after the last
  statement, because everything before is complete. When the next one arrives, the row with the same amount
  up to 3 days away (5 for a card, which posts later) takes its place. It stays the same transaction, so the
  category, note, split and transfer stay, and the bank's date, text and amount win.
- **Only a clear match is made without asking**: when every other choice would be the same shop and the same
  entry. An entry that a balanced statement does not show was wrong, or is in there with another amount. The
  user points at the row or deletes it. Keeping it would count money that never moved, and the balance would not
  show that, because it starts again from each closing balance. An entry of the last days may wait for the
  next statement, and so may any entry when the statement did not add up.
- **Undoing an import also removes the typed entries it replaced.** They are statement rows by then. The
  dialog says so.
- **Subscriptions, trends, "What changed" and the start of the forecast ignore typed entries when they ask how far the
  statements go.** Otherwise one coffee typed today would make every subscription look ended and an empty month
  look complete. The chosen period does reach them, so they are seen. The balance has them, and says how many.
  An entry that waits for the next statement is added to the closing balance, which does not have it.
- **The forecast has typed entries on their own day.** Since the last statement they stand for the usual day-to-day
  spending of those days, so a coffee does not count twice and a laptop still lowers the balance.
- **"Check balance" adds the difference as one entry only in accounts without statements.** Elsewhere it shows the
  difference: a lump sum matches no row, so it would count next to the payments it stands for. Gold,
  property and loans get a new balance instead, because their worth changes without payments.
- **Trends cover 12 months up to the newest transaction of the chosen accounts.** A month without data at
  its start or end is partial: drawn lighter and left out of the average and the trend. The trend compares the
  last 3 full months with the 3 before: rising or falling at 15% and at least Rp100.000 a month, otherwise
  steady. When only one month makes the difference, such as a holiday, it says so instead.
  Under 6 full months there is no trend.
- **Every month is measured against the budgets of today.** Budgets keep no history, so an earlier month on the
  Budgets tab answers "would I have stayed within it". How far a month is comes from the newest transaction and
  not from today, because statements arrive late.
- **What changed compares the latest full month with the average of up to three before it.** A category is
  named when it moved by 15% and at least Rp100.000, the same bar as a trend, or when it passed its budget.
  While an account's statements stop before the month ends, nothing is said to cost less: it may only be missing.
- **A rise names the merchant where most of it was spent.** It comes from the same flow as the category, so
  refunds, own transfers and split parts count the same way.
- **A savings goal is the balance of one account, and an account has one goal.** Dividing an account over
  several goals would need rules the user has to remember, and money could count twice.
- **A goal is judged by the pace of its account, not by the 90-day forecast.** Most goals are further away than
  90 days, and the forecast is for all cash together. The pace is the average change of the balance over at most
  6 full months, counted from the latest known balance. Gold, property or a deposit has no transactions, so there
  it is measured between two known balances and over the real time between them, never between month ends.
- **The demo is what a new user sees first**, so its statements add up and nearly everything has a category. Two
  names and two possible transfers are left to try.
- **"Minimum only" pays the minimum of each month, which shrinks with the balance.** A fixed minimum made it look
  cheaper and faster than it is. The other two plans keep paying today's minimums, so they save something without extra money too.
- **Interest rates and minimum payments are typed by the user.** The importers do not read them, and
  the debt plans are not shown until they are there.
- **A payment linked to a loan is not a transfer, and does not lower the loan.** It stays a debt payment in every
  total. Part of it is interest that no statement of the bank shows, so lowering the balance would be a guess. Debt
  payoff lists what was paid and asks for a new balance when payments came after the last one.
- **The loan is saved next to the category it was chosen with**, for one transaction or for its merchant, and goes when
  that category goes. Of a split payment only the parts in a debt category count, so interest can be kept apart. Money
  in from the lender is not a payment, unless it is a refund.

## Technique

- **Node 26, its built-in SQLite and plain `node:http`; React and Vite for the pages.** Few packages
  means few updates and little that can leak. It has to fit a small ARM64 server.
- **Own categories have ids `own_` + 8 hex characters**, because ids appear in addresses and flow keys
  (`a:1>c:<id>`). Built-in ones can be renamed or hidden, never removed: the merchant rules use them. A kind is
  fixed once anything uses the category. Removing a used one moves everything to another category of the
  same kind in one transaction; if both have a budget, the other one's stays.
- **Rules for merchants and categories are written in code**, from general knowledge of Indonesian
  merchants. They are fast, the same every time, and need no AI. The user's corrections win, and
  follow a merchant when new rules give it another key. A word with two meanings, such as "dana"
  (a wallet, and the word for money) or "fee", needs more wording around it before a rule uses it.
- **An import or a rename gives one shop one name** (`server/logic/names.ts`), in code, because the app makes no outside requests. A
  branch gets the name the user shortened another branch to, when that name has two words or more. A cut-off name
  gets the full one when two whole words stand before the cut, only one shop fits and the cut word has no digit.
  When in doubt it stays as printed. Only the name shown changes, never the key, a name the user gave, or the name
  of a person.
- **`@napi-rs/canvas` is a dependency of its own**, because scans cannot be read without it. `pdfjs-dist`
  only brings it along as an optional package.
- **Buttons, boxes, toggles and folds come from `web/src/controls.tsx`.** A control does not take its
  size or font from the text around it: there is one height (38 px, 40 px on a phone), a smaller one for
  actions inside a row, and three corner sizes, all as tokens in `styles.css`. Rp and % stand inside the
  box. Check boxes and radio buttons stay the browser's own, so they work in every browser and contrast mode.
- **A list is always the last thing on its page, tab or panel, and loads while it is read.** What sits
  below a list is easily missed. So a page with several lists has tabs, forms and tables behind charts
  open in a dialog or side panel, and explanations are behind "How this works". Transactions and the side
  panel of the diagram come from the server 100 at a time, because they grow every month. The other lists
  are small enough to read at once and are put on screen 40 at a time. The Overview is the exception: its
  short lists have a fixed length and each leads to its own page.
- **Every category has one hue, everywhere.** The same colour marks it in the flow diagram, its bars, its
  dot in a list and its icon, so the eye can follow it from page to page. Only the hue differs; lightness and
  strength are shared and set per theme. With this many categories some hues are close, so a name or an icon
  always stands next to a colour, and red and amber text stay reserved for warnings.
- **One dark green panel a page holds the number that answers its question**, with something live in it: a
  chart, a strip or a slider. Everything else is neutral, so the number is found first.
- **Marks in front of names are drawn here.** Known brands get their letters in their own colour, not their
  logo: fetching logos would tell someone else where the user shops, and shipping them is up to their owners.
- **Amounts can be hidden with one button.** Every amount goes through `web/src/money.ts`, which a test checks,
  so charts, labels and the text of a statement follow too. What the user types in a box stays readable.
- **Search (⌘K) asks the own server only, and a merchant's name stays out of the address**, because browsers
  keep and may sync addresses, and a merchant can be a person.
- **Averages and trends are shown to the nearest Rp1.000.** What is usual is not known to the rupiah. Amounts
  from a statement are always exact.
- **Money in and out above the list of transactions leaves own transfers out** and names them apart. It adds
  up the rows, so a refund is money in there, while the Overview takes it off the spending. One statement is shown with everything in it, because it has to add up as the bank printed it.
- **Income and Expenses are pages of their own** (`pages/in-out.tsx`), each with one list and the totals of the
  server above it. Expenses names both what was paid and what counts as spending, because refunds, loan payments
  and money set aside make them differ. A refund is listed under Income but not counted as earned. Transactions
  stays for everything together, names that need a category, and transfers.
- **A category and "own transfer" are chosen in the row and saved at once.** It took a side panel and a Save button
  before. A choice counts for the whole merchant, as it did there, unless that transaction already had its own.
  The message says what it covers, and offers the other scope and Undo. When one answer settles other
  transactions too, it says how many.
- **The headings of the list sort it, on the server**, because only the first rows are in the page. Amounts go by
  size, not by sign: the largest payment comes first, also between money in and out. A narrow screen has no
  headings, so a list of orders stands above the rows.
- **Undo restores a copy of what was there** (`server/routes/choose.ts`), because a row does not tell what the
  merchant, the loan or a refused transfer was before. The last 20 copies are in memory only.
