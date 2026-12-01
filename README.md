# Cargo Tracker Agent (Next.js + MongoDB + Portable 1-File HTML)

Automated shipment tracking portal for **Delhivery** and **Bigship** shipments with **MongoDB** persistence, **Next.js** dashboard & APIs (for Vercel), **GitHub Actions** background tracking agent, and a **portable single-file `tracker.html`** that works on any machine.

## Features
- **Login Protection:** Basic ID & Password authentication (`ADMIN_USER` / `ADMIN_PASSWORD`) protecting dashboard, APIs, and `tracker.html`.
- **Excel Upload (`DATA FILE.xlsx`):** Parses `DATA` sheet (`S.NO`, `NAME`, `STATE`, `AMOUNT`, `TRACKING ID`), saves permanently to MongoDB (`cargo_tracker_v2`), and immediately syncs tracking statuses.
- **Automated Tracking Agent:**
  - **Delhivery:** Live tracking via Delhivery unified tracking API.
  - **Bigship:** Authenticated tracking via Bigship portal API (`LR Number` / `AWB` / `Order ID`).
  - **Auto-Sync:** GitHub Actions (`.github/workflows/auto-track.yml`) and Vercel Cron (`vercel.json`) run every 30 minutes and record every status change in shipment `history` + `agent_logs`.
- **Portable 1-File HTML (`tracker.html`):** Copy `tracker.html` to any system and open it in any browser—enter your Vercel URL + ID/Password once and manage everything anywhere.

## Environment Variables (Vercel & `.env.local`)
Set these in **Vercel Project Settings -> Environment Variables** (and `.env.local` for local dev):
- `MONGO_URI` — MongoDB Atlas connection string
- `ADMIN_USER` — Dashboard login ID (default: `admin`)
- `ADMIN_PASSWORD` — Dashboard login password
- `AUTH_SECRET` — Long random string for signing session tokens
- `BIGSHIP_EMAIL` — Bigship portal login email
- `BIGSHIP_PASSWORD` — Bigship portal login password
- `CRON_SECRET` — Secret for scheduled `/api/track` cron calls

## GitHub Actions Secrets
In your GitHub repo **Settings -> Secrets and variables -> Actions**, add:
- `MONGO_URI`
- `BIGSHIP_EMAIL`
- `BIGSHIP_PASSWORD`

## Local Development
```bash
npm install
npm run dev
```
Run the CLI tracking agent manually:
```bash
npm run track
```
