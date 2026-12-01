# Gathering Club

Gathering Club is a React event-management dashboard with an Express API for managing events, guests, RSVPs, and INR ticket sales. Visitors can browse events at `/tickets` and pay through Stripe Checkout. Events with active or paid ticket orders are protected from deletion.

## Get started

```bash
npm install
npm run dev
```

Before starting the app, create a Neon PostgreSQL project, copy `.env.example` to `.env`, and fill in the values:

- `DATABASE_URL` — the pooled connection string from the Neon dashboard.
- `ADMIN_USERNAME` and `ADMIN_PASSWORD` — credentials used on the admin login page. Set a strong, unique password.
- `SESSION_SECRET` — a random secret of at least 32 characters used to sign login sessions.
- `APP_BASE_URL` — the frontend URL Stripe redirects to after checkout (`http://localhost:5173` locally).
- `STRIPE_SECRET_KEY` — your Stripe test secret key while testing.
- `STRIPE_WEBHOOK_SECRET` — the signing secret for the webhook forwarding to `/api/stripe/webhook`.

Generate a session secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. For local Stripe webhooks, run `stripe listen --forward-to localhost:3002/api/stripe/webhook` with the Stripe CLI, then place the printed `whsec_...` value in `STRIPE_WEBHOOK_SECRET`. Keep `.env` private; it is excluded from Git. The server creates the database tables on startup, imports existing JSON data once when the database has no events, and otherwise inserts sample data into an empty database.

Open [http://localhost:5173](http://localhost:5173). Vite serves the React app and proxies `/api` requests to the Express server on port `3002`.

## Scripts

- `npm run dev` — start the API and frontend together.
- `npm run build` — type-check the project and create a production frontend build in `dist/`.
- `npm start` — start the API server. When a production build exists in `dist/`, the server also hosts the frontend and serves SPA routes such as `/tickets`, so no separate static host is required.

The API listens on port `3002` by default; set `PORT` to use a different port. Update the Vite proxy in `vite.config.ts` to match when changing the API port for local development. Guest endpoints are `GET`/`POST /api/guests`, `PATCH /api/guests/:id` (RSVP status), and `DELETE /api/guests/:id`.

## Deploy on Vercel (full app)

The whole app can run on Vercel: Vite builds the frontend to `dist/`, and `api/index.ts` runs the Express API as a single Vercel Function. `vercel.json` sends `/api/*` to that function and lets every other route fall back to the SPA.

1. Import the repository at [vercel.com/new](https://vercel.com/new). Vercel detects Vite; keep build command `npm run build` and output directory `dist`.
2. Add these environment variables in **Project Settings → Environment Variables** (never commit `.env`):
   - `DATABASE_URL`
   - `ADMIN_USERNAME`
   - `ADMIN_PASSWORD`
   - `SESSION_SECRET` (at least 32 random characters)
   - `APP_BASE_URL` — your deployed URL, e.g. `https://your-app.vercel.app`
   - `STRIPE_SECRET_KEY`
   - `STRIPE_WEBHOOK_SECRET`
   - `NODE_ENV=production`
3. Deploy. The frontend and API share one domain, so signed session cookies and `/api` calls work without extra CORS setup.
4. Point the Stripe webhook at `https://your-app.vercel.app/api/stripe/webhook`.

The database tables are created on the first API request. Render still works as described above using `npm run build` and `npm start`; the same environment variables apply.

## Troubleshooting database connectivity

Some ISPs and routers refuse DNS queries for `neon.tech`. If the API exits with `getaddrinfo ENOTFOUND`, set `DNS_FALLBACK_SERVERS` (for example `8.8.8.8,1.1.1.1`) and the server will retry the lookup through public DNS automatically. Set it to an empty value to disable the fallback.

## Admin-only changes

Workspace access is controlled by the server login session. Admin users can create, edit, and delete events and guests. Members have read-only access and mutation buttons are disabled; for privacy, member sessions receive the guest list without email addresses.

Admin credentials are validated by the server, and the role cannot be changed through browser settings or client-supplied headers.

## Login

The app opens with a login page. Sign in with `ADMIN_USERNAME` and `ADMIN_PASSWORD` from `.env` for full event and guest management. The **Continue as member** option starts a read-only session.

## Ticket sales

Set a price in INR in an event’s admin form; use `0` to keep ticket sales off. The public ticket shop is available at `/tickets` and from the dashboard’s **Buy tickets** link. Checkout is hosted by Stripe. A verified Stripe webhook—not the browser redirect—confirms payment, records the ticket order, increments attendance, and adds the buyer to the guest list. Pending checkouts hold capacity temporarily; paid ticket orders cannot be deleted with their event.

Use Stripe test keys and test payments during development. For production, set the live Stripe key, configure a webhook endpoint for `checkout.session.completed`, `checkout.session.async_payment_succeeded`, and `checkout.session.expired`, and set `APP_BASE_URL` to the deployed HTTPS frontend. Stripe must support INR payments for your account.

## Data

Event, guest, and ticket-order data is stored in Neon PostgreSQL. Events and guests are relationally linked. The API requires a signed, HTTP-only session cookie for dashboard data; only the configured admin account can make changes. Public visitors can browse events and purchase tickets without dashboard access. Use HTTPS in production and keep database and Stripe credentials private.

## Explore photos

Explore uses locally bundled Unsplash photos in `public/images/`, so the gallery does not depend on Google hotlinks or a third-party image request at runtime. Sources: [gathering](https://images.unsplash.com/photo-1528605248644-14dd04022da1), [creative workshop](https://images.unsplash.com/photo-1513364776144-60967b0f800f), [community](https://images.unsplash.com/photo-1511632765486-a01980e01a18), and [networking](https://images.unsplash.com/photo-1511795409834-ef04bbd61622).

The animated Gathering Club logo uses a locally bundled night-camp gathering photo with animated firework and firelight accents. Photo source: [Unsplash](https://images.unsplash.com/photo-1478131143081-80f7f84ca84d).

The dashboard uses a locally bundled background image supplied for the project, softened behind the interface to preserve readability.
