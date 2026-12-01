import { readFile } from "node:fs/promises";
import { lookup, Resolver } from "node:dns/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import type { PoolConfig } from "pg";

type EventSeed = {
  id: string;
  name: string;
  date: string;
  location: string;
  category: string;
  status: "Upcoming" | "Planning" | "Completed";
  attendees: number;
  capacity: number;
  host: string;
  ticketPrice?: number;
};
type GuestSeed = {
  id: string;
  name: string;
  email: string;
  eventId: string;
  status: "Going" | "Invited" | "Maybe" | "Declined";
  addedAt: string;
};

const connectionString = process.env.DATABASE_URL;
const dataDirectory = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data");

if (!connectionString) {
  throw new Error("DATABASE_URL is required. Add your Neon connection string to the environment.");
}

export const pool = new Pool({
  ...await resolveDatabaseConnection(connectionString),
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

async function resolveDatabaseConnection(value: string): Promise<PoolConfig> {
  const url = new URL(value);
  const hostname = url.hostname;
  const config: PoolConfig = {
    host: hostname,
    port: url.port ? Number(url.port) : 5432,
    user: decode(url.username),
    password: decode(url.password),
    database: decode(url.pathname.replace(/^\/+/, "")),
    ssl: { rejectUnauthorized: true },
  };

  try {
    await lookup(hostname);
    return config;
  } catch {
    const servers = (process.env.DNS_FALLBACK_SERVERS ?? "8.8.8.8,1.1.1.1")
      .split(",")
      .map((server) => server.trim())
      .filter(Boolean);
    if (!servers.length) return config;

    try {
      const resolver = new Resolver();
      resolver.setServers(servers);
      const addresses = await resolver.resolve4(hostname);
      if (addresses.length) {
        console.warn(`System DNS could not resolve ${hostname}; using ${servers.join(", ")} instead.`);
        return {
          ...config,
          host: addresses[0],
          // Keep the real hostname for TLS SNI and certificate validation when dialing by IP.
          ssl: { rejectUnauthorized: true, servername: hostname },
        };
      }
    } catch (error) {
      console.warn(`Public DNS fallback for ${hostname} failed:`, error instanceof Error ? error.message : error);
    }
    return config;
  }
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function initializeDatabase(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      date DATE NOT NULL,
      location VARCHAR(120) NOT NULL,
      category VARCHAR(40) NOT NULL,
      status VARCHAR(20) NOT NULL CHECK (status IN ('Upcoming', 'Planning', 'Completed')),
      attendees INTEGER NOT NULL CHECK (attendees >= 0),
      capacity INTEGER NOT NULL CHECK (capacity >= 1 AND attendees <= capacity),
      host VARCHAR(60) NOT NULL,
      ticket_price_paise INTEGER NOT NULL DEFAULT 0 CHECK (ticket_price_paise >= 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE events
      ADD COLUMN IF NOT EXISTS ticket_price_paise INTEGER NOT NULL DEFAULT 0 CHECK (ticket_price_paise >= 0);

    CREATE TABLE IF NOT EXISTS guests (
      id TEXT PRIMARY KEY,
      name VARCHAR(80) NOT NULL,
      email VARCHAR(254) NOT NULL,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      status VARCHAR(20) NOT NULL CHECK (status IN ('Going', 'Invited', 'Maybe', 'Declined')),
      added_at DATE NOT NULL DEFAULT CURRENT_DATE
    );

    CREATE UNIQUE INDEX IF NOT EXISTS guests_event_email_unique
      ON guests (event_id, LOWER(email));

    CREATE TABLE IF NOT EXISTS ticket_orders (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      buyer_name VARCHAR(80) NOT NULL,
      buyer_email VARCHAR(254) NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 10),
      unit_price_paise INTEGER NOT NULL CHECK (unit_price_paise >= 50),
      total_price_paise INTEGER NOT NULL CHECK (total_price_paise >= 50),
      status VARCHAR(20) NOT NULL CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'refund_pending', 'refunded')),
      stripe_session_id TEXT UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS ticket_orders_active_event_idx
      ON ticket_orders (event_id, expires_at) WHERE status = 'pending';

    ALTER TABLE ticket_orders DROP CONSTRAINT IF EXISTS ticket_orders_status_check;
    ALTER TABLE ticket_orders ADD CONSTRAINT ticket_orders_status_check
      CHECK (status IN ('pending', 'paid', 'expired', 'cancelled', 'refund_pending', 'refunded'));
  `);

  const { rows } = await pool.query<{ count: string }>("SELECT COUNT(*)::text AS count FROM events");
  if (Number(rows[0]?.count) > 0) return;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const events = await readLegacyFile("events.json", isEventSeed) ?? defaultEvents;
    for (const event of events) {
      await client.query(
        `INSERT INTO events (id, name, date, location, category, status, attendees, capacity, host, ticket_price_paise)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO NOTHING`,
        [event.id, event.name, event.date, event.location, event.category, event.status, event.attendees, event.capacity, event.host, Math.round((event.ticketPrice ?? 0) * 100)],
      );
    }

    const guests = await readLegacyFile("guests.json", isGuestSeed) ?? defaultGuests;
    for (const guest of guests) {
      await client.query(
        `INSERT INTO guests (id, name, email, event_id, status, added_at)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
        [guest.id, guest.name, guest.email, guest.eventId, guest.status, guest.addedAt],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function readLegacyFile<T>(filename: string, isRecord: (value: unknown) => value is T): Promise<T[] | null> {
  try {
    const content = await readFile(path.join(dataDirectory, filename), "utf8");
    const parsed: unknown = JSON.parse(content);
    if (!Array.isArray(parsed) || !parsed.every(isRecord)) {
      throw new Error(`Legacy data file ${filename} has an unexpected format.`);
    }
    return parsed;
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

function isEventSeed(value: unknown): value is EventSeed {
  if (!value || typeof value !== "object") return false;
  const event = value as Record<string, unknown>;
  return typeof event.id === "string" && typeof event.name === "string" &&
    typeof event.date === "string" && typeof event.location === "string" &&
    typeof event.category === "string" &&
    (event.status === "Upcoming" || event.status === "Planning" || event.status === "Completed") &&
    Number.isInteger(event.attendees) && Number.isInteger(event.capacity) && typeof event.host === "string" &&
    (event.ticketPrice === undefined || (typeof event.ticketPrice === "number" && Number.isFinite(event.ticketPrice)));
}

function isGuestSeed(value: unknown): value is GuestSeed {
  if (!value || typeof value !== "object") return false;
  const guest = value as Record<string, unknown>;
  return typeof guest.id === "string" && typeof guest.name === "string" &&
    typeof guest.email === "string" && typeof guest.eventId === "string" &&
    (guest.status === "Going" || guest.status === "Invited" || guest.status === "Maybe" || guest.status === "Declined") &&
    typeof guest.addedAt === "string";
}

const defaultEvents: EventSeed[] = [
  { id: "ev-01", name: "Designing What's Next", date: "2026-12-08", location: "The Hoxton, Shoreditch", category: "Conference", status: "Upcoming", attendees: 184, capacity: 240, host: "Mia Chen" },
  { id: "ev-02", name: "The Makers' Table", date: "2026-12-12", location: "Spring Studios, New York", category: "Networking", status: "Upcoming", attendees: 72, capacity: 90, host: "Jordan Lee" },
  { id: "ev-03", name: "Studio Sessions: Winter", date: "2026-12-18", location: "NeueHouse Madison Sq", category: "Workshop", status: "Planning", attendees: 38, capacity: 60, host: "Avery Brooks" },
  { id: "ev-04", name: "A Little Holiday Magic", date: "2026-12-20", location: "The Glasshouse, Brooklyn", category: "Celebration", status: "Planning", attendees: 126, capacity: 180, host: "Sam Rivera" },
  { id: "ev-05", name: "Good Things, Gathered", date: "2027-01-09", location: "NeueHouse Hollywood", category: "Social", status: "Upcoming", attendees: 93, capacity: 140, host: "Mia Chen" },
  { id: "ev-06", name: "Creative Mornings: Reset", date: "2026-11-14", location: "Ace Hotel, Brooklyn", category: "Workshop", status: "Completed", attendees: 58, capacity: 60, host: "Jordan Lee" },
  { id: "ev-07", name: "Ideas After Hours", date: "2026-11-02", location: "Public Records, Brooklyn", category: "Social", status: "Completed", attendees: 146, capacity: 160, host: "Avery Brooks" },
];

const defaultGuests: GuestSeed[] = [
  { id: "guest-01", name: "Olivia Bennett", email: "olivia@example.com", eventId: "ev-01", status: "Going", addedAt: "2026-11-20" },
  { id: "guest-02", name: "Noah Williams", email: "noah@example.com", eventId: "ev-01", status: "Going", addedAt: "2026-11-21" },
  { id: "guest-03", name: "Isabella Garcia", email: "isabella@example.com", eventId: "ev-01", status: "Maybe", addedAt: "2026-11-22" },
  { id: "guest-04", name: "Liam Johnson", email: "liam@example.com", eventId: "ev-02", status: "Going", addedAt: "2026-11-23" },
  { id: "guest-05", name: "Sophia Martinez", email: "sophia@example.com", eventId: "ev-02", status: "Invited", addedAt: "2026-11-24" },
  { id: "guest-06", name: "Ethan Davis", email: "ethan@example.com", eventId: "ev-03", status: "Invited", addedAt: "2026-11-25" },
  { id: "guest-07", name: "Amelia Wilson", email: "amelia@example.com", eventId: "ev-04", status: "Going", addedAt: "2026-11-26" },
  { id: "guest-08", name: "Lucas Brown", email: "lucas@example.com", eventId: "ev-05", status: "Maybe", addedAt: "2026-11-27" },
];
