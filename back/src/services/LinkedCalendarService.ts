import { CalendarEvent, CalendarSummary, GoogleCalendarService } from '../external/google/calendar.service';
import { UserCalendarSource, UserCalendarSourceRepository } from '../repositories/mysql/UserCalendarSourceRepository';

/** Nombre maximum de calendriers liés par utilisateur (borne le fan-out Google). */
export const MAX_LINKED_CALENDARS = 10;

/** Calendrier lié tel qu'exposé à l'API (pas d'id utilisateur : c'est le sien). */
export type LinkedCalendar = Pick<UserCalendarSource, 'calendarId' | 'label' | 'color'>;

export class LinkedCalendarNotFoundError extends Error {}
export class LinkedCalendarLimitError extends Error {}

function toLinkedCalendar(source: UserCalendarSource): LinkedCalendar {
    return { calendarId: source.calendarId, label: source.label, color: source.color };
}

/**
 * Calendriers Google secondaires liés à l'agenda interne d'un utilisateur (#1288).
 *
 * Le calendrier principal reste toujours affiché ; ces liaisons ajoutent des
 * calendriers supplémentaires du **même compte Google** (calendrier secondaire
 * possédé, ou partagé avec le compte / une de ses adresses alias). Ils sont
 * exposés en **lecture seule** : toutes les écritures de l'agenda visent
 * `primary`.
 */
export class LinkedCalendarService {
    private repo = new UserCalendarSourceRepository();

    async list(userId: number): Promise<LinkedCalendar[]> {
        return (await this.repo.findByUserId(userId)).map(toLinkedCalendar);
    }

    /**
     * Lie un des calendriers du compte connecté. `available` vient de
     * `GoogleCalendarService.listCalendars()` : on refuse un id qui n'y figure
     * pas, pour ne pas stocker un calendrier arbitraire (l'utilisateur n'y a pas
     * accès, ou l'id est erroné).
     */
    async link(userId: number, calendarId: string, available: CalendarSummary[]): Promise<LinkedCalendar> {
        const calendar = available.find((item) => item.id === calendarId);
        if (!calendar || calendar.primary) {
            throw new LinkedCalendarNotFoundError('Calendrier introuvable sur ce compte Google');
        }
        // `freeBusyReader` ne donne pas accès aux événements : rien à afficher.
        if (calendar.accessRole === 'freeBusyReader') {
            throw new LinkedCalendarNotFoundError('Ce calendrier ne partage pas ses événements');
        }
        const current = await this.repo.findByUserId(userId);
        if (!current.some((source) => source.calendarId === calendarId) && current.length >= MAX_LINKED_CALENDARS) {
            throw new LinkedCalendarLimitError(`Vous ne pouvez pas lier plus de ${MAX_LINKED_CALENDARS} calendriers`);
        }
        const source: UserCalendarSource = {
            userId,
            calendarId,
            label: calendar.summary,
            color: calendar.color,
        };
        await this.repo.upsert(source);
        return toLinkedCalendar(source);
    }

    /** Délie un calendrier (no-op s'il n'était pas lié). Le calendrier principal n'est jamais lié. */
    async unlink(userId: number, calendarId: string): Promise<void> {
        await this.repo.remove(userId, calendarId);
    }

    /**
     * Ids Google des calendriers liés, pour les appels qui doivent couvrir tous
     * les agendas de l'utilisateur (ex. disponibilités de la page de réservation).
     */
    async calendarIds(userId: number): Promise<string[]> {
        return (await this.repo.findByUserId(userId)).map((source) => source.calendarId);
    }

    /** Récupère les événements d'un calendrier lié ; une liaison devenue invalide est ignorée. */
    async listEvents(
        calendar: GoogleCalendarService,
        calendarId: string,
        timeMin: string,
        timeMax: string,
        onError: (error: unknown, calendarId: string) => void,
    ): Promise<CalendarEvent[]> {
        try {
            return await calendar.listEvents(timeMin, timeMax, calendarId);
        } catch (error) {
            onError(error, calendarId);
            return [];
        }
    }
}
