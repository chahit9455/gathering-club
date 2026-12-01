import { randomUUID } from "node:crypto";
import { pool } from "./db.js";

export type RsvpStatus = "Going" | "Invited" | "Maybe" | "Declined";

export interface Guest {
  id: string;
  name: string;
  email: string;
  eventId: string;
  status: RsvpStatus;
  addedAt: string;
}

export type GuestInput = Omit<Guest, "id" | "addedAt">;

export async function getGuests(includeEmails = true): Promise<Guest[]> {
  const { rows } = await pool.query<{
    id: string;
    name: string;
    email: string;
    event_id: string;
    status: RsvpStatus;
    added_at: string;
  }>(
    `SELECT id, name, email, event_id, status, added_at::text AS added_at
     FROM guests ORDER BY added_at DESC, id`,
  );
  return rows.map(({ event_id, added_at, ...guest }) => ({
    ...guest,
    email: includeEmails ? guest.email : "",
    eventId: event_id,
    addedAt: added_at,
  }));
}

export async function createGuest(input: GuestInput): Promise<Guest> {
  const id = randomUUID();
  const { rows } = await pool.query<{
    id: string;
    name: string;
    email: string;
    event_id: string;
    status: RsvpStatus;
    added_at: string;
  }>(
    `INSERT INTO guests (id, name, email, event_id, status)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id, name, email, event_id, status, added_at::text AS added_at`,
    [id, input.name, input.email, input.eventId, input.status],
  );
  const guest = rows[0];
  return {
    id: guest.id,
    name: guest.name,
    email: guest.email,
    eventId: guest.event_id,
    status: guest.status,
    addedAt: guest.added_at,
  };
}

export async function updateGuestStatus(id: string, status: RsvpStatus): Promise<Guest | null> {
  const { rows } = await pool.query<{
    id: string;
    name: string;
    email: string;
    event_id: string;
    status: RsvpStatus;
    added_at: string;
  }>(
    `UPDATE guests SET status = $2 WHERE id = $1
     RETURNING id, name, email, event_id, status, added_at::text AS added_at`,
    [id, status],
  );
  const guest = rows[0];
  if (!guest) return null;
  return {
    id: guest.id,
    name: guest.name,
    email: guest.email,
    eventId: guest.event_id,
    status: guest.status,
    addedAt: guest.added_at,
  };
}

export async function deleteGuest(id: string): Promise<boolean> {
  const result = await pool.query("DELETE FROM guests WHERE id = $1", [id]);
  return (result.rowCount ?? 0) > 0;
}
