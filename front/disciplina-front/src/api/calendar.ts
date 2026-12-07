import { apiFetch } from '@/api/httpClient';

export interface CalendarEvent {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  /** ISO datetime (timed) ou YYYY-MM-DD (all-day) */
  start: string;
  end: string;
  allDay: boolean;
  /** colorId Google "1".."11" */
  colorId?: string;
  htmlLink?: string;
  hangoutLink?: string;
  /** Lien de rendez-vous saisi manuellement (visio, doc, etc.). */
  meetingLink?: string;
  /** Email de l'invité (confirmation / relance). */
  attendeeEmail?: string;
  /** Prénom de l'invité (saisie libre, utilisé par la recherche). Absent des créneaux historiques. */
  attendeeFirstName?: string;
  /** Nom de l'invité (saisie libre, utilisé par la recherche). Absent des créneaux historiques. */
  attendeeLastName?: string;
  /** Présence : 'arrived' (venu), 'noshow' (pas venu), 'postponed' (reporté), 'declined' (décliné). */
  attendance?: Attendance;
  /** Marqué comme entretien (compté dans les KPI RH). */
  isInterview?: boolean;
  /**
   * Calendrier Google d'origine : `primary` ou l'id d'un calendrier secondaire lié
   * (#1288). Les créneaux des calendriers liés sont en lecture seule.
   */
  calendarId?: string;
  /** Identifiant iCal : identique pour un même rendez-vous présent dans deux calendriers. */
  iCalUID?: string;
  /**
   * Créneau occupé par l'entretien d'un RH du même secteur (#1241) : il bloque
   * l'agenda mais ne s'édite pas depuis ici (la présence reste modifiable).
   */
  isOccupation?: boolean;
  /** Calendrier Google de l'événement d'origine d'un créneau occupé. */
  sourceCalendarId?: string;
  /** RH dont l'entretien occupe le créneau (absent pour ses propres créneaux). */
  occupationOwnerName?: string;
  /** RH propriétaire de l'entretien occupant le créneau (cible des actions de présence). */
  occupationOwnerId?: number;
  /** Événement Google d'origine du créneau occupé (absent si réservé côté candidat). */
  sourceEventId?: string;
}

export type Attendance = 'arrived' | 'noshow' | 'postponed' | 'declined';

export interface CalendarEventInput {
  summary: string;
  description?: string;
  location?: string;
  /** ISO datetime */
  start: string;
  end: string;
  colorId?: string;
  meetingLink?: string;
  /** Email de l'invité : si fourni, un mail de confirmation est envoyé à la création. */
  attendeeEmail?: string;
  /** Prénom de l'invité (optionnel, saisie libre — sert à la recherche). */
  attendeeFirstName?: string;
  /** Nom de l'invité (optionnel, saisie libre — sert à la recherche). */
  attendeeLastName?: string;
  /** Marqué comme entretien (compté dans les KPI RH). */
  isInterview?: boolean;
}

/** Couleur d'un créneau déterminée uniquement par le statut d'entretien.
 * RED pas venu, GREEN venu, PURPLE reporté, BLACK décliné, BLUE par défaut. */
export const CALENDAR_STATUS_HEX: Record<Attendance, string> = {
  noshow: '#C0152A',
  arrived: '#1A7A4A',
  postponed: '#60207E',
  declined: '#111827',
};

/** BLUE par défaut (aucun statut). */
export const DEFAULT_CALENDAR_HEX = '#1130A7';

export function calendarHex(attendance?: Attendance): string {
  return (attendance && CALENDAR_STATUS_HEX[attendance]) || DEFAULT_CALENDAR_HEX;
}

export interface CalendarUser {
  id: number;
  firstName: string;
  lastName: string;
  role: string;
  /** Secteurs assignés (pour cocher par défaut les agendas du même secteur). */
  sectors: string[];
  connected: boolean;
  isSelf: boolean;
  /** Calendriers Google secondaires liés par l'utilisateur (seulement pour soi). */
  sources?: CalendarSource[];
}

/** Calendrier Google secondaire lié à l'agenda interne. */
export interface CalendarSource {
  calendarId: string;
  label: string;
  color: string | null;
  /** `owner`/`writer` = peut recevoir des créneaux ; `reader` = affichage seul. */
  accessRole: string;
  /** Clé opaque des liens de réservation (`?cal=…`). */
  shareKey: string;
}

/** Entrée de `calendarList.list` : un calendrier du compte Google connecté. */
export interface AvailableCalendar {
  id: string;
  summary: string;
  color: string | null;
  /** `owner` | `writer` | `reader` | `freeBusyReader`. */
  accessRole: string;
  primary: boolean;
}

export class CalendarNotConnectedError extends Error {}

async function calFetch(path: string, init?: RequestInit): Promise<Response> {
  const res = await apiFetch(`/api/calendar${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 409) throw new CalendarNotConnectedError('Google Calendar non connecté');
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.error ?? `Requête calendrier échouée (${res.status})`);
  }
  return res;
}

export async function fetchCalendarUsers(): Promise<CalendarUser[]> {
  const res = await calFetch('/users');
  return ((await res.json()) as { users: CalendarUser[] }).users;
}

export async function fetchCalendarEvents(
  timeMin: Date,
  timeMax: Date,
  userId?: number,
): Promise<CalendarEvent[]> {
  const params = new URLSearchParams({ timeMin: timeMin.toISOString(), timeMax: timeMax.toISOString() });
  if (userId != null) params.set('userId', String(userId));
  const res = await calFetch(`/events?${params}`);
  const data = (await res.json()) as { events: CalendarEvent[] };
  return data.events;
}

/**
 * `?userId=` cible l'agenda d'un autre RH/responsable (défaut : le sien) ;
 * `?calendarId=` cible un calendrier secondaire lié (défaut : principal).
 */
function ownerQuery(ownerId?: number, calendarId?: string): string {
  const params = new URLSearchParams();
  if (ownerId != null) params.set('userId', String(ownerId));
  if (calendarId && calendarId !== 'primary') params.set('calendarId', calendarId);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

export async function createCalendarEvent(input: CalendarEventInput, ownerId?: number, calendarId?: string): Promise<CalendarEvent> {
  const res = await calFetch(`/events${ownerQuery(ownerId, calendarId)}`, { method: 'POST', body: JSON.stringify(input) });
  return ((await res.json()) as { event: CalendarEvent }).event;
}

export async function updateCalendarEvent(id: string, input: CalendarEventInput, ownerId?: number, calendarId?: string): Promise<CalendarEvent> {
  const res = await calFetch(`/events/${id}${ownerQuery(ownerId, calendarId)}`, { method: 'PATCH', body: JSON.stringify(input) });
  return ((await res.json()) as { event: CalendarEvent }).event;
}

export async function deleteCalendarEvent(id: string, ownerId?: number, calendarId?: string): Promise<void> {
  await calFetch(`/events/${id}${ownerQuery(ownerId, calendarId)}`, { method: 'DELETE' });
}

/** Marque la présence de l'invité. 'noshow' déclenche un mail de relance avec le lien de réservation. */
export async function setEventAttendance(id: string, status: Attendance, ownerId?: number, calendarId?: string): Promise<CalendarEvent> {
  const res = await calFetch(`/events/${id}/attendance${ownerQuery(ownerId, calendarId)}`, { method: 'PATCH', body: JSON.stringify({ status }) });
  return ((await res.json()) as { event: CalendarEvent }).event;
}

/**
 * « Reporté » d'un entretien : déplace le créneau à la nouvelle date/heure (`start`/`end`
 * ISO) puis le marque reporté côté serveur.
 */
export async function reportCalendarEvent(id: string, start: string, end: string, ownerId?: number, calendarId?: string): Promise<CalendarEvent> {
  const res = await calFetch(`/events/${id}/report${ownerQuery(ownerId, calendarId)}`, { method: 'PATCH', body: JSON.stringify({ start, end }) });
  return ((await res.json()) as { event: CalendarEvent }).event;
}

/** Calendriers du compte Google connecté, pour le sélecteur « ajouter un calendrier ». */
export async function fetchAvailableCalendars(): Promise<AvailableCalendar[]> {
  const res = await calFetch('/calendars');
  return ((await res.json()) as { calendars: AvailableCalendar[] }).calendars;
}

/** Lie un calendrier secondaire du compte (affiché ensuite en lecture seule). */
export async function addCalendarSource(calendarId: string): Promise<CalendarSource> {
  const res = await calFetch('/sources', { method: 'POST', body: JSON.stringify({ calendarId }) });
  return ((await res.json()) as { source: CalendarSource }).source;
}

/** Délie un calendrier secondaire. */
export async function removeCalendarSource(calendarId: string): Promise<void> {
  await calFetch(`/sources/${encodeURIComponent(calendarId)}`, { method: 'DELETE' });
}
