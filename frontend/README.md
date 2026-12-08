# Relay — frontend

Next.js (App Router) + Tailwind + shadcn/ui (Base UI) client for the FastAPI
backend in `../backend`.

The product name lives in `lib/brand.ts`; change it there and it updates
everywhere.

## Run locally

Start the backend first (see `../backend/README.md`), then:

```powershell
cd frontend
npm install
copy .env.example .env.local   # BACKEND_URL defaults to http://127.0.0.1:8000
npm run dev
```

Open http://localhost:3000.

## How it talks to the backend

The browser never talks to FastAPI directly and never sees a JWT.

| Path | What it does |
|---|---|
| `POST /api/auth/login`, `/register`, `/logout` | Call the backend and keep the access and refresh tokens in httpOnly cookies |
| `/api/proxy/<path>` | Forwards to `BACKEND_URL/api/v1/<path>` with `Authorization: Bearer`. On a 401 it refreshes the token once and retries. Streams JSON, CSV and server-sent events through. |
| `GET /api/health` | Public readiness check (footer status line) |
| `proxy.ts` | Redirects signed-out visitors away from app pages |

Security details:

* Cookies are `httpOnly`, `SameSite=Lax`, and `Secure` in production.
* State-changing requests must come from the same origin (Origin check).
* The token endpoints of the backend are not reachable through the proxy.
* CSP, HSTS, `X-Frame-Options` and related headers are set in `next.config.ts`.
* Refresh tokens rotate, so parallel requests share one refresh call. This is
  held in memory: run **one** Next.js instance per deployment, or put sticky
  sessions in front of several.

Behind the BFF the backend sees every request coming from the Next.js server.
Set `TRUST_PROXY_HEADERS=true` in the backend `.env` so its rate limits use
the client IP the BFF forwards. Only do this when the backend is not
reachable from the internet directly.

The BFF forwards exactly one address: the one written by the nearest trusted
reverse proxy (`TRUSTED_PROXY_COUNT`, default 1). A client-supplied
`X-Forwarded-For` can't be used to dodge the limits. Run Next.js behind a
proxy that appends the client address (nginx, Caddy, your platform's load
balancer).

If the backend is down, API calls return 503 and the session cookies are
kept; only a refresh the backend rejects signs the user out.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `BACKEND_URL` | `http://127.0.0.1:8000` | FastAPI base URL (server-side only) |
| `COOKIE_SECURE` | `true` in production | Set `false` only to test a production build over plain http |
| `NEXT_PUBLIC_ALLOW_INDEXING` | `false` | Alpha builds are `noindex` with a disallow-all `robots.txt` |
| `TRUSTED_PROXY_COUNT` | `1` | Reverse proxies in front of Next.js; picks the client IP from `X-Forwarded-For`. `0` forwards none |

## Production

```powershell
npm run build
npm start
```

Or with Docker (standalone output):

```powershell
docker build -t relay-frontend .
docker run -p 3000:3000 -e BACKEND_URL=http://backend:8000 relay-frontend
```

Serve it over HTTPS (secure cookies and HSTS assume it).

## Scripts

* `npm run dev`: development server
* `npm run lint`: ESLint (Next.js + React Compiler rules)
* `npm run build`: type-check and production build

## Layout

```
app/(marketing)   landing page
app/(auth)        sign in / create account
app/(app)         signed-in app: overview, matches, approvals, applications,
                  job searches (live progress), audit log, resume, preferences,
                  settings. Each route is page.tsx (metadata) + view.tsx (client)
app/api           auth routes, backend proxy, health check
components/app    app building blocks (sidebar, panels, tags, forms)
components/ui     shadcn/ui components (restyled: sizes, mono buttons)
lib               API client, React Query hooks, types, formatting
```
