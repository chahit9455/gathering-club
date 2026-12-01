import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Clock3,
  Compass,
  Ellipsis,
  ExternalLink,
  LayoutDashboard,
  ListFilter,
  Mail,
  MapPin,
  Plus,
  Search,
  Settings,
  Sparkles,
  Ticket,
  Trash2,
  Users,
  X,
} from "lucide-react";
import TicketShop from "./TicketShop";

type EventStatus = "Upcoming" | "Planning" | "Completed";
type GathererEvent = {
  id: string;
  name: string;
  date: string;
  location: string;
  category: string;
  status: EventStatus;
  attendees: number;
  capacity: number;
  host: string;
  ticketPrice: number;
};
type EventDraft = Omit<GathererEvent, "id">;
type GuestStatus = "Going" | "Invited" | "Maybe" | "Declined";
type GuestStatusFilter = "All" | GuestStatus;
type Guest = {
  id: string;
  name: string;
  email: string;
  eventId: string;
  status: GuestStatus;
  addedAt: string;
};
type Page = "overview" | "events" | "guests" | "explore";
type NotificationItem = { id: string; title: string; detail: string; event: GathererEvent };
type UserSettings = { displayName: string; workspaceName: string; remindersEnabled: boolean };
type WorkspaceRole = "admin" | "member";

const guestStatuses: GuestStatus[] = ["Going", "Invited", "Maybe", "Declined"];
const eventStatuses: EventStatus[] = ["Upcoming", "Planning", "Completed"];
const guestStatusFilters: GuestStatusFilter[] = ["Going", "All", "Invited", "Maybe", "Declined"];
const defaultSettings: UserSettings = { displayName: "Mia Chen", workspaceName: "Studio North", remindersEnabled: true };
const eventIdeas = [
  { title: "A dinner worth lingering over", category: "Social", location: "Your favorite neighborhood spot", capacity: 24, description: "Bring your favorite people around one table. You take care of the playlist; we'll help with the guest list.", color: "mint", icon: "◌", image: "/images/gathering-dinner.jpg", imageAlt: "Friends sharing a meal around a long table" },
  { title: "Ideas, meet good company", category: "Networking", location: "A bright local studio", capacity: 60, description: "A relaxed evening of introductions, fresh thinking, and the kind of conversations that keep going.", color: "peach", icon: "✦", image: "/images/creative-networking.jpg", imageAlt: "A thoughtfully arranged table ready for a gathering" },
  { title: "Make something together", category: "Workshop", location: "A cozy creative space", capacity: 30, description: "A hands-on afternoon where everyone learns something new and leaves with something they made.", color: "blue", icon: "◈", image: "/images/creative-workshop.jpg", imageAlt: "Colorful paints and brushes ready for a creative workshop" },
];

const blankDraft: EventDraft = {
  name: "",
  date: "",
  location: "",
  category: "Social",
  attendees: 0,
  capacity: 100,
  host: "Mia Chen",
  ticketPrice: 0,
  status: "Upcoming",
};
const filters = ["All events", "Upcoming", "Planning", "Completed"];
const categoryColors: Record<string, string> = {
  Conference: "lilac",
  Networking: "peach",
  Workshop: "blue",
  Celebration: "pink",
  Social: "mint",
};

function App() {
  const [workspaceRole, setWorkspaceRole] = useState<WorkspaceRole>("member");
  const isAdmin = workspaceRole === "admin";
  const [authenticated, setAuthenticated] = useState(false);
  const [authChecking, setAuthChecking] = useState(true);
  const [ticketShopOpen, setTicketShopOpen] = useState(() => window.location.pathname === "/tickets");
  const [loginDraft, setLoginDraft] = useState({ username: "", password: "" });
  const [loginError, setLoginError] = useState("");
  const [events, setEvents] = useState<GathererEvent[]>([]);
  const [activeFilter, setActiveFilter] = useState("All events");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<GathererEvent | null>(null);
  const [draft, setDraft] = useState<EventDraft>(blankDraft);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const [page, setPage] = useState<Page>("overview");
  const [guests, setGuests] = useState<Guest[]>([]);
  const [guestLoading, setGuestLoading] = useState(false);
  const [guestStatusFilter, setGuestStatusFilter] = useState<GuestStatusFilter>("Going");
  const [guestEventFilter, setGuestEventFilter] = useState("all");
  const [guestDraft, setGuestDraft] = useState({ name: "", email: "", eventId: "" });
  const [guestModalOpen, setGuestModalOpen] = useState(false);
  const [savingGuest, setSavingGuest] = useState(false);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [plansOpen, setPlansOpen] = useState(false);
  const [settings, setSettings] = useState(() => readSettings());
  const [settingsDraft, setSettingsDraft] = useState(settings);
  const [readNotifications, setReadNotifications] = useState<string[]>(() => readNotificationsFromStorage());
  const [statusFilterOpen, setStatusFilterOpen] = useState(false);
  const [eventPage, setEventPage] = useState(1);
  const pageSize = 5;

  const filteredEvents = useMemo(() => {
    const query = search.trim().toLowerCase();
    return events.filter((event) => {
      const matchesFilter = activeFilter === "All events" || event.status === activeFilter;
      const matchesSearch = !query || [event.name, event.location, event.category, event.host]
        .some((value) => value.toLowerCase().includes(query));
      return matchesFilter && matchesSearch;
    });
  }, [activeFilter, events, search]);

  const upcoming = events.filter((event) => event.status !== "Completed");
  const guestCount = upcoming.reduce((total, event) => total + event.attendees, 0);
  const capacity = upcoming.reduce((total, event) => total + event.capacity, 0);
  const nextEvent = [...upcoming].sort((a, b) => a.date.localeCompare(b.date))[0];
  const fillRate = capacity ? Math.round((guestCount / capacity) * 100) : 0;
  const notifications = useMemo(() => settings.remindersEnabled ? createNotifications(events, guests) : [], [events, guests, settings.remindersEnabled]);
  const unreadCount = notifications.filter((notification) => !readNotifications.includes(notification.id)).length;
  const visibleEvents = filteredEvents.slice((eventPage - 1) * pageSize, eventPage * pageSize);
  const eventPageCount = Math.max(1, Math.ceil(filteredEvents.length / pageSize));
  const guestsGoing = guests.filter((guest) => guest.status === "Going").length;
  const guestResponseCount = guests.filter((guest) => guest.status !== "Invited").length;
  const filteredGuests = guests.filter((guest) =>
    (guestStatusFilter === "All" || guest.status === guestStatusFilter) &&
    (guestEventFilter === "all" || guest.eventId === guestEventFilter),
  );
  const selectedEventId = guestDraft.eventId || events.find((event) => event.status !== "Completed")?.id || events[0]?.id || "";

  useEffect(() => {
    if (window.location.pathname === "/tickets") {
      setAuthChecking(false);
      return;
    }
    let active = true;
    async function restoreSession() {
      try {
        const response = await fetch("/api/auth/me");
        if (response.status === 401) return;
        if (!response.ok) throw new Error("We couldn't check your sign-in status.");
        const result = await response.json() as { role?: WorkspaceRole | null };
        if (!result.role) return;
        if (result.role !== "admin" && result.role !== "member") {
          throw new Error("The server returned an invalid session.");
        }
        if (!active) return;
        setWorkspaceRole(result.role);
        setAuthenticated(true);
        await Promise.all([loadEvents(), loadGuests()]);
      } catch (sessionError) {
        if (active) setLoginError(sessionError instanceof Error ? sessionError.message : "The server is unavailable.");
      } finally {
        if (active) setAuthChecking(false);
      }
    }
    void restoreSession();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    function syncTicketRoute() {
      setTicketShopOpen(window.location.pathname === "/tickets");
    }
    window.addEventListener("popstate", syncTicketRoute);
    return () => window.removeEventListener("popstate", syncTicketRoute);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(""), 3200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    setEventPage(1);
  }, [activeFilter, search]);

  useEffect(() => {
    if (!modalOpen && !guestModalOpen && !settingsOpen && !helpOpen && !plansOpen) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setModalOpen(false);
        setGuestModalOpen(false);
        setSettingsOpen(false);
        setHelpOpen(false);
        setPlansOpen(false);
      }
    }
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [guestModalOpen, helpOpen, modalOpen, plansOpen, settingsOpen]);

  useEffect(() => {
    function handleShortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        document.querySelector<HTMLInputElement>(".search-box input")?.focus();
      }
    }
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  async function loadEvents() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/events");
      if (!response.ok) throw new Error("We couldn't load your events. Please try refreshing.");
      setEvents(await response.json() as GathererEvent[]);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Something went wrong while loading events.");
    } finally {
      setLoading(false);
    }
  }

  async function loadGuests() {
    setGuestLoading(true);
    try {
      const response = await fetch("/api/guests");
      if (!response.ok) throw new Error("We couldn't load your guest list.");
      setGuests(await response.json() as Guest[]);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Something went wrong while loading guests.");
    } finally {
      setGuestLoading(false);
    }
  }

  function navigate(nextPage: Page) {
    setPage(nextPage);
    setNotificationOpen(false);
    setWorkspaceMenuOpen(false);
    if (nextPage === "events") {
      setActiveFilter("All events");
      setSearch("");
    }
  }

  function openSettings() {
    setSettingsDraft(settings);
    setSettingsOpen(true);
    setWorkspaceMenuOpen(false);
    setNotificationOpen(false);
  }

  function openCreate() {
    if (!isAdmin) {
      setError("Only workspace admins can create or change events.");
      return;
    }
    setEditingEvent(null);
    setDraft({ ...blankDraft, host: settings.displayName });
    setModalOpen(true);
  }

  function openEdit(event: GathererEvent) {
    if (!isAdmin) return;
    setEditingEvent(event);
    setDraft({
      name: event.name,
      date: event.date,
      location: event.location,
      category: event.category,
      attendees: event.attendees,
      capacity: event.capacity,
      host: event.host,
      ticketPrice: event.ticketPrice,
      status: event.status,
    });
    setModalOpen(true);
  }

  async function saveEvent(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin) {
      setError("Only workspace admins can create or update events.");
      return;
    }
    setSaving(true);
    try {
      const response = await fetch(editingEvent ? `/api/events/${editingEvent.id}` : "/api/events", {
        method: editingEvent ? "PUT" : "POST",
        headers: mutationHeaders(),
        body: JSON.stringify(draft),
      });
      const result = await response.json() as GathererEvent | { error: string };
      if (!response.ok) throw new Error("error" in result ? result.error : "We couldn't save that event.");
      setModalOpen(false);
      setToast(editingEvent ? "Event details updated" : "Your new event is on the calendar");
      await Promise.all([loadEvents(), loadGuests()]);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "We couldn't save that event.");
    } finally {
      setSaving(false);
    }
  }

  async function removeEvent(event: GathererEvent) {
    if (!isAdmin) {
      setError("Only workspace admins can delete events.");
      return;
    }
    if (!window.confirm(`Delete “${event.name}” and remove its guest list? This can't be undone.`)) return;
    try {
      const response = await fetch(`/api/events/${event.id}`, { method: "DELETE", headers: mutationHeaders() });
      if (!response.ok) {
        const result = await response.json() as { error?: string };
        throw new Error(result.error ?? "We couldn't delete that event. Please try again.");
      }
      setModalOpen(false);
      setToast("Event removed from your calendar");
      await Promise.all([loadEvents(), loadGuests()]);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "We couldn't delete that event.");
    }
  }

  async function changeEventStatus(event: GathererEvent, status: EventStatus) {
    if (!isAdmin) {
      setError("Only workspace admins can change event status.");
      return;
    }
    if (event.status === status) return;
    try {
      const response = await fetch(`/api/events/${event.id}`, {
        method: "PATCH",
        headers: mutationHeaders(),
        body: JSON.stringify({ status }),
      });
      const result = await response.json() as GathererEvent | { error?: string };
      if (!response.ok || !("id" in result)) {
        throw new Error("error" in result && result.error ? result.error : "We couldn't change that event status.");
      }
      setEvents((current) => current.map((item) => item.id === result.id ? result : item));
      setToast(`${result.name} moved to ${status}`);
    } catch (statusError) {
      setError(statusError instanceof Error ? statusError.message : "We couldn't change that event status.");
    }
  }

  async function saveGuest(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isAdmin) {
      setError("Only workspace admins can add guests.");
      return;
    }
    setSavingGuest(true);
    try {
      const response = await fetch("/api/guests", {
        method: "POST",
        headers: mutationHeaders(),
        body: JSON.stringify({ ...guestDraft, eventId: selectedEventId }),
      });
      const result = await response.json() as Guest | { error: string };
      if (!response.ok) throw new Error("error" in result ? result.error : "We couldn't add that guest.");
      setGuestModalOpen(false);
      setGuestDraft({ name: "", email: "", eventId: selectedEventId });
      setToast(`${"name" in result ? result.name : "Guest"} added to the guest list`);
      await loadGuests();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "We couldn't add that guest.");
    } finally {
      setSavingGuest(false);
    }
  }

  async function updateGuest(guest: Guest, status: GuestStatus) {
    if (!isAdmin) {
      setError("Only workspace admins can update guest RSVPs.");
      return;
    }
    try {
      const response = await fetch(`/api/guests/${guest.id}`, {
        method: "PATCH",
        headers: mutationHeaders(),
        body: JSON.stringify({ status }),
      });
      if (!response.ok) throw new Error("We couldn't update that RSVP.");
      setGuests((current) => current.map((item) => item.id === guest.id ? { ...item, status } : item));
    } catch (updateError) {
      setError(updateError instanceof Error ? updateError.message : "We couldn't update that RSVP.");
    }
  }

  async function removeGuest(guest: Guest) {
    if (!isAdmin) {
      setError("Only workspace admins can remove guests.");
      return;
    }
    if (!window.confirm(`Remove ${guest.name} from the guest list?`)) return;
    try {
      const response = await fetch(`/api/guests/${guest.id}`, { method: "DELETE", headers: mutationHeaders() });
      if (!response.ok) throw new Error("We couldn't remove that guest.");
      setGuests((current) => current.filter((item) => item.id !== guest.id));
      setToast(`${guest.name} removed from the guest list`);
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "We couldn't remove that guest.");
    }
  }

  function startFromIdea(idea: typeof eventIdeas[number]) {
    if (!isAdmin) {
      setError("Only workspace admins can create events.");
      return;
    }
    const date = new Date();
    date.setDate(date.getDate() + 21);
    const suggestedDate = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    setDraft({ ...blankDraft, name: idea.title, category: idea.category, location: idea.location, capacity: idea.capacity, date: suggestedDate, host: settings.displayName });
    setEditingEvent(null);
    setPage("events");
    setModalOpen(true);
  }

  function markNotificationsRead() {
    const ids = notifications.map((notification) => notification.id);
    setReadNotifications(ids);
    window.localStorage.setItem("gatherer-read-notifications", JSON.stringify(ids));
  }

  function markNotificationRead(id: string) {
    const ids = [...new Set([...readNotifications, id])];
    setReadNotifications(ids);
    window.localStorage.setItem("gatherer-read-notifications", JSON.stringify(ids));
  }

  function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSettings(settingsDraft);
    window.localStorage.setItem("gatherer-settings", JSON.stringify(settingsDraft));
    setSettingsOpen(false);
    setToast("Your workspace settings are saved");
  }

  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoginError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(loginDraft),
      });
      const result = await response.json() as { role?: WorkspaceRole; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Sign-in failed.");
      if (result.role !== "admin") throw new Error("The server returned an invalid admin session.");
      setWorkspaceRole(result.role);
      setAuthenticated(true);
      setLoginDraft({ username: "", password: "" });
      setPage("overview");
      await Promise.all([loadEvents(), loadGuests()]);
    } catch (loginError) {
      setLoginError(loginError instanceof Error ? loginError.message : "Sign-in failed.");
    }
  }

  async function continueAsMember() {
    setLoginError("");
    try {
      const response = await fetch("/api/auth/member", { method: "POST" });
      const result = await response.json() as { role?: WorkspaceRole; error?: string };
      if (!response.ok) throw new Error(result.error ?? "Could not continue as a member.");
      if (result.role !== "member") throw new Error("The server returned an invalid member session.");
      setWorkspaceRole(result.role);
      setAuthenticated(true);
      await Promise.all([loadEvents(), loadGuests()]);
    } catch (loginError) {
      setLoginError(loginError instanceof Error ? loginError.message : "Could not continue as a member.");
    }
  }

  async function logout() {
    try {
      const response = await fetch("/api/auth/logout", { method: "POST" });
      if (!response.ok) throw new Error("Sign-out failed. Please try again.");
      setAuthenticated(false);
      setWorkspaceRole("member");
      setLoginDraft({ username: "", password: "" });
      setLoginError("");
      setWorkspaceMenuOpen(false);
    } catch (logoutError) {
      setError(logoutError instanceof Error ? logoutError.message : "Sign-out failed.");
    }
  }

  function openTicketShop() {
    window.history.pushState({}, "", "/tickets");
    setTicketShopOpen(true);
    setWorkspaceMenuOpen(false);
  }

  function closeTicketShop() {
    window.history.pushState({}, "", "/");
    setTicketShopOpen(false);
  }

  if (ticketShopOpen) return <TicketShop onBack={closeTicketShop} />;

  if (authChecking) {
    return <main className="login-page"><p role="status">Checking your sign-in...</p></main>;
  }

  if (!authenticated) {
    return (
      <main className="login-page">
        <section className="login-card" aria-labelledby="login-title">
          <div className="login-brand">
            <span className="brand-mark login-brand-mark" aria-hidden="true">
              <img src="/images/night-gathering.jpg" alt="" />
            </span>
            <span className="brand-name">gathering<span className="brand-club"> club</span><span className="brand-period">.</span></span>
          </div>
          <div className="login-heading">
            <div className="section-kicker">GATHERING CLUB WORKSPACE</div>
            <h1 id="login-title">Welcome back.</h1>
            <p>Sign in to manage events or continue with view-only access.</p>
          </div>
          <form className="login-form" onSubmit={login}>
            <label className="form-field full-field">
              <span>Username</span>
              <input
                required
                autoComplete="username"
                placeholder="Enter username"
                value={loginDraft.username}
                onChange={(event) => setLoginDraft({ ...loginDraft, username: event.target.value })}
              />
            </label>
            <label className="form-field full-field">
              <span>Password</span>
              <input
                required
                type="password"
                autoComplete="current-password"
                placeholder="Enter password"
                value={loginDraft.password}
                onChange={(event) => setLoginDraft({ ...loginDraft, password: event.target.value })}
              />
            </label>
            {loginError && <div className="login-error" role="alert">{loginError}</div>}
            <button className="primary-button login-submit" type="submit">Sign in</button>
          </form>
          <div className="login-divider"><span>or</span></div>
          <button className="member-login-button" type="button" onClick={continueAsMember}>Continue as member</button>
          <button className="member-login-button ticket-login-button" type="button" onClick={openTicketShop}>Browse events and buy tickets</button>
          <div className="login-demo-credentials">
            <strong>Administrator sign-in</strong>
            <span>Use the admin username and password configured for this server.</span>
          </div>
        </section>
      </main>
    );
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="/" aria-label="Gathering Club home" onClick={(event) => { event.preventDefault(); navigate("overview"); }}>
          <span className="brand-mark" aria-hidden="true">
            <img src="/images/night-gathering.jpg" alt="" />
            <svg className="brand-fireworks" viewBox="0 0 100 100" focusable="false">
              <defs>
                <linearGradient id="brand-firelight" x1="0" y1="0" x2="0" y2="1">
                  <stop stopColor="#ffba58" stopOpacity=".42" />
                  <stop offset="1" stopColor="#ff8b38" stopOpacity="0" />
                </linearGradient>
              </defs>
              <rect x="0" y="58" width="100" height="42" fill="url(#brand-firelight)" />
              <g className="brand-firework brand-firework-one" fill="none" stroke="#ffe8a3" strokeLinecap="round">
                <path d="M25 25v-7m0 21v-7m-11-3h7m8 0h7m-16-8 5 5m8 8 5 5m0-18-5 5m-8 8-5 5" strokeWidth="2" />
                <circle cx="25" cy="29" r="2" fill="#fff1bc" stroke="none" />
              </g>
              <g className="brand-firework brand-firework-two" fill="none" stroke="#d7ddff" strokeLinecap="round">
                <path d="M76 17v-5m0 16v-5m-8-3h5m6 0h5m-13-6 4 4m6 6 4 4m0-14-4 4m-6 6-4 4" strokeWidth="1.7" />
                <circle cx="76" cy="20" r="1.7" fill="#fff" stroke="none" />
              </g>
            </svg>
          </span>
          <span className="brand-name">gathering<span className="brand-club"> club</span><span className="brand-period">.</span></span>
        </a>
        <button className="workspace-switcher" onClick={() => setWorkspaceMenuOpen((open) => !open)} aria-expanded={workspaceMenuOpen}>
          <div className="workspace-avatar">{settings.workspaceName[0]?.toUpperCase() ?? "S"}</div>
          <div className="workspace-copy"><strong>{settings.workspaceName}</strong><span>Free plan</span></div>
          <ChevronDown size={16} />
        </button>
        {workspaceMenuOpen && <div className="workspace-menu"><strong>Your workspaces</strong><div className="workspace-option selected"><span className="workspace-avatar">{settings.workspaceName[0]?.toUpperCase() ?? "S"}</span><span>{settings.workspaceName}</span><Check size={15} /></div><button className="workspace-option" onClick={openSettings}><Settings size={15} /><span>Workspace settings</span></button><button className="workspace-option" onClick={logout}><X size={15} /><span>Sign out</span></button></div>}
        <div className="nav-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          <button className={`nav-item ${page === "overview" ? "active" : ""}`} onClick={() => navigate("overview")}><LayoutDashboard size={18} /><span>Overview</span></button>
          <button className={`nav-item ${page === "events" ? "active" : ""}`} onClick={() => navigate("events")}><CalendarDays size={18} /><span>My events</span><span className="nav-count">{events.length}</span></button>
          <button className={`nav-item ${page === "guests" ? "active" : ""}`} onClick={() => navigate("guests")}><Users size={18} /><span>Guests</span><span className="nav-count">{guests.length}</span></button>
          <button className="nav-item" onClick={openTicketShop}><Ticket size={18} /><span>Buy tickets</span></button>
          <button className={`nav-item ${page === "explore" ? "active" : ""}`} onClick={() => navigate("explore")}><Compass size={18} /><span>Explore</span></button>
        </nav>
        <div className="sidebar-bottom">
          <div className="upgrade-card">
            <div className="upgrade-icon"><Sparkles size={16} /></div>
            <strong>Make more happen</strong>
            <p>Bring your whole team together with Gathering Club.</p>
            <button onClick={() => setPlansOpen(true)}>Explore plans <ArrowRight size={14} /></button>
            <div className="upgrade-orb" />
          </div>
          <button className="nav-item" onClick={() => setHelpOpen(true)}><CircleHelp size={18} /><span>Help center</span></button>
          <button className="nav-item" onClick={openSettings}><Settings size={18} /><span>Settings</span></button>
          <button className="profile-card" onClick={openSettings}>
            <div className="profile-avatar">{initials(settings.displayName)}</div>
            <div className="profile-copy"><strong>{settings.displayName}</strong><span>{isAdmin ? "Workspace admin" : "Workspace member"}</span></div>
            <Ellipsis size={18} />
          </button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb"><span>{settings.workspaceName}</span><ChevronRight size={14} /><strong>{pageTitle(page)}</strong></div>
          <div className="topbar-actions">
            <span className="date-stamp"><span className="live-dot" /> {new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</span>
            <div className="notification-anchor">
              <button className="icon-button notification-button" aria-label="Notifications" aria-expanded={notificationOpen} onClick={() => { setNotificationOpen((open) => !open); setWorkspaceMenuOpen(false); }}><Bell size={18} />{unreadCount > 0 && <i />}</button>
              {notificationOpen && <div className="notification-popover"><div className="popover-heading"><div><strong>Notifications</strong><span>{unreadCount ? `${unreadCount} new updates` : "You're all caught up"}</span></div><button onClick={markNotificationsRead} disabled={!unreadCount}>Mark all read</button></div>{notifications.length ? notifications.map((notification) => <button key={notification.id} className={`notification-item ${readNotifications.includes(notification.id) ? "" : "unread"}`} onClick={() => { markNotificationRead(notification.id); setNotificationOpen(false); navigate("events"); openEdit(notification.event); }}><span className="notification-symbol"><CalendarDays size={16} /></span><span><strong>{notification.title}</strong><span>{notification.detail}</span></span>{!readNotifications.includes(notification.id) && <i />}</button>) : <div className="notification-empty"><Bell size={20} /><strong>No updates just yet</strong><span>Event reminders and guest updates will show up here.</span></div>}</div>}
            </div>
            <button className="top-avatar top-avatar-button" aria-label="Open profile settings" onClick={openSettings}>{initials(settings.displayName)}</button>
          </div>
        </header>

        <div className="page-content">
          {page !== "guests" && page !== "explore" && <section className="welcome-row">
            <div>
              <div className="eyebrow"><span className="eyebrow-sparkle">✳</span> {page === "events" ? "YOUR CALENDAR" : "YOUR EVENT SPACE"}</div>
              <h1>{page === "events" ? "All your good things." : `Good morning, ${settings.displayName.split(" ")[0]}`} <span className="wave">✦</span></h1>
              <p className="welcome-subtitle">{page === "events" ? "Everything you're bringing together, all in one place." : "A little overview of all the good things you're bringing together."}</p>
            </div>
            <button className="primary-button" onClick={openCreate} disabled={!isAdmin} title={isAdmin ? "Create an event" : "Only admins can create or change events"}><Plus size={18} strokeWidth={2.2} /> Create an event</button>
          </section>}

          {error && <div className="alert" role="alert">{error}<button onClick={() => setError("")} aria-label="Dismiss error"><X size={16} /></button></div>}

          {page === "overview" && <>
          <section className="stats-grid" aria-label="Event summary">
            <article className="stat-card stat-card-lilac">
              <div className="stat-top"><span className="stat-icon"><CalendarDays size={18} /></span><span className="stat-trend"><ArrowUpRight size={14} /> 12.5%</span></div>
              <div className="stat-number">{upcoming.length.toString().padStart(2, "0")}</div>
              <div className="stat-bottom"><span>Events in the works</span><span className="stat-footnote">vs. last month <ArrowUpRight size={12} /></span></div>
              <div className="stat-decoration decoration-lilac" />
            </article>
            <article className="stat-card stat-card-peach">
              <div className="stat-top"><span className="stat-icon"><Users size={18} /></span><span className="stat-trend"><ArrowUpRight size={14} /> 8.2%</span></div>
              <div className="stat-number">{guestCount.toLocaleString()}</div>
              <div className="stat-bottom"><span>Guests saying “I'm in”</span><span className="stat-footnote">vs. last month <ArrowUpRight size={12} /></span></div>
              <div className="stat-decoration decoration-peach" />
            </article>
            <article className="stat-card stat-card-mint">
              <div className="stat-top"><span className="stat-icon"><Clock3 size={18} /></span><span className="stat-trend trend-neutral"><ArrowDownRight size={14} /> 2 days</span></div>
              <div className="stat-number stat-date">{nextEvent ? formatShortDate(nextEvent.date) : "—"}</div>
              <div className="stat-bottom"><span>Your next big moment</span><span className="stat-footnote">{nextEvent ? getRelativeDate(nextEvent.date) : "Nothing scheduled yet"}</span></div>
              <div className="stat-decoration decoration-mint" />
            </article>
            <article className="stat-card stat-card-blue">
              <div className="stat-top"><span className="stat-icon"><Sparkles size={18} /></span><span className="stat-trend trend-neutral">Looking good</span></div>
              <div className="stat-number">{fillRate}<span className="percent-sign">%</span></div>
              <div className="stat-bottom"><span>Average RSVP rate</span><span className="stat-footnote">across upcoming events</span></div>
              <div className="stat-decoration decoration-blue" />
            </article>
          </section>

          <section className="highlight-card">
            <div className="highlight-copy">
              <div className="highlight-kicker"><span className="highlight-star">✳</span> A LITTLE HEAD START</div>
              <h2>{nextEvent ? `${daysUntil(nextEvent.date)} days until the good stuff.` : "Let’s make something happen."}</h2>
              <p>{nextEvent ? `“${nextEvent.name}” is coming up. Your guests are excited — now’s a lovely time to share an update.` : "Your next favorite event is only a few clicks away."}</p>
              <button className="text-button" onClick={() => nextEvent ? openEdit(nextEvent) : openCreate()}>{nextEvent ? "See event details" : "Plan an event"} <ArrowRight size={15} /></button>
            </div>
            <div className="highlight-art" aria-hidden="true">
              <div className="art-sun" />
              <div className="art-shape art-shape-back" />
              <div className="art-shape art-shape-front"><span /><span /><span /></div>
              <div className="art-spark art-spark-one">✳</div><div className="art-spark art-spark-two">✦</div>
              <div className="art-label">GOOD<br />THINGS<br /><em>GATHER.</em></div>
            </div>
          </section>
          </>}

          {(page === "overview" || page === "events") && <section className="events-section">
            <div className="section-heading">
              <div><div className="section-kicker">{page === "events" ? "YOUR CALENDAR" : "YOUR LINEUP"}</div><h2>{page === "events" ? "All your events" : "Events worth showing up for"} <span className="heading-star">✳</span></h2></div>
              {page === "overview" && <button className="view-all-button" onClick={() => navigate("events")}>View all events <ArrowRight size={15} /></button>}
            </div>

            <div className="event-toolbar">
              <div className="filter-tabs" role="tablist" aria-label="Filter events">
                {filters.map((filter) => (
                  <button key={filter} role="tab" aria-selected={activeFilter === filter} className={activeFilter === filter ? "filter-tab selected" : "filter-tab"} onClick={() => setActiveFilter(filter)}>
                    {filter}<span className="filter-count">{filter === "All events" ? events.length : events.filter((event) => event.status === filter).length}</span>
                  </button>
                ))}
              </div>
              <div className="toolbar-tools">
                <label className="search-box"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find an event..." aria-label="Search events" /><kbd>⌘ K</kbd></label>
                <div className="filter-anchor"><button className={`filter-button ${statusFilterOpen ? "filter-button-active" : ""}`} onClick={() => setStatusFilterOpen((open) => !open)} aria-label="Filter events" aria-expanded={statusFilterOpen}><ListFilter size={17} /></button>{statusFilterOpen && <div className="filter-popover">{filters.map((filter) => <button key={filter} className={activeFilter === filter ? "filter-option selected" : "filter-option"} onClick={() => { setActiveFilter(filter); setStatusFilterOpen(false); }}>{filter}<span>{filter === "All events" ? events.length : events.filter((event) => event.status === filter).length}</span></button>)}</div>}</div>
              </div>
            </div>

            <div className="events-table-wrap">
              <table className="events-table">
                <thead><tr><th>EVENT</th><th>DATE &amp; TIME</th><th>LOCATION</th><th>GUESTS</th><th>STATUS</th><th aria-label="Actions" /></tr></thead>
                <tbody>
                  {loading ? (
                    <tr><td className="table-state" colSpan={6}><span className="loading-dot" /> Getting your events together...</td></tr>
                  ) : filteredEvents.length === 0 ? (
                    <tr><td className="table-state empty-state" colSpan={6}><span className="empty-icon"><CalendarDays size={20} /></span><strong>No events found</strong><span>Try a different search or create something new.</span><button className="small-create-button" onClick={openCreate}><Plus size={15} /> Create an event</button></td></tr>
                  ) : visibleEvents.map((event) => (
                    <tr key={event.id} className={`event-row${isAdmin ? "" : " event-row-readonly"}`} onClick={isAdmin ? () => openEdit(event) : undefined}>
                      <td><div className="event-cell"><span className={`event-category-icon ${categoryColors[event.category] ?? "lilac"}`}>{event.category === "Conference" ? "✳" : event.category === "Workshop" ? "◈" : event.category === "Networking" ? "✦" : event.category === "Celebration" ? "❋" : "◌"}</span><span className="event-title-wrap"><strong>{event.name}</strong><span>{event.category} <span className="table-dot">·</span> Hosted by {event.host}</span></span></div></td>
                      <td><div className="date-cell"><strong>{formatEventDate(event.date)}</strong><span>6:30 PM – 9:00 PM</span></div></td>
                      <td><div className="location-cell"><MapPin size={14} /><span>{event.location}</span></div></td>
                      <td><div className="guest-cell"><div className="guest-avatars"><span>{initials(event.host)}</span><span>+{Math.max(1, Math.round(event.attendees / 20))}</span></div><div className="guest-count"><strong>{event.attendees}<span> / {event.capacity}</span></strong><div className="progress-track"><div style={{ width: `${Math.min(100, Math.round((event.attendees / event.capacity) * 100))}%` }} /></div></div></div></td>
                      <td onClick={(clickEvent) => clickEvent.stopPropagation()}>{isAdmin ? <select className={`event-status-select status-${event.status.toLowerCase()}`} aria-label={`Change status for ${event.name}`} title="Change event status" value={event.status} onChange={(changeEvent) => void changeEventStatus(event, changeEvent.target.value as EventStatus)}>{eventStatuses.map((status) => <option key={status} value={status}>{status}</option>)}</select> : <span className={`status-pill status-${event.status.toLowerCase()}`}><i />{event.status}</span>}</td>
                      <td>{isAdmin && <button className="delete-event-button" aria-label={`Delete event ${event.name}`} title="Delete event" onClick={(clickEvent) => { clickEvent.stopPropagation(); void removeEvent(event); }}><Trash2 size={15} /><span>Delete</span></button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-footer"><span>Showing <strong>{filteredEvents.length ? `${(eventPage - 1) * pageSize + 1}–${Math.min(eventPage * pageSize, filteredEvents.length)}` : "0"}</strong> of <strong>{filteredEvents.length}</strong> events</span><div className="pagination"><button aria-label="Previous page" disabled={eventPage === 1} onClick={() => setEventPage((current) => Math.max(1, current - 1))}><ChevronLeft size={16} /></button>{Array.from({ length: eventPageCount }, (_, index) => <button key={index + 1} className={eventPage === index + 1 ? "page-current" : ""} aria-label={`Page ${index + 1}`} aria-current={eventPage === index + 1 ? "page" : undefined} onClick={() => setEventPage(index + 1)}>{index + 1}</button>)}<button aria-label="Next page" disabled={eventPage === eventPageCount} onClick={() => setEventPage((current) => Math.min(eventPageCount, current + 1))}><ChevronRight size={16} /></button></div></div>
          </section>}

          {page === "guests" && <section className="directory-section">
            <div className="section-heading directory-heading"><div><div className="section-kicker">THE PEOPLE WHO MAKE IT</div><h2>Your guest list <span className="heading-star">✳</span></h2></div><button className="primary-button" onClick={() => { if (!isAdmin) { setError("Only workspace admins can add guests."); return; } setGuestDraft({ name: "", email: "", eventId: events.find((event) => event.status !== "Completed")?.id ?? events[0]?.id ?? "" }); setGuestModalOpen(true); }} disabled={!events.length || !isAdmin} title={isAdmin ? "Add a guest" : "Only admins can change guests"}><Plus size={17} /> Add a guest</button></div>
            <div className="guest-summary-grid"><article className="guest-summary-card"><span className="guest-summary-icon mint"><Users size={17} /></span><strong>{guests.length}</strong><span>On your guest list</span></article><article className="guest-summary-card"><span className="guest-summary-icon lilac"><Check size={17} /></span><strong>{guestsGoing}</strong><span>Can't wait to come</span></article><article className="guest-summary-card"><span className="guest-summary-icon peach"><Clock3 size={17} /></span><strong>{guestResponseCount ? Math.round((guestsGoing / guestResponseCount) * 100) : 0}%</strong><span>Of replies are yes</span></article></div>
            <div className="directory-card">
              <div className="directory-card-heading">
                <div><strong>{guestStatusFilter === "Going" ? "Attending guests" : guestStatusFilter === "All" ? "All guests" : `${guestStatusFilter} guests`}</strong><span>{filteredGuests.length} {guestStatusFilter === "Going" ? "people attending" : "people"}{guestEventFilter !== "all" ? ` · ${events.find((event) => event.id === guestEventFilter)?.name ?? "Selected event"}` : " across your events"}</span></div>
                <button className="text-button" onClick={() => void loadGuests()}><ArrowRight size={14} /> Refresh list</button>
              </div>
              <div className="guest-list-toolbar">
                <div className="guest-status-tabs" role="tablist" aria-label="Filter guests by RSVP status">
                  {guestStatusFilters.map((status) => <button key={status} role="tab" aria-selected={guestStatusFilter === status} className={guestStatusFilter === status ? "guest-status-tab selected" : "guest-status-tab"} onClick={() => setGuestStatusFilter(status)}>{status === "Going" ? "Attending" : status}<span>{status === "All" ? guests.length : guests.filter((guest) => guest.status === status).length}</span></button>)}
                </div>
                <label className="guest-event-filter"><CalendarDays size={15} /><select aria-label="Filter guests by event" value={guestEventFilter} onChange={(change) => setGuestEventFilter(change.target.value)}><option value="all">All events</option>{events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}</select></label>
              </div>
              {guestLoading ? <div className="directory-empty">Gathering your guest list...</div> : filteredGuests.length ? <div className="guest-table-wrap"><table className="guest-table"><thead><tr><th>ATTENDING GUEST</th><th>EVENT</th><th>ADDED</th><th>RSVP</th><th>ACTIONS</th></tr></thead><tbody>{filteredGuests.map((guest) => { const event = events.find((item) => item.id === guest.eventId); return <tr key={guest.id}><td><div className="guest-person"><span className="guest-initials">{initials(guest.name)}</span><span><strong>{guest.name}</strong><small>{guest.email}</small></span></div></td><td><span className="guest-event-name">{event?.name ?? "Event removed"}</span></td><td>{formatEventDate(guest.addedAt)}</td>              <td><select className={`guest-status-select guest-${guest.status.toLowerCase()}`} aria-label={`RSVP for ${guest.name}`} value={guest.status} disabled={!isAdmin} onChange={(change) => void updateGuest(guest, change.target.value as GuestStatus)}>{guestStatuses.map((status) => <option key={status}>{status}</option>)}</select></td><td>{isAdmin && <button className="row-menu" aria-label={`Remove ${guest.name}`} onClick={() => void removeGuest(guest)}><Trash2 size={15} /></button>}</td></tr>; })}</tbody></table></div> : <div className="directory-empty"><Users size={22} /><strong>{guestStatusFilter === "Going" ? "No confirmed attendees yet." : "No guests match this filter."}</strong><span>{guestStatusFilter === "Going" ? "When someone replies yes, their name and event will show up here." : "Try another RSVP status or event."}</span>{guestStatusFilter === "Going" && <button className="text-button" onClick={() => setGuestStatusFilter("All")}>See all guests <ArrowRight size={14} /></button>}</div>}
            </div>
          </section>}

          {page === "explore" && <section className="explore-section">
            <div className="explore-hero">
              <img src="/images/community-event.jpg" alt="Friends gathering together outdoors" />
              <div className="explore-hero-shade" />
              <div className="explore-hero-copy"><span>MAKE ROOM FOR GOOD THINGS</span><h1>Your next favorite<br />gathering starts here.</h1><p>Choose an idea, make it yours, and find it in My events as soon as it's created.</p><button className="explore-hero-button" onClick={() => { setPage("events"); openCreate(); }}><Plus size={16} /> Start from scratch</button></div>
              <span className="explore-hero-credit">Photo: Unsplash</span>
            </div>
            <div className="explore-intro-row"><div><div className="section-kicker">A LITTLE INSPIRATION</div><h2>Good gatherings start with an idea. <span className="heading-star">✳</span></h2><p className="explore-intro">Pick a feeling. We'll help you bring the people together.</p></div><span className="idea-count">{eventIdeas.length} ideas to get you going</span></div>
            <div className="idea-grid">{eventIdeas.map((idea) => <article className="idea-card" key={idea.title}><div className="idea-photo"><img src={idea.image} alt={idea.imageAlt} loading="lazy" /><span className="idea-photo-overlay" /><span className={`idea-photo-icon ${idea.color}`}>{idea.icon}</span><span className="idea-photo-category">{idea.category}</span></div><div className="idea-card-content"><h3>{idea.title}</h3><p>{idea.description}</p><div className="idea-details"><span><MapPin size={14} />{idea.location}</span><span><Users size={14} />Up to {idea.capacity} guests</span></div><button className="idea-action" onClick={() => startFromIdea(idea)}>Create event <ArrowRight size={15} /></button></div></article>)}</div>
            <div className="explore-note"><Sparkles size={17} /><span><strong>Your idea, your way.</strong> Starting with a template fills in a few details. Edit them before saving and your new event will be waiting in <strong>My events</strong>.</span></div>
            <section className="explore-my-events"><div className="explore-events-heading"><div><div className="section-kicker">ALREADY BRINGING PEOPLE TOGETHER</div><h2>Your events, all in one place <span className="heading-star">✳</span></h2><p>Events you create here or in My events show up together.</p></div><button className="view-all-button" onClick={() => navigate("events")}>Open My events <ArrowRight size={15} /></button></div>{upcoming.length ? <div className="explore-event-grid">{upcoming.slice(0, 3).map((event) => <button className="explore-event-card" key={event.id} onClick={() => openEdit(event)}><span className="explore-event-image"><img src={eventImageFor(event)} alt="" loading="lazy" /><span className="explore-event-status">{event.status}</span></span><span className="explore-event-copy"><strong>{event.name}</strong><span><CalendarDays size={13} />{formatEventDate(event.date)}</span><span><MapPin size={13} />{event.location}</span><span className="explore-event-open">View event <ArrowRight size={14} /></span></span></button>)}</div> : <div className="explore-no-events"><CalendarDays size={19} /><span>No events in the calendar yet. Start with one of these ideas.</span><button className="text-button" onClick={() => { setPage("events"); openCreate(); }}>Create your first event <ArrowRight size={14} /></button></div>}</section>
          </section>}
          <footer className="page-footer"><span>Made for bringing people together <span>✳</span></span><span>Gathering Club © 2026</span></footer>
        </div>
      </main>

      {modalOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setModalOpen(false); }}>
        <section className="event-modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
          <div className="modal-top"><div><div className="section-kicker">{editingEvent ? "MAKE IT JUST RIGHT" : "LET'S GET TOGETHER"}</div><h2 id="modal-title">{editingEvent ? "Edit your event" : "Create an event"}</h2></div><button className="icon-button modal-close" onClick={() => setModalOpen(false)} aria-label="Close dialog"><X size={19} /></button></div>
          <p className="modal-subtitle">{editingEvent ? "A few little details can make a big difference." : "Every great gathering starts somewhere."}</p>
          <form onSubmit={(event) => void saveEvent(event)}>
            <label className="form-field full-field"><span>Event name</span><input required maxLength={100} placeholder="e.g. Sunday supper club" value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <div className="form-row">
              <label className="form-field"><span>Date</span><input type="date" required value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} /></label>
              <label className="form-field"><span>Type</span><select value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })}>{["Social", "Conference", "Workshop", "Networking", "Celebration"].map((category) => <option key={category}>{category}</option>)}</select></label>
            </div>
            <label className="form-field full-field"><span>Status</span><select value={draft.status} onChange={(event) => setDraft({ ...draft, status: event.target.value as EventStatus })}>{eventStatuses.map((status) => <option key={status}>{status}</option>)}</select><span className="field-hint">Move this event between Upcoming, Planning, and Completed.</span></label>
            <label className="form-field full-field"><span>Event place or venue</span><span className="location-input-wrap"><MapPin size={16} aria-hidden="true" /><input required maxLength={120} autoComplete="street-address" placeholder="Venue name, street address, or online" value={draft.location} onChange={(event) => setDraft({ ...draft, location: event.target.value })} /></span><span className="field-hint">Add a venue, neighborhood, full address, or enter “Online”.</span></label>
            <div className="form-row">
              <label className="form-field"><span>Guest capacity</span><input type="number" min={1} max={100000} required value={draft.capacity} onChange={(event) => setDraft({ ...draft, capacity: Number(event.target.value) })} /></label>
              <label className="form-field"><span>Going so far</span><input type="number" min={0} max={draft.capacity} required value={draft.attendees} onChange={(event) => setDraft({ ...draft, attendees: Number(event.target.value) })} /></label>
            </div>
            <label className="form-field full-field"><span>Event host</span><input maxLength={60} value={draft.host} onChange={(event) => setDraft({ ...draft, host: event.target.value })} /></label>
            <label className="form-field full-field"><span>Ticket price (INR)</span><input type="number" min={0} max={9999999.99} step="0.01" value={draft.ticketPrice} onChange={(event) => setDraft({ ...draft, ticketPrice: Number(event.target.value) })} /><span className="field-hint">Set 0 to disable ticket sales. Stripe checkout is charged in INR.</span></label>
            <div className="modal-actions">{editingEvent && isAdmin && <button type="button" className="delete-modal-button" onClick={() => void removeEvent(editingEvent)}><Trash2 size={15} /> Delete event</button>}<button type="button" className="cancel-button" onClick={() => setModalOpen(false)}>Cancel</button><button className="primary-button modal-submit" disabled={saving || !isAdmin}>{saving ? "Saving..." : <>{editingEvent ? <Check size={17} /> : <Plus size={17} />}{editingEvent ? "Save changes" : "Create event"}</>}</button></div>
          </form>
        </section>
      </div>}
      {guestModalOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setGuestModalOpen(false); }}><section className="event-modal compact-modal" role="dialog" aria-modal="true" aria-labelledby="guest-modal-title"><div className="modal-top"><div><div className="section-kicker">MAKE ROOM AT THE TABLE</div><h2 id="guest-modal-title">Add a guest</h2></div><button className="icon-button modal-close" onClick={() => setGuestModalOpen(false)} aria-label="Close dialog"><X size={19} /></button></div><p className="modal-subtitle">Keep their details and RSVP together with your event.</p><form onSubmit={(event) => void saveGuest(event)}><label className="form-field full-field"><span>Guest name</span><input autoFocus required maxLength={80} placeholder="e.g. Alex Morgan" value={guestDraft.name} onChange={(event) => setGuestDraft({ ...guestDraft, name: event.target.value })} /></label><label className="form-field full-field"><span>Email address</span><input type="email" required maxLength={254} placeholder="alex@example.com" value={guestDraft.email} onChange={(event) => setGuestDraft({ ...guestDraft, email: event.target.value })} /></label><label className="form-field full-field"><span>Event</span><select required value={selectedEventId} onChange={(event) => setGuestDraft({ ...guestDraft, eventId: event.target.value })}>{events.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><p className="guest-email-note"><Mail size={14} /> This adds them to your list; invitations are not emailed from this demo.</p><div className="modal-actions"><button type="button" className="cancel-button" onClick={() => setGuestModalOpen(false)}>Cancel</button><button className="primary-button modal-submit" disabled={savingGuest || !events.length}>{savingGuest ? "Adding..." : <><Plus size={17} /> Add guest</>}</button></div></form></section></div>}
      {settingsOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setSettingsOpen(false); }}><section className="event-modal compact-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title"><div className="modal-top"><div><div className="section-kicker">YOUR LITTLE CORNER OF GATHERING CLUB</div><h2 id="settings-title">Workspace settings</h2></div><button className="icon-button modal-close" onClick={() => setSettingsOpen(false)} aria-label="Close settings"><X size={19} /></button></div><p className="modal-subtitle">Make this space feel a little more like yours.</p><form onSubmit={saveSettings}><label className="form-field full-field"><span>Your name</span><input required maxLength={60} value={settingsDraft.displayName} onChange={(event) => setSettingsDraft({ ...settingsDraft, displayName: event.target.value })} /></label><label className="form-field full-field"><span>Workspace name</span><input required maxLength={60} value={settingsDraft.workspaceName} onChange={(event) => setSettingsDraft({ ...settingsDraft, workspaceName: event.target.value })} /></label><label className="preference-toggle"><span><strong>Event reminders</strong><small>Show helpful event updates in notifications.</small></span><input type="checkbox" checked={settingsDraft.remindersEnabled} onChange={(event) => setSettingsDraft({ ...settingsDraft, remindersEnabled: event.target.checked })} /><i /></label><div className="modal-actions"><button type="button" className="cancel-button" onClick={() => setSettingsOpen(false)}>Cancel</button><button className="primary-button modal-submit"><Check size={17} /> Save settings</button></div></form></section></div>}
      {helpOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setHelpOpen(false); }}><section className="event-modal help-modal" role="dialog" aria-modal="true" aria-labelledby="help-title"><div className="modal-top"><div><div className="section-kicker">HERE WHEN YOU NEED US</div><h2 id="help-title">A little help goes a long way.</h2></div><button className="icon-button modal-close" onClick={() => setHelpOpen(false)} aria-label="Close help center"><X size={19} /></button></div><p className="modal-subtitle">Some quick answers to help your gathering go smoothly.</p><div className="help-faqs"><details><summary>How do I create an event?</summary><p>Choose “Create an event” from Overview or My events. Add a name, date, place, and guest capacity, then save it to your calendar.</p></details><details><summary>How do I keep track of RSVPs?</summary><p>Open Guests, add people to an event, then update each person's RSVP from the guest list as you hear back.</p></details><details><summary>Can Gathering Club email invitations?</summary><p>This demo saves guest details and RSVP status but does not send emails. You can copy the event details and share them using your usual email app.</p></details></div><a className="help-contact" href="mailto:hello@gatherer.events?subject=Gathering%20Club%20help"><Mail size={16} /><span><strong>Still have a question?</strong><small>Email our friendly team</small></span><ExternalLink size={14} /></a></section></div>}
      {plansOpen && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPlansOpen(false); }}><section className="event-modal plans-modal" role="dialog" aria-modal="true" aria-labelledby="plans-title"><div className="modal-top"><div><div className="section-kicker">GROW AT YOUR OWN PACE</div><h2 id="plans-title">More room for good things.</h2></div><button className="icon-button modal-close" onClick={() => setPlansOpen(false)} aria-label="Close plans"><X size={19} /></button></div><p className="modal-subtitle">You're on the free plan. Here's what you can do right now.</p><div className="plan-card"><span className="plan-badge">YOUR PLAN</span><h3>Gathering Club Free</h3><p>Everything you need to bring your first gatherings together.</p><ul><li><Check size={15} /> Unlimited event planning</li><li><Check size={15} /> Guest list and RSVP tracking</li><li><Check size={15} /> Explore ideas and templates</li></ul><button className="primary-button" onClick={() => setPlansOpen(false)}>Sounds good <Check size={16} /></button></div><p className="plan-note">Paid plans aren't available in this demo — no surprise charges, ever.</p></section></div>}
      {toast && <div className="toast" role="status"><span className="toast-check"><Check size={15} /></span>{toast}<button onClick={() => setToast("")} aria-label="Dismiss"><X size={15} /></button></div>}
    </div>
  );
}

function formatShortDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function formatEventDate(date: string) {
  return new Date(`${date}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function daysUntil(date: string) {
  const target = new Date(`${date}T12:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.max(0, Math.ceil((target.getTime() - today.getTime()) / 86400000));
}

function getRelativeDate(date: string) {
  const days = daysUntil(date);
  return days === 0 ? "It's happening today!" : days === 1 ? "Tomorrow" : `In ${days} days`;
}

function pageTitle(page: Page) {
  return page === "events" ? "My events" : page === "guests" ? "Guests" : page === "explore" ? "Explore" : "Overview";
}

function readSettings(): UserSettings {
  try {
    const saved = window.localStorage.getItem("gatherer-settings");
    if (!saved) return defaultSettings;
    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== "object") return defaultSettings;
    const value = parsed as Partial<UserSettings>;
    return {
      displayName: typeof value.displayName === "string" && value.displayName.trim() ? value.displayName : defaultSettings.displayName,
      workspaceName: typeof value.workspaceName === "string" && value.workspaceName.trim() ? value.workspaceName : defaultSettings.workspaceName,
      remindersEnabled: typeof value.remindersEnabled === "boolean" ? value.remindersEnabled : defaultSettings.remindersEnabled,
    };
  } catch {
    return defaultSettings;
  }
}

function mutationHeaders(): HeadersInit {
  return {
    "Content-Type": "application/json",
  };
}

function readNotificationsFromStorage(): string[] {
  try {
    const saved = window.localStorage.getItem("gatherer-read-notifications");
    const parsed: unknown = saved ? JSON.parse(saved) : [];
    return Array.isArray(parsed) && parsed.every((value) => typeof value === "string") ? parsed : [];
  } catch {
    return [];
  }
}

function createNotifications(events: GathererEvent[], guests: Guest[]): NotificationItem[] {
  const upcoming = events.filter((event) => event.status !== "Completed").sort((a, b) => a.date.localeCompare(b.date));
  const nextEvent = upcoming[0];
  const items: NotificationItem[] = [];

  if (nextEvent) {
    const days = daysUntil(nextEvent.date);
    items.push({
      id: `next-${nextEvent.id}`,
      title: days <= 14 ? `${nextEvent.name} is coming up` : "Your next gathering is on the calendar",
      detail: days === 0 ? "It's happening today — take a look at the details." : `On ${formatEventDate(nextEvent.date)} · ${getRelativeDate(nextEvent.date)}`,
      event: nextEvent,
    });
  }

  const planningEvent = upcoming.find((event) => event.status === "Planning");
  if (planningEvent) {
    items.push({
      id: `planning-${planningEvent.id}`,
      title: "A little planning goes a long way",
      detail: `${planningEvent.name} is still in planning — check the details when you have a moment.`,
      event: planningEvent,
    });
  }

  const awaitingGuest = guests.find((guest) => guest.status === "Invited" && upcoming.some((event) => event.id === guest.eventId));
  if (awaitingGuest) {
    const event = events.find((item) => item.id === awaitingGuest.eventId);
    if (event) {
      items.push({
        id: `rsvp-${awaitingGuest.id}`,
        title: "An RSVP is still out there",
        detail: `${awaitingGuest.name} hasn't replied to ${event.name} yet.`,
        event,
      });
    }
  }

  return items;
}

function eventImageFor(event: GathererEvent) {
  if (event.category === "Workshop") return "/images/creative-workshop.jpg";
  if (event.category === "Social") return "/images/gathering-dinner.jpg";
  if (event.category === "Networking" || event.category === "Celebration") return "/images/creative-networking.jpg";
  return "/images/community-event.jpg";
}

function initials(name: string) {
  return name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? "").join("");
}

export default App;
