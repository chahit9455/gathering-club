export type EventStatus = "Upcoming" | "Planning" | "Completed";

export interface GathererEvent {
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
}

export interface PublicGathererEvent extends GathererEvent {
  availableTickets: number;
}

export type EventInput = Omit<GathererEvent, "id" | "status"> & { status?: EventStatus };
