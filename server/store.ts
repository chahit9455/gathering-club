import { randomUUID } from "node:crypto";
import { pool } from "./db.ts";
import type { EventInput, EventStatus, GathererEvent, PublicGathererEvent } from "./types.ts";

export class EventCapacityError extends Error {
  constructor() {
    super("Capacity must cover the existing attendees and active ticket checkouts.");
    this.name = "EventCapacityError";
  }
}

export async function getEvents(): Promise<GathererEvent[]> {
  const { rows } = await pool.query<GathererEvent>(
    `SELECT id, name, date::text AS date, location, category, status, attendees, capacity, host,
            ticket_price_paise::float8 / 100 AS "ticketPrice"
     FROM events ORDER BY created_at DESC, id`,
  );
  return rows;
}

export async function getPublicEvents(): Promise<PublicGathererEvent[]> {
  const { rows } = await pool.query<PublicGathererEvent>(
    `SELECT e.id, e.name, e.date::text AS date, e.location, e.category, e.status,
            e.attendees, e.capacity, e.host, e.ticket_price_paise::float8 / 100 AS "ticketPrice",
            GREATEST(e.capacity - e.attendees - COALESCE(holds.quantity, 0), 0)::int AS "availableTickets"
     FROM events e
     LEFT JOIN LATERAL (
       SELECT SUM(quantity)::int AS quantity
       FROM ticket_orders
       WHERE event_id = e.id AND status = 'pending' AND expires_at > NOW()
     ) holds ON TRUE
     WHERE e.status <> 'Completed' AND e.date >= CURRENT_DATE
     ORDER BY e.date, e.created_at DESC`,
  );
  return rows;
}
export async function createEvent(input: EventInput): Promise<GathererEvent> {
  const event: GathererEvent = {
    ...input,
    id: randomUUID(),
    status: input.status ?? getStatus(input.date),
  };
  const { rows } = await pool.query<GathererEvent>(
    `INSERT INTO events (id, name, date, location, category, status, attendees, capacity, host, ticket_price_paise)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, name, date::text AS date, location, category, status, attendees, capacity, host,
               ticket_price_paise::float8 / 100 AS "ticketPrice"`,
    [event.id, event.name, event.date, event.location, event.category, event.status, event.attendees, event.capacity, event.host, Math.round(event.ticketPrice * 100)],
  );
  return rows[0];
}

export async function updateEvent(id: string, input: EventInput): Promise<GathererEvent | null> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: existingRows } = await client.query<{ status: EventStatus }>(
      "SELECT status FROM events WHERE id = $1 FOR UPDATE",
      [id],
    );
    if (!existingRows[0]) {
      await client.query("COMMIT");
      return null;
    }

    const { rows: ticketRows } = await client.query<{ paid: number; held: number }>(
      `SELECT
         COALESCE(SUM(quantity) FILTER (WHERE status = 'paid'), 0)::int AS paid,
         COALESCE(SUM(quantity) FILTER (WHERE status = 'pending' AND expires_at > NOW()), 0)::int AS held
       FROM ticket_orders WHERE event_id = $1`,
      [id],
    );
    const attendees = Math.max(input.attendees, ticketRows[0].paid);
    if (attendees + ticketRows[0].held > input.capacity) throw new EventCapacityError();

    const status = input.status ?? (existingRows[0].status === "Completed" ? "Completed" : getStatus(input.date));
    const { rows } = await client.query<GathererEvent>(
      `UPDATE events
       SET name = $2, date = $3, location = $4, category = $5, status = $6,
           attendees = $7, capacity = $8, host = $9, ticket_price_paise = $10
       WHERE id = $1
       RETURNING id, name, date::text AS date, location, category, status, attendees, capacity, host,
                 ticket_price_paise::float8 / 100 AS "ticketPrice"`,
      [id, input.name, input.date, input.location, input.category, status, attendees, input.capacity, input.host, Math.round(input.ticketPrice * 100)],
    );
    await client.query("COMMIT");
    return rows[0] ?? null;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function updateEventStatus(id: string, status: EventStatus): Promise<GathererEvent | null> {
  const { rows } = await pool.query<GathererEvent>(
    `UPDATE events SET status = $2 WHERE id = $1
     RETURNING id, name, date::text AS date, location, category, status, attendees, capacity, host,
               ticket_price_paise::float8 / 100 AS "ticketPrice"`,
    [id, status],
  );
  return rows[0] ?? null;
}

export async function deleteEvent(id: string): Promise<"deleted" | "missing" | "ticket-sales"> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rowCount } = await client.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [id]);
    if (!rowCount) {
      await client.query("COMMIT");
      return "missing";
    }

    const { rows } = await client.query<{ blocked: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM ticket_orders
         WHERE event_id = $1 AND (
           status IN ('paid', 'refund_pending') OR
           (status = 'pending' AND expires_at > NOW())
         )
       ) AS blocked`,
      [id],
    );
    if (rows[0].blocked) {
      await client.query("COMMIT");
      return "ticket-sales";
    }
    await client.query("DELETE FROM events WHERE id = $1", [id]);
    await client.query("COMMIT");
    return "deleted";
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function getStatus(date: string): EventStatus {
  const eventDate = new Date(`${date}T12:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  eventDate.setHours(0, 0, 0, 0);
  return eventDate < today ? "Completed" : "Upcoming";
}
