import { randomUUID } from "node:crypto";
import { pool } from "./db.ts";

export type TicketOrderStatus = "pending" | "paid" | "expired" | "cancelled" | "refund_pending" | "refunded";

export interface TicketOrder {
  id: string;
  eventId: string;
  eventName: string;
  buyerName: string;
  buyerEmail: string;
  quantity: number;
  unitPricePaise: number;
  totalPricePaise: number;
  stripeSessionId: string | null;
  status: TicketOrderStatus;
  expiresAt: Date;
}

export class TicketSaleError extends Error {
  constructor(message: string, readonly statusCode: number) {
    super(message);
    this.name = "TicketSaleError";
  }
}

export async function reserveTickets(
  eventId: string,
  buyerName: string,
  buyerEmail: string,
  quantity: number,
): Promise<TicketOrder> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: eventRows } = await client.query<{
      name: string;
      status: string;
      is_future: boolean;
      attendees: number;
      capacity: number;
      ticket_price_paise: number;
    }>(
      `SELECT name, status, date >= CURRENT_DATE AS is_future, attendees, capacity, ticket_price_paise
       FROM events WHERE id = $1 FOR UPDATE`,
      [eventId],
    );
    const event = eventRows[0];
    if (!event) throw new TicketSaleError("That event could not be found.", 404);
    if (!event.is_future || event.status === "Completed") {
      throw new TicketSaleError("Tickets are no longer available for that event.", 409);
    }
    if (event.ticket_price_paise < 50) {
      throw new TicketSaleError("Tickets are not on sale for that event yet.", 409);
    }
    if (event.ticket_price_paise * quantity > 999_999_999) {
      throw new TicketSaleError("The total price is above Stripe's INR payment limit.", 400);
    }

    const { rows: heldRows } = await client.query<{ quantity: number }>(
      `SELECT COALESCE(SUM(quantity), 0)::int AS quantity
       FROM ticket_orders
       WHERE event_id = $1 AND status = 'pending' AND expires_at > NOW()`,
      [eventId],
    );
    if (event.attendees + heldRows[0].quantity + quantity > event.capacity) {
      throw new TicketSaleError("There aren't enough tickets left for that quantity.", 409);
    }

    const id = randomUUID();
    const expiresAt = new Date(Date.now() + 35 * 60 * 1000);
    const totalPricePaise = event.ticket_price_paise * quantity;
    await client.query(
      `INSERT INTO ticket_orders
        (id, event_id, buyer_name, buyer_email, quantity, unit_price_paise, total_price_paise, status, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)`,
      [id, eventId, buyerName, buyerEmail, quantity, event.ticket_price_paise, totalPricePaise, expiresAt],
    );
    await client.query("COMMIT");
    return {
      id,
      eventId,
      eventName: event.name,
      buyerName,
      buyerEmail,
      quantity,
      unitPricePaise: event.ticket_price_paise,
      totalPricePaise,
      stripeSessionId: null,
      status: "pending",
      expiresAt,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function attachStripeSession(orderId: string, sessionId: string): Promise<void> {
  await pool.query(
    "UPDATE ticket_orders SET stripe_session_id = $2 WHERE id = $1 AND status = 'pending'",
    [orderId, sessionId],
  );
}

export async function cancelPendingOrder(orderId: string): Promise<void> {
  // Cancelling releases the capacity hold immediately so the order can never
  // block edits or deletion of its event.
  await pool.query(
    "UPDATE ticket_orders SET status = 'cancelled', expires_at = NOW() WHERE id = $1 AND status = 'pending'",
    [orderId],
  );
}

export async function expireOrder(sessionId: string): Promise<void> {
  await pool.query(
    "UPDATE ticket_orders SET status = 'expired' WHERE stripe_session_id = $1 AND status IN ('pending', 'cancelled')",
    [sessionId],
  );
}

export async function findOrderBySession(sessionId: string): Promise<Pick<TicketOrder, "eventName" | "quantity" | "status"> | null> {
  const { rows } = await pool.query<{
    event_name: string;
    quantity: number;
    status: TicketOrderStatus;
  }>(
    `SELECT e.name AS event_name, o.quantity, o.status
     FROM ticket_orders o JOIN events e ON e.id = o.event_id
     WHERE o.stripe_session_id = $1`,
    [sessionId],
  );
  const order = rows[0];
  return order ? { eventName: order.event_name, quantity: order.quantity, status: order.status } : null;
}

export async function completeOrder(
  orderId: string,
  sessionId: string,
  paymentIntentId: string | null,
): Promise<"paid" | "refund" | "ignored"> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: referenceRows } = await client.query<{ event_id: string }>(
      "SELECT event_id FROM ticket_orders WHERE id = $1",
      [orderId],
    );
    const eventId = referenceRows[0]?.event_id;
    if (!eventId) {
      await client.query("COMMIT");
      return "ignored";
    }

    const { rows: eventRows } = await client.query<{
      name: string;
      status: string;
      is_future: boolean;
    }>(
      "SELECT name, status, date >= CURRENT_DATE AS is_future FROM events WHERE id = $1 FOR UPDATE",
      [eventId],
    );
    const { rows: orderRows } = await client.query<{
      id: string;
      event_id: string;
      buyer_name: string;
      buyer_email: string;
      quantity: number;
      stripe_session_id: string | null;
      status: TicketOrderStatus;
    }>(
      "SELECT id, event_id, buyer_name, buyer_email, quantity, stripe_session_id, status FROM ticket_orders WHERE id = $1 FOR UPDATE",
      [orderId],
    );
    const order = orderRows[0];
    const event = eventRows[0];
    if (!order || !event || order.stripe_session_id !== sessionId) {
      await client.query("COMMIT");
      return "ignored";
    }
    if (order.status === "paid") {
      await client.query("COMMIT");
      return "paid";
    }
    if (order.status === "refund_pending") {
      await client.query("COMMIT");
      return paymentIntentId ? "refund" : "ignored";
    }
    if (order.status === "expired" || order.status === "cancelled") {
      await client.query(
        "UPDATE ticket_orders SET status = 'refund_pending' WHERE id = $1",
        [orderId],
      );
      await client.query("COMMIT");
      return "refund";
    }
    if (order.status !== "pending") {
      await client.query("COMMIT");
      return "ignored";
    }

    if (!event.is_future || event.status === "Completed" || !paymentIntentId) {
      await client.query(
        "UPDATE ticket_orders SET status = 'refund_pending' WHERE id = $1",
        [orderId],
      );
      await client.query("COMMIT");
      return paymentIntentId ? "refund" : "ignored";
    }

    const { rowCount } = await client.query(
      "UPDATE events SET attendees = attendees + $2 WHERE id = $1 AND attendees + $2 <= capacity",
      [eventId, order.quantity],
    );
    if (!rowCount) {
      await client.query(
        "UPDATE ticket_orders SET status = 'refund_pending' WHERE id = $1",
        [orderId],
      );
      await client.query("COMMIT");
      return "refund";
    }

    await client.query("UPDATE ticket_orders SET status = 'paid' WHERE id = $1", [orderId]);
    await client.query(
      `INSERT INTO guests (id, name, email, event_id, status)
       VALUES ($1, $2, $3, $4, 'Going') ON CONFLICT DO NOTHING`,
      [randomUUID(), order.buyer_name, order.buyer_email, eventId],
    );
    await client.query(
      "UPDATE guests SET name = $1, status = 'Going' WHERE event_id = $2 AND LOWER(email) = LOWER($3)",
      [order.buyer_name, eventId, order.buyer_email],
    );
    await client.query("COMMIT");
    return "paid";
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function markOrderRefunded(orderId: string): Promise<void> {
  await pool.query(
    "UPDATE ticket_orders SET status = 'refunded' WHERE id = $1 AND status = 'refund_pending'",
    [orderId],
  );
}
