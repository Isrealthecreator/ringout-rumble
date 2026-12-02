# Free hosting: Render (server) + Turso (database) + itch.io (optional)

Everything below has a free plan. You need a GitHub account, and you do not need a domain name.
Your game will live at an address like `https://ringout-rumble.onrender.com`.

Why two services: Render's free server forgets its files whenever it restarts, so accounts and ranks are kept in a free
online database (Turso) instead. Without it, players would lose their accounts every time the server sleeps.

## 1. Put the files on GitHub
1. Sign up at github.com and press **New repository**. Name it `ringout-rumble`, keep it **Public** or Private, create it.
2. Unzip `rumble-site.zip` on your computer.
3. In the new repository press **Add file > Upload files**, drag in everything from the unzipped folder (including the
   `public` folder) and press **Commit changes**.

## 2. Make the database (Turso)
1. Sign up at turso.tech (GitHub login works) and create a database called `ringout`.
2. On the database page copy its **URL**. It starts with `libsql://`.
3. Create a **token** for it (read and write access) and copy it. Keep it secret.

## 3. Make the server (Render)
1. Sign up at render.com with GitHub.
2. Press **New + > Blueprint**, choose your `ringout-rumble` repository, and continue.
3. When asked, paste the database URL into `TURSO_URL` and the token into `TURSO_TOKEN`. Press **Apply**.
4. Wait for the first deploy to finish (a few minutes). Open the address Render shows you. Sign up, and try **Ranked match**
   from two browser windows.

(No Blueprint button? Choose **New + > Web Service**, pick the repo, runtime **Node**, build command `echo ok`, start command
`node server.js`, instance type **Free**, and add the environment variables `NODE_VERSION=22`, `TRUST_PROXY=1`, `TURSO_URL`, `TURSO_TOKEN`.)

## 4. Stop the server from sleeping (optional, free)
Free servers sleep after 15 minutes with no visitors and take about a minute to wake. The game shows "Waking the server…" and
retries by itself. To keep it awake, sign up at uptimerobot.com and add an **HTTP(s) monitor** for
`https://YOUR-APP.onrender.com/health` with a 5 minute interval.

## 5. Put the game on itch.io too (optional)
    python3 make_itch.py https://YOUR-APP.onrender.com
This writes `ringout-rumble-itch.zip`, a copy of the game that already knows your server. Upload it to itch.io as an HTML
project (tick "played in the browser"). Players on itch.io get online play, ranked matches and the same accounts.

## If something goes wrong
- **"Waking the server…" never ends:** open `https://YOUR-APP.onrender.com/health` in a tab. It should say `ok`. Check the Render **Logs** tab.
- **"The database is waking up":** the database URL or token is wrong or missing. Re-copy both into Render's environment settings.
- **Sign-up works but accounts vanish later:** `TURSO_URL` is not set, so the server is using its temporary local file.
