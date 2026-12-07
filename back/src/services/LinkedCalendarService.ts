import { CalendarEvent, CalendarSummary, GoogleCalendarService } from '../external/google/calendar.service';
import { logger } from '../external/logger';
import {
    UserCalendarSource,
    UserCalendarSourceRepository,
    newCalendarShareKey,
} from '../repositories/mysql/UserCalendarSourceRepository';

/** Nombre maximum de calendriers liés par utilisateur (borne le fan-out Google). */
export const MAX_LINKED_CALENDARS = 10;

/** Calendrier lié tel qu'exposé à l'API (pas d'id utilisateur : c'est le sien). */
export type LinkedCalendar = Pick<UserCalendarSource, 'calendarId' | 'label' | 'color' | 'accessRole' | 'shareKey'>;

export class LinkedCalendarNotFoundError extends Error {}
export class LinkedCalendarLimitError extends Error {}
/** Calendrier partagé en lecture seule côté Google : un créneau ne peut pas y être posé. */
export class LinkedCalendarReadOnlyError extends Error {}

/** Seuls `owner` et `writer` autorisent l'écriture (création / modification d'événement). */
export function isWritableCalendarRole(accessRole: string): boolean {
    return accessRole === 'owner' || accessRole === 'writer';
}

function toLinkedCalendar(source: UserCalendarSource): LinkedCalendar {
    return {
        calendarId: source.calendarId,
        label: source.label,
        color: source.color,
        accessRole: source.accessRole,
        shareKey: source.shareKey,
    };
}

/**
 * Calendriers Google secondaires liés à l'agenda interne d'un utilisateur (#1288).
 *
 * Le calendrier principal reste toujours affiché ; ces liaisons ajoutent des
 * calendriers supplémentaires du **même compte Google** (calendrier secondaire
 * possédé, ou partagé avec le compte / une de ses adresses alias). Ils peuvent
 * recevoir des créneaux quand Google en donne le droit (`owner`/`writer`).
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
            accessRole: calendar.accessRole,
            shareKey: current.find((row) => row.calendarId === calendarId)?.shareKey ?? newCalendarShareKey(),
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

    /**
     * Calendrier cible d'une écriture : `primary` (défaut) ou un calendrier lié
     * **modifiable** de l'utilisateur. Renvoie null si l'id n'est pas lié.
     */
    async resolveWritable(userId: number, calendarId: string | undefined): Promise<string | null> {
        const requested = calendarId && calendarId.trim() ? calendarId.trim() : 'primary';
        if (requested === 'primary') return 'primary';
        const source = (await this.repo.findByUserId(userId)).find((row) => row.calendarId === requested);
        if (!source) return null;
        if (!isWritableCalendarRole(source.accessRole)) {
            throw new LinkedCalendarReadOnlyError(
                'Ce calendrier est partagé en lecture seule : impossible d’y poser un créneau',
            );
        }
        return source.calendarId;
    }

    /** Calendrier cible d'un lien de réservation public (`?cal=<shareKey>`), ou `primary`. */
    async resolveSharedTarget(userId: number, shareKey: string | undefined): Promise<string> {
        const key = shareKey?.trim();
        if (!key) return 'primary';
        const source = await this.repo.findByShareKey(userId, key);
        if (!source) return 'primary';
        if (!isWritableCalendarRole(source.accessRole)) return 'primary';
        return source.calendarId;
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

    /**
     * Comme `listEvents`, mais pour les calendriers d'un utilisateur : les
     * erreurs sont journalisées et un calendrier en échec ne casse pas les
     * autres (agenda, KPI).
     */
    async listEventsForUser(
        calendar: GoogleCalendarService,
        userId: number,
        timeMin: string,
        timeMax: string,
    ): Promise<CalendarEvent[]> {
        const sources = await this.list(userId);
        const batches = await Promise.all(
            sources.map((source) =>
                this.listEvents(calendar, source.calendarId, timeMin, timeMax, (err, calendarId) => {
                    logger.warn({ err, userId, calendarId }, 'Linked Google calendar unavailable, skipping its events');
                }),
            ),
        );
        return batches.flat();
    }
}
