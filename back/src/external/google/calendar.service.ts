import { google, Auth, calendar_v3 } from 'googleapis';
import { googleOAuth, GoogleOAuthClient } from './oauth-client';
import { GoogleTokens, GoogleTokenRefreshHandler } from './types';

export interface CalendarEvent {
    id: string;
    summary: string;
    description?: string;
    location?: string;
    /** ISO datetime (timed event) ou date YYYY-MM-DD (all-day) */
    start: string;
    end: string;
    allDay: boolean;
    /** colorId Google Calendar "1".."11" */
    colorId?: string;
    htmlLink?: string;
    hangoutLink?: string;
    /** Lien de rendez-vous saisi manuellement (visio, doc, etc.). */
    meetingLink?: string;
    /** Email de l'invité (pour confirmation / relance). */
    attendeeEmail?: string;
    /** Prénom de l'invité (saisie libre, sert à la recherche). Absent sur les créneaux antérieurs à l'ajout du champ. */
    attendeeFirstName?: string;
    /** Nom de l'invité (saisie libre, sert à la recherche). Absent sur les créneaux antérieurs à l'ajout du champ. */
    attendeeLastName?: string;
    /** Présence de l'invité : 'arrived' (venu), 'noshow' (pas venu), 'postponed' (reporté) ou 'declined' (décliné). */
    attendance?: Attendance;
    /** Marqué comme entretien (compté dans les KPI RH). */
    isInterview?: boolean;
    /** Id de la SA (séquence d'accompagnement) à l'origine de l'événement, si applicable. */
    saSequenceId?: string;
    /** Id de l'alternant de la SA, pour lier l'événement à sa fiche. */
    saAlternantId?: string;
    /**
     * Calendrier Google d'origine : `'primary'` ou l'id d'un calendrier lié
     * (`user_calendar_sources`). Les écritures ne visent que `'primary'`.
     */
    calendarId?: string;
    /**
     * Identifiant iCal de l'événement : identique d'un calendrier à l'autre pour
     * un même rendez-vous, sert à dédoublonner quand plusieurs calendriers sont
     * fusionnés. Absent pour certains événements (imports, créneaux occupés).
     */
    iCalUID?: string;
}

/** Calendrier Google visible par le compte connecté (`calendarList.list`). */
export interface CalendarSummary {
    id: string;
    /** Libellé affiché (`summaryOverride` s'il est défini, sinon `summary`). */
    summary: string;
    /** Couleur de fond du calendrier côté Google, si connue. */
    color: string | null;
    /** `owner` | `writer` | `reader` | `freeBusyReader`. */
    accessRole: string;
    primary: boolean;
}

/** Statut de présence stocké sur l'event. */
export type Attendance = 'arrived' | 'noshow' | 'postponed' | 'declined';

/** Tous les statuts de présence reconnus (les valeurs inconnues sont ignorées à la lecture). */
export const ATTENDANCES: readonly Attendance[] = ['arrived', 'noshow', 'postponed', 'declined'];

export interface CalendarEventInput {
    summary: string;
    description?: string;
    location?: string;
    /** ISO datetime */
    start: string;
    end: string;
    colorId?: string;
    /** Lien de rendez-vous saisi manuellement. */
    meetingLink?: string;
    /** Email de l'invité (pour confirmation / relance). */
    attendeeEmail?: string;
    /** Prénom de l'invité (optionnel, saisie libre). */
    attendeeFirstName?: string;
    /** Nom de l'invité (optionnel, saisie libre). */
    attendeeLastName?: string;
    /** Marqué comme entretien (compté dans les KPI RH). */
    isInterview?: boolean;
    /**
     * Statut de présence à écrire. Omis par défaut : un PATCH sans ce champ laisse
     * le statut existant intact (seul le report d'entretien le renseigne).
     */
    attendance?: Attendance;
    /** Invités (réservation publique). */
    attendees?: { email: string; displayName?: string }[];
    /** Événement journée entière : `start`/`end` sont des dates `YYYY-MM-DD`. */
    allDay?: boolean;
    /** Id de la SA (séquence d'accompagnement) à l'origine de l'événement. */
    saSequenceId?: string;
    /** Id de l'alternant de la SA. */
    saAlternantId?: string;
}

/** Intervalle occupé renvoyé par l'API freebusy. */
export interface BusyInterval {
    start: string;
    end: string;
}

/** Clé extendedProperties.private pour stocker le lien de rendez-vous. */
const MEETING_LINK_KEY = 'meetingLink';
/** Clé extendedProperties.private pour l'email de l'invité. */
const ATTENDEE_EMAIL_KEY = 'attendeeEmail';
/** Clé extendedProperties.private pour le prénom de l'invité. */
const ATTENDEE_FIRST_NAME_KEY = 'attendeeFirstName';
/** Clé extendedProperties.private pour le nom de l'invité. */
const ATTENDEE_LAST_NAME_KEY = 'attendeeLastName';
/** Clé extendedProperties.private pour le statut de présence. */
const ATTENDANCE_KEY = 'attendance';
/** Clé extendedProperties.private marquant un entretien (KPI). */
const IS_INTERVIEW_KEY = 'isInterview';
/** Clé extendedProperties.private reliant l'événement à une SA (séquence d'accompagnement). */
const SA_SEQUENCE_ID_KEY = 'saSequenceId';
/** Clé extendedProperties.private reliant l'événement à l'alternant de la SA. */
const SA_ALTERNANT_ID_KEY = 'saAlternantId';

export class GoogleCalendarService {
    private calendar: calendar_v3.Calendar;

    constructor(auth: Auth.OAuth2Client) {
        this.calendar = google.calendar({ version: 'v3', auth });
    }

    static fromTokens(
        creds: GoogleTokens,
        onRefresh?: GoogleTokenRefreshHandler,
        oauth: GoogleOAuthClient = googleOAuth,
    ): GoogleCalendarService {
        return new GoogleCalendarService(oauth.forCredentials(creds, onRefresh));
    }

    async listEvents(timeMin: string, timeMax: string, calendarId = 'primary'): Promise<CalendarEvent[]> {
        const response = await this.calendar.events.list({
            calendarId,
            timeMin,
            timeMax,
            singleEvents: true,
            orderBy: 'startTime',
            maxResults: 2500,
        });

        return (response.data.items ?? []).map((event) => toCalendarEvent(event, calendarId));
    }

    /**
     * Calendriers accessibles avec le compte connecté (principal, secondaires
     * possédés, ceux partagés avec le compte ou l'une de ses adresses alias).
     * Sert au sélecteur « ajouter un calendrier ».
     */
    async listCalendars(): Promise<CalendarSummary[]> {
        const response = await this.calendar.calendarList.list({ maxResults: 100, showDeleted: false });
        return (response.data.items ?? [])
            .filter((item): item is calendar_v3.Schema$CalendarListEntry & { id: string } => Boolean(item.id))
            .map((item) => ({
                id: item.id,
                summary: item.summaryOverride || item.summary || item.id,
                color: item.backgroundColor ?? null,
                accessRole: item.accessRole ?? 'reader',
                primary: Boolean(item.primary),
            }));
    }

    /**
     * Événements dont l'email d'invité (propriété privée `attendeeEmail`) correspond
     * exactement, du plus ancien au plus récent. Sert au dédoublonnage KPI : un seul
     * rendez-vous compté par candidat (le premier).
     */
    async listEventsByAttendeeEmail(
        email: string,
        timeMin: string,
        timeMax: string,
        calendarId = 'primary',
    ): Promise<CalendarEvent[]> {
        const response = await this.calendar.events.list({
            calendarId,
            timeMin,
            timeMax,
            singleEvents: true,
            orderBy: 'startTime',
            privateExtendedProperty: [`${ATTENDEE_EMAIL_KEY}=${email}`],
            maxResults: 50,
        });

        return (response.data.items ?? []).map((event) => toCalendarEvent(event, calendarId));
    }

    async createEvent(
        input: CalendarEventInput,
        sendUpdates: 'all' | 'none' = 'none',
        calendarId = 'primary',
    ): Promise<CalendarEvent> {
        const response = await this.calendar.events.insert({
            calendarId,
            sendUpdates,
            requestBody: toRequestBody(input),
        });
        return toCalendarEvent(response.data, calendarId);
    }

    /**
     * Intervalles occupés du calendrier principal et, si fournis, des calendriers
     * liés (`user_calendar_sources`). Une réservation qui ignore un calendrier lié
     * peut se superposer à un rendez-vous qui y figure.
     */
    async freeBusy(timeMin: string, timeMax: string, linkedCalendarIds: string[] = []): Promise<BusyInterval[]> {
        const ids = ['primary', ...linkedCalendarIds.filter((id) => id && id !== 'primary')];
        const response = await this.calendar.freebusy.query({
            requestBody: { timeMin, timeMax, items: ids.map((id) => ({ id })) },
        });
        // La réponse est indexée par calendarId (ou adresse du compte pour `primary`) :
        // on aplatit, en dédoublonnant un rendez-vous présent dans plusieurs calendriers.
        const seen = new Set<string>();
        const busy: BusyInterval[] = [];
        for (const entry of Object.values(response.data.calendars ?? {})) {
            for (const interval of entry?.busy ?? []) {
                const key = `${interval.start}|${interval.end}`;
                if (seen.has(key)) continue;
                seen.add(key);
                busy.push({ start: interval.start ?? '', end: interval.end ?? '' });
            }
        }
        return busy;
    }

    async updateEvent(eventId: string, input: CalendarEventInput, calendarId = 'primary'): Promise<CalendarEvent> {
        const response = await this.calendar.events.patch({
            calendarId,
            eventId,
            requestBody: toRequestBody(input),
        });
        return toCalendarEvent(response.data, calendarId);
    }

    async deleteEvent(eventId: string, calendarId = 'primary'): Promise<void> {
        await this.calendar.events.delete({ calendarId, eventId });
    }

    async getEvent(eventId: string, calendarId = 'primary'): Promise<CalendarEvent> {
        const response = await this.calendar.events.get({ calendarId, eventId });
        return toCalendarEvent(response.data, calendarId);
    }

    /** Patche uniquement le statut de présence (sans toucher aux autres champs). */
    async setAttendance(eventId: string, attendance: Attendance, calendarId = 'primary'): Promise<CalendarEvent> {
        const response = await this.calendar.events.patch({
            calendarId,
            eventId,
            requestBody: { extendedProperties: { private: { [ATTENDANCE_KEY]: attendance } } },
        });
        return toCalendarEvent(response.data, calendarId);
    }
}

function toRequestBody(input: CalendarEventInput): calendar_v3.Schema$Event {
    return {
        summary: input.summary,
        description: input.description,
        location: input.location,
        start: input.allDay ? { date: input.start } : { dateTime: input.start },
        end: input.allDay ? { date: input.end } : { dateTime: input.end },
        colorId: input.colorId,
        attendees: input.attendees,
        extendedProperties: {
            private: {
                [MEETING_LINK_KEY]: input.meetingLink ?? '',
                [ATTENDEE_EMAIL_KEY]: input.attendeeEmail ?? '',
                [ATTENDEE_FIRST_NAME_KEY]: input.attendeeFirstName ?? '',
                [ATTENDEE_LAST_NAME_KEY]: input.attendeeLastName ?? '',
                [IS_INTERVIEW_KEY]: input.isInterview ? '1' : '',
                [SA_SEQUENCE_ID_KEY]: input.saSequenceId ?? '',
                [SA_ALTERNANT_ID_KEY]: input.saAlternantId ?? '',
                // Absent = ne pas toucher au statut existant (cf. setAttendance).
                ...(input.attendance ? { [ATTENDANCE_KEY]: input.attendance } : {}),
            },
        },
    };
}

function parseAttendance(raw: unknown): Attendance | undefined {
    return typeof raw === 'string' && (ATTENDANCES as readonly string[]).includes(raw)
        ? (raw as Attendance)
        : undefined;
}

function toCalendarEvent(e: calendar_v3.Schema$Event, calendarId = 'primary'): CalendarEvent {
    const allDay = Boolean(e.start?.date);
    return {
        id: e.id ?? '',
        summary: e.summary ?? '(Sans titre)',
        description: e.description ?? undefined,
        location: e.location ?? undefined,
        start: e.start?.dateTime ?? e.start?.date ?? '',
        end: e.end?.dateTime ?? e.end?.date ?? '',
        allDay,
        colorId: e.colorId ?? undefined,
        htmlLink: e.htmlLink ?? undefined,
        hangoutLink: e.hangoutLink ?? undefined,
        meetingLink: e.extendedProperties?.private?.[MEETING_LINK_KEY] || undefined,
        attendeeEmail: e.extendedProperties?.private?.[ATTENDEE_EMAIL_KEY] || undefined,
        attendeeFirstName: e.extendedProperties?.private?.[ATTENDEE_FIRST_NAME_KEY] || undefined,
        attendeeLastName: e.extendedProperties?.private?.[ATTENDEE_LAST_NAME_KEY] || undefined,
        attendance: parseAttendance(e.extendedProperties?.private?.[ATTENDANCE_KEY]),
        isInterview: e.extendedProperties?.private?.[IS_INTERVIEW_KEY] === '1',
        saSequenceId: e.extendedProperties?.private?.[SA_SEQUENCE_ID_KEY] || undefined,
        saAlternantId: e.extendedProperties?.private?.[SA_ALTERNANT_ID_KEY] || undefined,
        calendarId,
        iCalUID: e.iCalUID ?? undefined,
    };
}
