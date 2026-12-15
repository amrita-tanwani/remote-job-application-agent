# Deploying Relay: Vercel (frontend) + Railway (backend)

```
Browser / extension ──HTTPS──► Vercel: Next.js frontend (cookies, /api/proxy, /api/ext)
                                 │  sends X-Relay-Proxy: <PROXY_SECRET>
                                 ▼
                               Railway: FastAPI backend (one instance)
                                 └─ volume at /data: SQLite, checkpoints, vector store, resumes
```

Browsers and the extension only ever talk to Vercel. The Railway URL is
public, but the backend refuses every request without the shared secret
(health checks excepted), so only your Vercel frontend can use it.

## Costs

| Service | Plan | Cost |
|---|---|---|
| Vercel | Hobby | Free, **personal / non-commercial use only**. Charging users means the Pro plan. |
| Railway | 30-day trial ($5 credit), then Hobby | **$5/month** (includes $5 of usage, enough for one small service + volume) |
| DeepInfra | Pay per use | What you pay today |

## 1. Before you start

1. Push the repository to GitHub (a private repo is fine). `.env` files and
   local databases are git-ignored: check `git status` shows none of them.
2. Generate three secrets on your computer (keep them in a password manager):

   ```powershell
   cd backend
   uv run python -c "import secrets; print('JWT_SECRET_KEY=' + secrets.token_urlsafe(48))"
   uv run python -c "import secrets; print('PROXY_SECRET=' + secrets.token_urlsafe(48))"
   uv run python -c "from cryptography.fernet import Fernet; print('SECRETS_ENCRYPTION_KEY=' + Fernet.generate_key().decode())"
   ```

   - `SECRETS_ENCRYPTION_KEY` encrypts saved mail passwords and personal
     answers. **Back it up.** If it's lost or changed, those can't be read.
   - Use new values for production, not the ones in your local `.env`.

## 2. Backend on Railway

1. railway.com → **New Project** → **Deploy from GitHub repo** → pick the repo.
2. Open the service → **Settings**:
   - **Root Directory**: `/backend`
   - **Config file path** (Config-as-code): `/backend/railway.json`
     (Railway doesn't look inside the root directory for it on its own.)
   - Leave **Serverless / App Sleeping off**: job searches run in the
     background for minutes.
3. **Add a volume** (right-click the service → Attach volume, or Settings →
   Volumes) with mount path **`/data`**. Everything the backend stores goes there.
4. **Variables**:

   | Name | Value |
   |---|---|
   | `API_KEY` | your DeepInfra API key |
   | `JWT_SECRET_KEY` | from step 1 |
   | `SECRETS_ENCRYPTION_KEY` | from step 1 |
   | `PROXY_SECRET` | from step 1 |
   | `CORS_ORIGINS` | `https://<your-app>.vercel.app` (fill in after step 3 below) |

   Optional: `MODEL_NAME`, `GREENHOUSE_BOARDS`, `LEVER_SITES`, `DEFAULT_CANDIDATE_COUNTRY`
   (see `backend/core/config.py`). Database and file paths are already set in the Dockerfile.
5. **Settings → Networking → Generate Domain**. You get
   `https://<something>.up.railway.app`.
6. Deploy. The first build takes a few minutes (it downloads the embedding
   model into the image). Migrations run automatically on every start.
7. Check it: `https://<something>.up.railway.app/api/v1/health` shows
   `"healthy"`, and `https://<something>.up.railway.app/docs` shows
   *"This API is only reachable through the Relay app"* (the secret works).

## 3. Frontend on Vercel

1. vercel.com → **Add New → Project** → import the repo.
2. **Root Directory**: `frontend`. Framework: Next.js (detected).
3. **Environment Variables** (Production):

   | Name | Value |
   |---|---|
   | `BACKEND_URL` | `https://<something>.up.railway.app` (no trailing slash) |
   | `BACKEND_PROXY_SECRET` | the same value as Railway's `PROXY_SECRET` |
   | `TRUSTED_PROXY_COUNT` | `1` |
   | `COOKIE_SECURE` | `true` |

   Leave `NEXT_PUBLIC_ALLOW_INDEXING` unset while you're in alpha (keeps
   search engines out).
4. Deploy. Copy your domain (`https://<your-app>.vercel.app`, or a custom
   domain added under Settings → Domains).
5. Back in Railway, set `CORS_ORIGINS` to that domain.

## 4. Check everything works

1. Open the Vercel URL: the footer status line shows the service as operational.
2. Register, upload a resume (PDF or DOCX, up to 4 MB), start a job search.
3. Approve an application and open it from the app.

## 5. Connect the extension

1. Reload the extension in `chrome://extensions`.
2. In its popup, set the Relay address to your Vercel URL
   (`https://<your-app>.vercel.app`) and pair with a new code from
   Settings → Browser extension.

## 6. Email sending: Connect Gmail (Google OAuth)

Railway blocks outgoing SMTP (ports 25, 465, 587) on the Trial and Hobby
plans, so Gmail/Outlook/SMTP accounts fail there with "Couldn't connect to
the mail server". "Connect Gmail" sends through the Gmail API over HTTPS
instead, which works on any plan. Without these variables the app offers
SMTP only.

1. console.cloud.google.com → create (or pick) a project.
2. **APIs & Services → Library** → enable the **Gmail API**.
3. **Google Auth Platform** (OAuth consent screen):
   - **Branding**: app name, support email, your Vercel domain as an
     authorized domain.
   - **Audience**: User type **External**. Then **Publish app** so it is
     *In production*. While it stays in *Testing*, only listed test users
     can connect and Google expires their access after 7 days.
   - **Data Access**: add the scopes `openid`, `.../auth/userinfo.email`
     and `.../auth/gmail.send`.
4. **Clients → Create client** → type **Web application**, authorized
   redirect URI: `https://<your-app>.vercel.app/api/mail/google/callback`
   (your real frontend domain; it must match exactly).
5. In Railway, add the variables and redeploy:

   | Name | Value |
   |---|---|
   | `GOOGLE_OAUTH_CLIENT_ID` | the client ID |
   | `GOOGLE_OAUTH_CLIENT_SECRET` | the client secret |
   | `GOOGLE_OAUTH_REDIRECT_URI` | the same redirect URI as in step 4 |

6. Settings → Email sending → **Connect Gmail**.

`gmail.send` is a *sensitive* scope. Until Google verifies the app (submit
it from **Verification Center**), users see an "unverified app" warning and
at most 100 users can connect. Relay stores only an encrypted refresh token
(with `SECRETS_ENCRYPTION_KEY`) and can send but not read mail. Removing the
account in Settings revokes the access at Google.

## Things to know

- **Applying by email needs outgoing SMTP, which Railway blocks on the
  Trial and Hobby plans** (ports 25, 465, 587, 2525). Users then see
  "Couldn't connect to the mail server …" when they test or send. Either
  upgrade the workspace to Railway Pro, or send through an email service's
  HTTPS API instead of SMTP. Applying through the extension is unaffected.

- **Production starts with an empty database.** Your local data stays on
  your computer (its resume paths are Windows-style and won't work on
  Linux anyway). Create your account again on the live site.
- **One backend instance only.** SQLite, rate limits and background runs
  live in one process: don't add replicas.
- **Backups:** Railway's volume backups (if your plan has them), or
  periodically download `/data` (e.g. `railway ssh`, then copy the files).
  Deleting the volume deletes all user data.
- **Redeploys** stop the backend for a minute (a volume can't be shared by
  two instances). A job search running at that moment is marked failed and
  can be started again.
- **Uploads go through Vercel**, which refuses requests over 4.5 MB: resumes
  are limited to 4 MB for that reason.
- **Preview deployments** on Vercel only work if you also add the
  variables to the Preview environment.
- **Changing `PROXY_SECRET`**: update it on Railway and Vercel together,
  then redeploy both.
