# Putting Trackr on the internet

This describes one way to host it: [Render](https://render.com), in its Frankfurt (EU) region.
The file `render.yaml` in this repository defines everything. **It has not been run yet**: the first
deployment is the test. The Docker setup in the README is tested in CI and is the safe way to use the
app today.

## Why this host

- EU region, managed PostgreSQL with backups, HTTPS and deploys from GitHub without servers to look after.
- One file creates the three parts: the database, the web app and the daily job.
- It can be left later: the app is a plain Node process and a plain PostgreSQL database.

## Steps

1. Create a Render account and connect it to GitHub with access to the `trackr` repository.
2. Dashboard → New → Blueprint → choose the repository. Render reads `render.yaml`.
3. When asked, fill in `ADMIN_EMAIL`, `ADMIN_PASSWORD` (12 characters or more) and `ADMIN_ORG_NAME`.
   This is your sign-in and the name of your organization.
4. Approve. The first build takes a few minutes. Then open the web service's URL and sign in.

Every push to `main` deploys again. Migrations run before each new version starts.

## What to check on the first deployment

| Risk | What to do if it happens |
| --- | --- |
| The migration step fails with "permission denied to create role" | The database user may not create roles. Create `trackr_app` and `trackr_auth` once by hand in the database shell (`CREATE ROLE trackr_app NOLOGIN; CREATE ROLE trackr_auth NOLOGIN;`) and redeploy |
| The build runs out of memory | Choose the next larger instance for `trackr-web` |
| Sign-in fails with an "invalid origin" error on a custom domain | Set `BETTER_AUTH_URL` on `trackr-web` to the full address, for example `https://app.example.com` |

## Costs

The Blueprint uses the smallest paid sizes. Check Render's pricing page for current prices before approving.

## Before real data goes in

- Turn on two-factor authentication for every owner (Settings).
- Change `ADMIN_PASSWORD` after the first sign-in (Settings → Password); the environment variable is only used to create the account.
- Do not set `DEMO_DATA` on a real deployment.
- Decide who the data processor is and sign their data-processing agreement; the database holds tenants' names.
