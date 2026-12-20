# Running it on a small server

**Not done.** Nothing has been installed or copied to a server, and these steps and the
[service file](../deploy/money-dashboard.service) have not been tried on one. They are for a small
ARM64 server with Debian or Ubuntu that is already in your Tailscale network.

Think about it first: your bank data would then be on that server's disk, readable by its
administrator and by whoever hosts it. On your own computer it is not.

## How it fits together

The app listens on `127.0.0.1:4870` of the server only. Tailscale Serve, on the same server, accepts
HTTPS on port 4870 from devices in your tailnet and passes it on. No port is opened to the internet.

The app gets a port of its own, because other apps on the server may already use the normal HTTPS
port, 443. Never leave out `--https=4870` in the commands below: without it, Tailscale Serve replaces
the app that is at the main address now.

Never use `tailscale funnel` for this app. Funnel publishes it to everyone.

## 1. Prepare the server

Install Node.js 26 for Linux ARM64 from <https://nodejs.org/en/download>, and compare the file's
checksum with the published one. The service file expects `/usr/local/bin/node`.

```sh
node --version    # v26 or newer
node -p process.arch    # arm64
sudo apt-get install --no-install-recommends tesseract-ocr    # only to read scans
sudo useradd --system --home-dir /var/lib/money-dashboard --shell /usr/sbin/nologin money
sudo install -d -m 700 -o money -g money /var/lib/money-dashboard
sudo install -d -m 755 /opt/money-dashboard
```

## 2. Copy the program, and nothing else

Build on your own computer, so the server needs no build tools and little memory. The list below names
what to copy. Do not replace it with the whole folder: that would take `RekKoran/` along.

```sh
npm ci && npm test && npm run build
rsync -rtv --delete --relative package.json package-lock.json dist server shared deploy SERVER:money-dashboard/
```

Then on the server:

```sh
cd ~/money-dashboard && ls -A    # only the names above, and later node_modules
npm ci --omit=dev
sudo rsync -rlt --delete --chown=root:root --chmod=D755,F644 ~/money-dashboard/ /opt/money-dashboard/
```

`npm ci` has to run on the server: one package has a part that differs per processor. The program
belongs to root, so the app cannot change itself.

## 3. Choose the password on the server

Do this before anything can reach the app:

```sh
cd /opt/money-dashboard
sudo -u money env MONEY_DATA_DIR=/var/lib/money-dashboard node server/password-cli.ts
```

This is what `npm run password` runs. It is called directly because `npm` would write its own files
into the data folder.

## 4. Start the service

Use the server's full name in your tailnet, as `tailscale status --peers=false --json` shows it
under `DNSName`, without the dot at the end. Keep `:4870` after it.

```sh
echo 'MONEY_PUBLIC_HOST=<name>.<tailnet>.ts.net:4870' | sudo tee /etc/money-dashboard.env
sudo install -m 644 deploy/money-dashboard.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now money-dashboard
systemctl status money-dashboard
sudo ss -ltnp | grep 4870    # must show 127.0.0.1:4870 only
systemd-analyze security money-dashboard
```

## 5. Open it to your own devices

Look at what is there first. If port 4870 is already in the list, stop and choose another port for
`--https` here, in `MONEY_PUBLIC_HOST` and under Removal.

```sh
tailscale serve status    # keep this output to compare
sudo tailscale serve --bg --https=4870 http://127.0.0.1:4870
tailscale serve status    # the old entries are unchanged, and :4870 is new and says "tailnet only"
```

The first time, Tailscale may ask you to turn on HTTPS certificates. That writes the server's name in
a public certificate log, so do not use a telling name. Limit who can reach the server in your
tailnet's access rules if other people use the tailnet.

Open `https://<name>.<tailnet>.ts.net:4870`. From a device outside the tailnet it must not open.

Browsers share cookies between all ports of one server name. The other apps at this name therefore
receive this app's sign-in cookie, so only run apps there that you trust.

## 6. Your data

Start empty and import statements there, or move what you have. Moving is your decision; nothing does
it for you. Use a backup downloaded in **Settings & data**, not the live file:

```sh
scp money-backup-real-DATE.db SERVER:
# on the server
sudo systemctl stop money-dashboard
sudo rm -f /var/lib/money-dashboard/real.db-wal /var/lib/money-dashboard/real.db-shm
sudo install -m 600 -o money -g money money-backup-real-DATE.db /var/lib/money-dashboard/real.db
rm money-backup-real-DATE.db
sudo systemctl start money-dashboard
```

This replaces whatever was in the app on the server. The two copies do not follow each other
afterwards, so use one of them.

## Updates

Download a backup first. Repeat step 2, then `sudo systemctl restart money-dashboard`. Everyone has to
sign in again. Keep Node, Tailscale and the system up to date as well.

## Backups

Download a backup in **Settings & data** now and then and keep it on another, encrypted disk. A backup
on the same server does not help when the server is lost. If the host makes disk snapshots, those
contain your data too.

## When something is wrong

`journalctl -u money-dashboard` shows start-up messages and the kind of any error, without statement
content.

- "Unknown host." (error 421): `MONEY_PUBLIC_HOST` is not exactly the name and port in the address bar.
- The service stops at once with `SIGSYS` or `EPERM`: the system call filter is too strict for this
  Node version. Remove the `SystemCallFilter` lines and report it.
- Reading a large scan ends in an error and the journal shows "oom-kill": raise `MemoryHigh` and `MemoryMax`.
- Scans say they could not be read although Tesseract is installed: pictures of pages are drawn by
  `@napi-rs/canvas`. The part of it that fits the processor is an optional package, so install without
  `--omit=optional`.

## Removal

Turn off port 4870 only. `tailscale serve reset` or `--https=443 off` would also take down other apps.

```sh
sudo tailscale serve --https=4870 off
sudo systemctl disable --now money-dashboard
sudo rm /etc/systemd/system/money-dashboard.service /etc/money-dashboard.env
sudo rm -r /opt/money-dashboard ~/money-dashboard
sudo rm -r /var/lib/money-dashboard    # deletes your data on the server
sudo userdel money
sudo systemctl daemon-reload
```

Deleted files can remain in the host's snapshots. Delete those there.
