import "dotenv/config";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { assertAuthConfiguration, clearSessionCookie, getSessionRole, requireAdmin, requireAuth, setSessionCookie, verifyAdminCredentials } from "./auth.js";
import { initializeDatabase, pool } from "./db.js";
import { createGuest, deleteGuest, getGuests, updateGuestStatus } from "./guest-store.js";
import type { GuestInput, RsvpStatus } from "./guest-store.js";
import { createEvent, deleteEvent, EventCapacityError, getEvents, getPublicEvents, updateEvent, updateEventStatus } from "./store.js";
import type { EventInput, EventStatus } from "./types.js";
import { attachStripeSession, cancelPendingOrder, completeOrder, expireOrder, findOrderBySession, markOrderRefunded, reserveTickets, TicketSaleError } from "./ticket-store.js";
import { getStripeClient, getStripeWebhookSecret } from "./stripe-client.js";
import type Stripe from "stripe";
import type { TicketOrder } from "./ticket-store.js";

export const app = express();
const distDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const loginWindowMs = 15 * 60 * 1000;
const loginMaxAttempts = 10;
let startupPromise: Promise<void> | null = null;

// Runs the one-time setup (auth config + database schema/seed) lazily so the
// same Express app works both for a long-lived server and a Vercel Function.
export function ensureInitialized(): Promise<void> {
  if (!startupPromise) {
    startupPromise = (async () => {
      assertAuthConfiguration();
      await initializeDatabase();
    })();
    startupPromise.catch(() => {
      startupPromise = null;
    });
  }
  return startupPromise;
}

app.disable("x-powered-by");
app.use((_request, response, next) => {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (process.env.NODE_ENV === "production") {
    response.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

app.use(async (_request, _response, next) => {
  try {
    await ensureInitialized();
    next();
  } catch (error) {
    next(error);
  }
});

app.post("/api/stripe/webhook", express.raw({ type: "application/json" }), async (request, response, next) => {
  const stripe = getStripeClient();
  const webhookSecret = getStripeWebhookSecret();
  const signature = request.header("stripe-signature");
  if (!stripe || !webhookSecret || !signature || !Buffer.isBuffer(request.body)) {
    response.status(503).json({ error: "Stripe webhook is not configured." });
    return;
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(request.body, signature, webhookSecret);
  } catch {
    response.status(400).json({ error: "Invalid Stripe webhook signature." });
    return;
  }

  try {
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const session = event.data.object;
      if (session.payment_status === "paid") await fulfillTicketCheckout(stripe, session);
    } else if (event.type === "checkout.session.expired" || event.type === "checkout.session.async_payment_failed") {
      await expireOrder(event.data.object.id);
    }
    response.json({ received: true });
  } catch (error) {
    next(error);
  }
});

app.use(express.json({ limit: "32kb" }));

app.post("/api/auth/login", (request, response) => {
  const clientKey = request.ip ?? request.socket.remoteAddress ?? "unknown";
  const limit = consumeLoginAttempt(clientKey);
  if (!limit.allowed) {
    response.setHeader("Retry-After", String(limit.retryAfterSeconds));
    response.status(429).json({ error: "Too many sign-in attempts. Please wait a few minutes and try again." });
    return;
  }

  const username = typeof request.body?.username === "string" ? request.body.username : "";
  const password = typeof request.body?.password === "string" ? request.body.password : "";
  if (!verifyAdminCredentials(username, password)) {
    recordLoginFailure(clientKey);
    response.status(401).json({ error: "Incorrect username or password." });
    return;
  }
  clearLoginAttempts(clientKey);
  setSessionCookie(response, "admin");
  response.json({ role: "admin" });
});

app.post("/api/auth/member", (_request, response) => {
  setSessionCookie(response, "member");
  response.json({ role: "member" });
});

app.get("/api/auth/me", (request, response) => {
  response.json({ role: getSessionRole(request) });
});

app.post("/api/auth/logout", (_request, response) => {
  clearSessionCookie(response);
  response.status(204).end();
});

app.get("/api/health", async (_request, response, next) => {
  try {
    await pool.query("SELECT 1");
    response.json({ status: "ok", database: "connected" });
  } catch (error) {
    next(error);
  }
});

app.get("/api/public/events", async (_request, response, next) => {
  try {
    response.json(await getPublicEvents());
  } catch (error) {
    next(error);
  }
});

app.post("/api/tickets/checkout", async (request, response, next) => {
  const stripe = getStripeClient();
  const webhookSecret = getStripeWebhookSecret();
  const appBaseUrl = process.env.APP_BASE_URL;
  if (!stripe || !webhookSecret || !appBaseUrl || !isValidAppBaseUrl(appBaseUrl)) {
    response.status(503).json({ error: "Ticket payments are not configured yet." });
    return;
  }

  const input = validateTicketCheckout(request.body);
  if (!input) {
    response.status(400).json({ error: "Enter your name, a valid email address, and choose 1 to 10 tickets." });
    return;
  }

  let order: TicketOrder;
  try {
    order = await reserveTickets(input.eventId, input.buyerName, input.buyerEmail, input.quantity);
  } catch (error) {
    if (error instanceof TicketSaleError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }
    next(error);
    return;
  }

  let session: Stripe.Checkout.Session | null = null;
  try {
    const baseUrl = appBaseUrl.replace(/\/+$/, "");
    session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer_email: order.buyerEmail,
      client_reference_id: order.id,
      line_items: [{
        quantity: order.quantity,
        price_data: {
          currency: "inr",
          unit_amount: order.unitPricePaise,
          product_data: { name: order.eventName, description: `${order.quantity} ticket(s) for ${order.eventName}` },
        },
      }],
      metadata: { orderId: order.id },
      expires_at: Math.floor(order.expiresAt.getTime() / 1000),
      success_url: `${baseUrl}/tickets?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/tickets?cancelled=1&session_id={CHECKOUT_SESSION_ID}`,
    });
    if (!session.url) throw new Error("Stripe did not return a checkout URL.");
    await attachStripeSession(order.id, session.id);
    response.status(201).json({ url: session.url });
  } catch (error) {
    if (session) {
      try {
        await stripe.checkout.sessions.expire(session.id);
      } catch (expireError) {
        console.error("Could not expire an unlinked Stripe checkout session:", expireError);
      }
    }
    await cancelPendingOrder(order.id);
    next(error);
  }
});

app.get("/api/tickets/session/:sessionId", async (request, response, next) => {
  const sessionId = routeParam(request, "sessionId");
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) {
    response.status(400).json({ error: "Invalid checkout session." });
    return;
  }
  try {
    const order = await findOrderBySession(sessionId);
    if (!order) {
      response.status(404).json({ error: "Ticket order not found." });
      return;
    }
    response.json(order);
  } catch (error) {
    next(error);
  }
});

app.use("/api/events", requireAuth);
app.use("/api/guests", requireAuth);

app.get("/api/events", async (request, response, next) => {
  try {
    const events = await getEvents();
    const query = String(request.query.q ?? "").trim().toLowerCase();
    const status = String(request.query.status ?? "all");
    const filteredEvents = events.filter((event) => {
      const matchesQuery =
        !query ||
        [event.name, event.location, event.category, event.host]
          .some((value) => value.toLowerCase().includes(query));
      const matchesStatus = status === "all" || event.status === status;
      return matchesQuery && matchesStatus;
    });

    response.json(filteredEvents);
  } catch (error) {
    next(error);
  }
});

app.post("/api/events", requireAdmin, async (request, response, next) => {
  try {
    const input = validateEvent(request.body);
    if (!input) {
      response.status(400).json({ error: "Add an event name, date, location, capacity, and a valid ticket price." });
      return;
    }

    const event = await createEvent(input);
    response.status(201).json(event);
  } catch (error) {
    next(error);
  }
});

app.put("/api/events/:id", requireAdmin, async (request, response, next) => {
  try {
    const input = validateEvent(request.body);
    if (!input) {
      response.status(400).json({ error: "Add an event name, date, location, capacity, and a valid ticket price." });
      return;
    }

    const event = await updateEvent(routeId(request), input);
    if (!event) {
      response.status(404).json({ error: "That event could not be found." });
      return;
    }

    response.json(event);
  } catch (error) {
    if (error instanceof EventCapacityError) {
      response.status(409).json({ error: error.message });
      return;
    }
    next(error);
  }
});

app.patch("/api/events/:id", requireAdmin, async (request, response, next) => {
  try {
    const status = request.body?.status;
    if (!isEventStatus(status)) {
      response.status(400).json({ error: "Choose a valid event status." });
      return;
    }

    const event = await updateEventStatus(routeId(request), status);
    if (!event) {
      response.status(404).json({ error: "That event could not be found." });
      return;
    }

    response.json(event);
  } catch (error) {
    next(error);
  }
});

app.delete("/api/events/:id", requireAdmin, async (request, response, next) => {
  try {
    const removed = await deleteEvent(routeId(request));
    if (removed === "missing") {
      response.status(404).json({ error: "That event could not be found." });
      return;
    }
    if (removed === "ticket-sales") {
      response.status(409).json({ error: "This event has active or paid ticket orders and can't be deleted." });
      return;
    }

    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.get("/api/guests", async (request, response, next) => {
  try {
    response.json(await getGuests(getSessionRole(request) === "admin"));
  } catch (error) {
    next(error);
  }
});

app.post("/api/guests", requireAdmin, async (request, response, next) => {
  try {
    const input = validateGuest(request.body);
    if (!input) {
      response.status(400).json({ error: "Enter a guest name, a valid email address, and select an event." });
      return;
    }

    const events = await getEvents();
    if (!events.some((event) => event.id === input.eventId)) {
      response.status(400).json({ error: "Choose an event that still exists." });
      return;
    }

    const guests = await getGuests();
    if (guests.some((guest) => guest.email.toLowerCase() === input.email.toLowerCase() && guest.eventId === input.eventId)) {
      response.status(409).json({ error: "This guest is already on the invite list for that event." });
      return;
    }

    try {
      response.status(201).json(await createGuest(input));
    } catch (error) {
      if (isUniqueViolation(error)) {
        response.status(409).json({ error: "This guest is already on the invite list for that event." });
        return;
      }
      throw error;
    }
  } catch (error) {
    next(error);
  }
});

app.patch("/api/guests/:id", requireAdmin, async (request, response, next) => {
  try {
    const statuses: RsvpStatus[] = ["Going", "Invited", "Maybe", "Declined"];
    const status = request.body && typeof request.body.status === "string" ? request.body.status : "";
    if (!statuses.includes(status as RsvpStatus)) {
      response.status(400).json({ error: "Choose a valid RSVP status." });
      return;
    }

    const guest = await updateGuestStatus(routeId(request), status as RsvpStatus);
    if (!guest) {
      response.status(404).json({ error: "That guest could not be found." });
      return;
    }

    response.json(guest);
  } catch (error) {
    next(error);
  }
});

app.delete("/api/guests/:id", requireAdmin, async (request, response, next) => {
  try {
    if (!await deleteGuest(routeId(request))) {
      response.status(404).json({ error: "That guest could not be found." });
      return;
    }

    response.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.use("/api", (_request, response) => {
  response.status(404).json({ error: "That API route does not exist." });
});

if (!process.env.VERCEL && existsSync(distDirectory)) {
  app.use(express.static(distDirectory));
  app.use((request, response, next) => {
    if ((request.method !== "GET" && request.method !== "HEAD") || !request.accepts("html")) {
      next();
      return;
    }
    response.sendFile(path.join(distDirectory, "index.html"), (error) => {
      if (error) next(error);
    });
  });
}

app.use((error: unknown, _request: express.Request, response: express.Response, _next: express.NextFunction) => {
  console.error("API request failed:", error);
  response.status(500).json({ error: "Something went wrong. Please try again." });
});

function consumeLoginAttempt(key: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.delete(key);
    return { allowed: true, retryAfterSeconds: 0 };
  }
  if (entry.count >= loginMaxAttempts) {
    return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

function recordLoginFailure(key: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    loginAttempts.set(key, { count: 1, resetAt: now + loginWindowMs });
  } else {
    entry.count += 1;
  }
  if (loginAttempts.size > 5000) {
    for (const [attemptKey, attempt] of loginAttempts) {
      if (attempt.resetAt <= now) loginAttempts.delete(attemptKey);
    }
  }
}

function clearLoginAttempts(key: string): void {
  loginAttempts.delete(key);
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "23505";
}

function routeId(request: express.Request): string {
  const id = request.params.id;
  return Array.isArray(id) ? id[0] ?? "" : id;
}

function routeParam(request: express.Request, name: string): string {
  const value = request.params[name];
  return Array.isArray(value) ? value[0] ?? "" : value;
}

function isValidAppBaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function validateTicketCheckout(value: unknown): {
  eventId: string;
  buyerName: string;
  buyerEmail: string;
  quantity: number;
} | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Record<string, unknown>;
  const eventId = typeof candidate.eventId === "string" ? candidate.eventId.trim() : "";
  const buyerName = typeof candidate.buyerName === "string" ? candidate.buyerName.trim() : "";
  const buyerEmail = typeof candidate.buyerEmail === "string" ? candidate.buyerEmail.trim().toLowerCase() : "";
  const quantity = Number(candidate.quantity);
  if (!eventId || eventId.length > 100 || !buyerName || buyerName.length > 80) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(buyerEmail) || buyerEmail.length > 254) return null;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) return null;
  return { eventId, buyerName, buyerEmail, quantity };
}

async function fulfillTicketCheckout(stripe: Stripe, session: Stripe.Checkout.Session): Promise<void> {
  const orderId = session.metadata?.orderId;
  const paymentIntentId = typeof session.payment_intent === "string"
    ? session.payment_intent
    : session.payment_intent?.id ?? null;
  if (!orderId || !paymentIntentId) throw new Error("Paid Stripe checkout is missing its order or payment reference.");

  const outcome = await completeOrder(orderId, session.id, paymentIntentId);
  if (outcome !== "refund") return;
  await stripe.refunds.create(
    { payment_intent: paymentIntentId },
    { idempotencyKey: `ticket-order-refund-${orderId}` },
  );
  await markOrderRefunded(orderId);
}

function validateEvent(value: unknown): EventInput | null {
  if (!value || typeof value !== "object") return null;

  const candidate = value as Record<string, unknown>;
  const name = typeof candidate.name === "string" ? candidate.name.trim() : "";
  const date = typeof candidate.date === "string" ? candidate.date : "";
  const location = typeof candidate.location === "string" ? candidate.location.trim() : "";
  const capacity = Number(candidate.capacity);
  const attendees = Number(candidate.attendees);
  const ticketPrice = candidate.ticketPrice === undefined ? 0 : Number(candidate.ticketPrice);
  const categories = ["Conference", "Workshop", "Social", "Networking", "Celebration"];
  const category = typeof candidate.category === "string" && categories.includes(candidate.category)
    ? candidate.category
    : "Social";
  const status = isEventStatus(candidate.status) ? candidate.status : undefined;

  if (!name || name.length > 100 || !location || location.length > 120) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T12:00:00`))) return null;
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000) return null;
  if (!Number.isInteger(attendees) || attendees < 0 || attendees > capacity) return null;
  const ticketPricePaise = Math.round(ticketPrice * 100);
  if (!Number.isFinite(ticketPrice) || ticketPrice < 0 || (ticketPrice > 0 && ticketPrice < 0.5) || ticketPrice > 9999999.99) return null;
  if (Math.abs(ticketPrice * 100 - ticketPricePaise) > 0.000001) return null;

  const host = typeof candidate.host === "string" && candidate.host.trim()
    ? candidate.host.trim().slice(0, 60)
    : "Gatherer team";

  return { name, date, location, capacity, attendees, category, host, ticketPrice, status };
}

function isEventStatus(value: unknown): value is EventStatus {
  return value === "Upcoming" || value === "Planning" || value === "Completed";
}

function validateGuest(value: unknown): GuestInput | null {
  if (!value || typeof value !== "object") return null;

  const candidate = value as Record<string, unknown>;
  const name = typeof candidate.name === "string" ? candidate.name.trim() : "";
  const email = typeof candidate.email === "string" ? candidate.email.trim().toLowerCase() : "";
  const eventId = typeof candidate.eventId === "string" ? candidate.eventId : "";
  if (!name || name.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !eventId) return null;

  return { name, email, eventId, status: "Invited" };
}
