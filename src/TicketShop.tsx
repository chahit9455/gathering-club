import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, MapPin, Ticket, X } from "lucide-react";

type TicketEvent = {
  id: string;
  name: string;
  date: string;
  location: string;
  category: string;
  status: string;
  attendees: number;
  capacity: number;
  ticketPrice: number;
  availableTickets: number;
};
type CheckoutResult = { error?: string; url?: string };
type OrderStatus = { status: string; eventName: string; quantity: number };

type TicketShopProps = { onBack: () => void };

export default function TicketShop({ onBack }: TicketShopProps) {
  const [events, setEvents] = useState<TicketEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<TicketEvent | null>(null);
  const [buyerName, setBuyerName] = useState("");
  const [buyerEmail, setBuyerEmail] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [saving, setSaving] = useState(false);
  const [orderStatus, setOrderStatus] = useState<OrderStatus | null>(null);
  const [checkoutNotice, setCheckoutNotice] = useState("");

  const sessionId = new URLSearchParams(window.location.search).get("session_id");
  const wasCancelled = new URLSearchParams(window.location.search).has("cancelled");

  useEffect(() => {
    let active = true;
    async function loadEvents() {
      try {
        const response = await fetch("/api/public/events");
        const result = await readResponseJson<TicketEvent[] | { error?: string }>(response);
        if (!response.ok) throw new Error(!Array.isArray(result) ? result.error ?? "Could not load events." : "Could not load events.");
        if (active) setEvents(result as TicketEvent[]);
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load events.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadEvents();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!sessionId || wasCancelled) {
      if (wasCancelled) setCheckoutNotice("Checkout was cancelled. Any reserved tickets will be released when the checkout expires.");
      return;
    }
    const checkoutSessionId = sessionId;
    let active = true;
    let timeout: number | undefined;
    let attempts = 0;
    async function checkOrder() {
      try {
        const response = await fetch(`/api/tickets/session/${encodeURIComponent(checkoutSessionId)}`);
        const result = await readResponseJson<OrderStatus | { error?: string }>(response);
        if (!response.ok) throw new Error(!("status" in result) ? result.error ?? "Could not verify the order." : "Could not verify the order.");
        if (!active || !("status" in result)) return;
        if (result.status === "paid") {
          setOrderStatus(result);
          return;
        }
        if (result.status === "refunded" || result.status === "expired" || result.status === "cancelled") {
          setOrderStatus(result);
          return;
        }
        attempts += 1;
        if (attempts < 20) timeout = window.setTimeout(() => void checkOrder(), 2000);
        else setCheckoutNotice("Payment is still being confirmed. Your ticket will appear in the guest list after Stripe confirms it.");
      } catch (checkError) {
        if (active) setError(checkError instanceof Error ? checkError.message : "Could not verify the order.");
      }
    }
    void checkOrder();
    return () => {
      active = false;
      if (timeout) window.clearTimeout(timeout);
    };
  }, [sessionId, wasCancelled]);

  async function beginCheckout(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedEvent) return;
    setError("");
    setSaving(true);
    try {
      const response = await fetch("/api/tickets/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: selectedEvent.id,
          buyerName,
          buyerEmail,
          quantity,
        }),
      });
      const result = await readResponseJson<CheckoutResult>(response);
      if (!response.ok || !result.url) throw new Error(result.error ?? "Could not start checkout.");
      window.location.assign(result.url);
    } catch (checkoutError) {
      setError(checkoutError instanceof Error ? checkoutError.message : "Could not start checkout.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="ticket-shop-page">
      <header className="ticket-shop-header">
        <button className="ticket-back-button" onClick={onBack}><ArrowLeft size={16} /> Back</button>
        <div className="ticket-shop-brand"><Ticket size={20} /><span>gathering<span> club.</span></span></div>
        <button className="ticket-admin-link" onClick={onBack}>Admin sign in <ArrowRight size={14} /></button>
      </header>

      <section className="ticket-shop-intro">
        <span className="section-kicker">MAKE ROOM FOR GOOD THINGS</span>
        <h1>Find your next gathering.</h1>
        <p>Save your place, bring a friend, and let the good conversations begin.</p>
      </section>

      {error && <div className="ticket-shop-alert" role="alert">{error}<button onClick={() => setError("")} aria-label="Dismiss error"><X size={15} /></button></div>}
      {orderStatus?.status === "paid" && <div className="ticket-confirmation" role="status"><Check size={19} /><span><strong>You’re going!</strong> {orderStatus.quantity} ticket(s) for {orderStatus.eventName} are confirmed. We’ve added you to the guest list.</span></div>}
      {orderStatus?.status === "refunded" && <div className="ticket-shop-alert" role="status">The event could not accept this order, so the payment was refunded.</div>}
      {checkoutNotice && <div className="ticket-confirmation" role="status">{checkoutNotice}</div>}

      {loading ? <div className="ticket-shop-empty">Finding upcoming gatherings...</div> : events.length ? (
        <section className="ticket-shop-grid" aria-label="Upcoming events">
          {events.map((event) => {
            const available = event.availableTickets;
            return (
              <article className="ticket-event-card" key={event.id}>
                <div className="ticket-event-image">
                  <img src={eventImage(event.category)} alt="" />
                  <span>{event.category}</span>
                </div>
                <div className="ticket-event-details">
                  <h2>{event.name}</h2>
                  <p><CalendarDays size={14} />{formatDate(event.date)}</p>
                  <p><MapPin size={14} />{event.location}</p>
                  <div className="ticket-event-purchase">
                    <strong>{event.ticketPrice >= 0.5 ? formatPrice(event.ticketPrice) : "Price not set"}</strong>
                    <span>{available ? `${available} spots left` : "Sold out"}</span>
                  </div>
                  <button
                    className="primary-button ticket-buy-button"
                    disabled={available < 1 || event.ticketPrice < 0.5}
                    onClick={() => { setSelectedEvent(event); setQuantity(1); setError(""); }}
                  >
                    <Ticket size={16} /> {available < 1 ? "Sold out" : event.ticketPrice < 0.5 ? "Not on sale" : "Buy ticket"}
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      ) : <div className="ticket-shop-empty">No upcoming events are open for tickets right now. Please check back soon.</div>}

      <footer className="ticket-shop-footer">Secure checkout is provided by Stripe. Prices are shown and charged in INR.</footer>

      {selectedEvent && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setSelectedEvent(null); }}>
        <section className="event-modal compact-modal" role="dialog" aria-modal="true" aria-labelledby="ticket-checkout-title">
          <div className="modal-top">
            <div><div className="section-kicker">YOUR PLACE IS WAITING</div><h2 id="ticket-checkout-title">Get your tickets</h2></div>
            <button className="icon-button modal-close" onClick={() => setSelectedEvent(null)} aria-label="Close dialog" disabled={saving}><X size={19} /></button>
          </div>
          <p className="modal-subtitle">{selectedEvent.name} · {formatPrice(selectedEvent.ticketPrice)} per ticket</p>
          <form onSubmit={(event) => void beginCheckout(event)}>
            <label className="form-field full-field"><span>Your name</span><input autoFocus required maxLength={80} value={buyerName} onChange={(event) => setBuyerName(event.target.value)} /></label>
            <label className="form-field full-field"><span>Email for your confirmation</span><input type="email" required maxLength={254} value={buyerEmail} onChange={(event) => setBuyerEmail(event.target.value)} /></label>
            <label className="form-field full-field"><span>Number of tickets</span><select value={quantity} onChange={(event) => setQuantity(Number(event.target.value))}>{Array.from({ length: Math.min(10, selectedEvent.availableTickets) }, (_, index) => index + 1).map((count) => <option key={count} value={count}>{count}</option>)}</select></label>
            <div className="ticket-checkout-total"><span>Total</span><strong>{formatPrice(selectedEvent.ticketPrice * quantity)}</strong></div>
            <div className="modal-actions"><button type="button" className="cancel-button" onClick={() => setSelectedEvent(null)} disabled={saving}>Cancel</button><button className="primary-button modal-submit" disabled={saving}>{saving ? "Connecting to Stripe..." : <>Continue to payment <ArrowRight size={16} /></>}</button></div>
          </form>
        </section>
      </div>}
    </main>
  );
}

function formatPrice(amount: number): string {
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(amount);
}

function formatDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

function eventImage(category: string): string {
  if (category === "Workshop") return "/images/creative-workshop.jpg";
  if (category === "Social") return "/images/gathering-dinner.jpg";
  if (category === "Networking" || category === "Celebration") return "/images/creative-networking.jpg";
  return "/images/community-event.jpg";
}

async function readResponseJson<T>(response: Response): Promise<T> {
  try {
    return await response.json() as T;
  } catch {
    throw new Error("The backend returned an invalid response. Check that the API is running and configured.");
  }
}
