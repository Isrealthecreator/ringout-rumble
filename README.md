# Ringout Rumble: site, accounts, ranks and online play

**No money to spend?** Follow `FREE_HOSTING.md` (Render + Turso + itch.io, all free plans). The rest of this file covers running it yourself.

One small Node server (no npm packages) does everything:

- serves the game at `/`
- accounts: unique username + password (scrypt-hashed), login on any device
- ranks: Elo rating with tiers Bronze, Silver, Gold, Platinum, Diamond, Champion, plus a leaderboard
- online play: **Ranked match** (matchmaking by rating, forfeits count as losses) and **Create / Join room** (friendly, no rating change)
- data: one SQLite file (`data/rumble.db`), or a free hosted Turso database when `TURSO_URL` and `TURSO_TOKEN` are set

## Run it on your computer

Needs Node 22.13 or newer.

    node server.js          # then open http://localhost:8080
    # open it in two browser windows, sign up two users, press "Ranked match" in both

## Put it on a .com (about $5 a month)

Netlify and itch.io cannot run websockets, so the game lives on a small rented server instead.

1. **Buy a domain** (Namecheap, Cloudflare, Porkbun...), for example `ringoutrumble.com`.
2. **Rent a small Linux server** (Hetzner, DigitalOcean, Vultr; 1 GB RAM is plenty). Note its IP address.
3. **Point DNS at it**: add an `A` record for `@` and for `www` with the server's IP address.
4. **Install Docker** on the server: `curl -fsSL https://get.docker.com | sh`
5. **Copy this folder** to the server (`scp -r` or git) and run, inside it:

       DOMAIN=ringoutrumble.com docker compose up -d --build

Caddy fetches the HTTPS certificate itself. Open `https://ringoutrumble.com` and you are live.

**Updating the game:** replace `public/index.html`, then run the same `docker compose up -d --build`.
**Backups:** accounts and ranks are in the `rumble-data` Docker volume (`docker run --rm -v rumble-data:/d -v $PWD:/b alpine cp /d/rumble.db /b/`).
**Hosting without a VPS:** any host that runs a Docker container with a persistent disk and websocket support works (Fly.io, Railway, Render paid disk). Set `DB_PATH` to a path on that disk.

## Settings (environment variables)

| Variable | Meaning |
|---|---|
| `PORT` | listen port (default 8080) |
| `DB_PATH` | SQLite file location (default `data/rumble.db`) |
| `TURSO_URL`, `TURSO_TOKEN` | use a hosted Turso database instead of the local file |
| `SECRET` | login-token signing key; generated and stored in the database if unset |
| `TRUST_PROXY=1` | read the real player IP from the proxy (already set in Docker) |
| `ALLOWED_ORIGINS` | extra websocket origins allowed, comma separated (the site's own address is always allowed) |

## How online matches work

Both browsers run the same deterministic simulation and only exchange button presses (lockstep with a few frames of input delay chosen from your ping). Every two seconds they compare a checksum of the fight; a mismatch ends the match as "out of sync". Both players report the winner to the server and a rating change is applied only when the two reports agree. Leaving a ranked match early counts as a loss.

## Known limits

- Players with a high ping (over about 150 ms) will feel input delay; this is lockstep, not rollback.
- Rate limit: 25 login/sign-up attempts per IP per 10 minutes.
- No password reset (there is no email). Usernames cannot be changed.
- Usernames are not checked for rude words.
