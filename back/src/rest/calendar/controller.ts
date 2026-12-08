import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { UserService } from '../../services/UserService';
import {
    GoogleCalendarService,
    CalendarEvent,
    CalendarEventInput,
    Attendance,
    ATTENDANCES,
} from '../../external/google/calendar.service';
import { JobRole, Permission, User } from '../../types/user.types';
import { logger } from '../../external/logger';
import { env } from '../../config/env';
import { BookingService } from '../booking/service';
import { sendRdvConfirmation, sendNoShowRebooking, sendRdvPostponed } from './notifications';
import { RhKpiService } from '../../services/RhKpiService';
import { primarySector, shareSector } from '../../utils/sector';
import { hasMinPermission } from '../../graphql/authGuard';
import { isValidEmail } from '../../services/validation';
import { SlotOccupation, SlotOccupationRepository } from '../../repositories/mysql/SlotOccupationRepository';
import {
    LinkedCalendar,
    LinkedCalendarLimitError,
    LinkedCalendarNotFoundError,
    LinkedCalendarReadOnlyError,
    LinkedCalendarService,
} from '../../services/LinkedCalendarService';

const userService = new UserService();
const bookingService = new BookingService();
const rhKpiService = new RhKpiService();
const occupationRepository = new SlotOccupationRepository();
const linkedCalendarService = new LinkedCalendarService();

/**
 * Créneau exposé par `GET /api/calendar/events` : un événement Google, ou un
 * créneau occupé par l'entretien d'un RH du même secteur (`isOccupation`).
 */
export interface CalendarEventView extends CalendarEvent {
    /** Créneau bloqué par l'entretien d'un collègue : non modifiable depuis l'agenda. */
    isOccupation?: boolean;
    /** RH dont l'entretien occupe le créneau (absent pour ses propres créneaux). */
    occupationOwnerName?: string;
    /** Id du RH propriétaire de l'entretien : cible des actions (présence) depuis l'agenda des collègues. */
    occupationOwnerId?: number;
    /**
     * Événement Google d'origine du créneau occupé. Absent pour un entretien
     * réservé côté candidat (aucun événement Google), qui reste non modifiable.
     */
    sourceEventId?: string;
    /** Calendrier Google de l'événement d'origine (cible des actions de présence/report). */
    sourceCalendarId?: string;
}

/**
 * Delta KPI pour une transition de présence old→next.
 * Chaque statut crédite son compteur : « venu » (interviews_attended),
 * « pas venu » (interviews_noshow), « reporté » (interviews_postponed),
 * « décliné » (interviews_declined). Le venu peut aussi venir de la création
 * d'un dossier candidat (cf. resolver createCandidate), les deux sont
 * cumulatifs (l'un n'exclut pas l'autre).
 *
 * Un même email d'invité ne compte qu'une fois : seul son premier rendez-vous
 * (par date de début) alimente les KPI, pour ne pas cumuler deux catégories de
 * présence pour un même candidat (cf. `isFirstMeetingForEmail`).
 */
export const ATTENDANCE_KPI_COLUMN: Record<Attendance, string> = {
    arrived: 'interviews_attended',
    noshow: 'interviews_noshow',
    postponed: 'interviews_postponed',
    declined: 'interviews_declined',
};

function attendanceDelta(old: Attendance | undefined, next: Attendance): Record<string, number> {
    if (old === next) return {};
    const delta: Record<string, number> = {};
    if (old) {
        const col = ATTENDANCE_KPI_COLUMN[old];
        if (col) delta[col] = (delta[col] ?? 0) - 1;
    }
    const nextCol = ATTENDANCE_KPI_COLUMN[next];
    if (nextCol) delta[nextCol] = (delta[nextCol] ?? 0) + 1;
    return delta;
}

/** Jour calendaire (UTC) d'une date ISO, pour détecter un changement de bucket. */
function dayKey(iso: string): string {
    return new Date(iso).toISOString().slice(0, 10);
}

/** Rôles dont on peut consulter l'agenda en lecture dans l'espace RH. */
const VIEWABLE_ROLES: JobRole[] = [JobRole.RH];

/**
 * Détecte une erreur d'authentification Google (token révoqué, expiré sans refresh,
 * compte non lié). Dans ce cas l'agenda doit être traité comme « non connecté »
 * plutôt que comme une panne Google (502).
 */
export function isGoogleAuthError(error: unknown): boolean {
    const e = error as { code?: number | string; response?: { status?: number }; message?: string };
    const status = typeof e?.code === 'number' ? e.code : e?.response?.status;
    if (status === 401) return true;
    return /invalid_grant|invalid_credentials|invalid_rapt|unauthorized_client|no access, refresh token/i.test(
        String(e?.message ?? ''),
    );
}

/**
 * Répond à une erreur d'appel Calendar : 409 « non connecté » si le token Google
 * est invalide (et purge les tokens périmés pour que `connected` redevienne fiable),
 * sinon 502 avec le message métier fourni.
 */
async function replyCalendarError(res: Response, error: unknown, ownerId: number, fallback: string): Promise<void> {
    if (isGoogleAuthError(error)) {
        logger.warn({ err: error, ownerId }, 'Google tokens invalid, marking calendar as disconnected');
        await userService.updateGoogleTokens(ownerId, null, null).catch(() => undefined);
        res.status(409).json({ error: 'Compte Google non connecté ou accès expiré. Reconnectez le compte Google.' });
        return;
    }
    logger.error({ err: error, ownerId }, fallback);
    res.status(502).json({ error: fallback });
}

function calendarForUser(user: User): GoogleCalendarService {
    return GoogleCalendarService.fromTokens(
        { access_token: user.oauthToken ?? undefined, refresh_token: user.refreshToken ?? undefined },
        userService.googleTokenPersister(user.id),
    );
}

/** Résout le service Calendar pour l'utilisateur courant, ou renvoie 409 si non connecté. */
async function resolveCalendar(req: AuthRequest, res: Response): Promise<GoogleCalendarService | null> {
    const user = await userService.findById(Number(req.user.id));
    if (!user || !user.oauthToken) {
        res.status(409).json({ error: 'Google Calendar non connecté pour cet utilisateur' });
        return null;
    }
    return calendarForUser(user);
}

/**
 * Résout l'utilisateur propriétaire du calendrier ciblé par une écriture.
 * `userId` (query) absent ou = soi → soi-même. Sinon la cible doit être un
 * RH/responsable connecté : tout RH/responsable/admin (déjà filtré par la route)
 * peut créer/modifier un créneau sur l'agenda d'un autre RH/responsable.
 * Renvoie null après avoir répondu (400/403/409) en cas de cible invalide.
 */
async function resolveOwner(req: AuthRequest, res: Response): Promise<User | null> {
    const selfId = Number(req.user.id);
    const requestedId = typeof req.query.userId === 'string' ? Number(req.query.userId) : selfId;
    if (!Number.isFinite(requestedId)) {
        res.status(400).json({ error: 'userId invalide' });
        return null;
    }
    if (requestedId === selfId) {
        const self = await userService.findById(selfId);
        if (!self || !self.oauthToken) {
            res.status(409).json({ error: 'Google Calendar non connecté pour cet utilisateur' });
            return null;
        }
        return self;
    }
    const target = await userService.findById(requestedId);
    if (!target || !VIEWABLE_ROLES.includes(target.role)) {
        res.status(403).json({ error: 'Agenda non modifiable' });
        return null;
    }
    // Même règle que la lecture : un RH « employé » n'écrit que sur les agendas des
    // RH partageant au moins un de ses secteurs (RESPONSABLE+ agit sur tout le monde).
    const actor = await userService.findById(selfId);
    if (actor && !hasMinPermission(actor, Permission.RESPONSABLE) && !shareSector(actor.sectors, target.sectors)) {
        res.status(403).json({ error: 'Agenda non modifiable' });
        return null;
    }
    if (!target.oauthToken) {
        res.status(409).json({ error: 'Agenda non connecté' });
        return null;
    }
    return target;
}

/**
 * Refuse (409) de poser un entretien sur un créneau déjà occupé par l'entretien
 * d'un RH partageant un secteur avec le propriétaire de l'agenda (#1241).
 * Renvoie false après avoir répondu.
 */
async function ensureSlotFree(owner: User, start: string, end: string, res: Response): Promise<boolean> {
    const conflicts = await occupationRepository.findPeerOverlapping(owner.id, start, end);
    if (conflicts.length === 0) return true;
    const other = conflicts[0].ownerName;
    res.status(409).json({
        error: other
            ? `Créneau déjà réservé par un entretien de ${other} (même secteur)`
            : 'Créneau déjà réservé par un entretien d’un collègue de votre secteur',
    });
    return false;
}

/**
 * Répercute un entretien dans `calendar_slot_occupations` : le créneau est bloqué
 * pour les RH du même secteur (page de réservation, créneaux candidat) et affiché
 * comme occupé dans leur agenda. Un créneau repassé en « autre » ou supprimé
 * libère le blocage. Best-effort : l'événement Google reste la source de vérité.
 */
async function syncOccupation(
    owner: User,
    event: CalendarEvent,
    start: string,
    end: string,
    isInterview: boolean,
    calendarId: string,
): Promise<void> {
    try {
        if (!isInterview) {
            await occupationRepository.deleteForEvent(owner.id, event.id, calendarId);
            return;
        }
        await occupationRepository.replaceForEvent({
            ownerUserId: owner.id,
            start,
            end,
            label: event.summary,
            source: 'CALENDAR',
            sourceEventId: event.id,
            sourceCalendarId: calendarId,
        });
    } catch (err) {
        logger.error({ err, ownerId: owner.id, eventId: event.id, calendarId }, 'Calendar slot occupation sync failed');
    }
}

/**
 * Identifiants des événements Google rattachés à un créneau d'entretien du
 * propriétaire. Une occupation n'existe que pour un entretien : c'est une source
 * de vérité plus fiable que le marqueur privé `isInterview`, qui peut manquer sur
 * un créneau posé comme « autre » puis réservé via un lien externe (ou l'inverse).
 * Clé `calendarId|eventId` : les ids Google sont propres à un calendrier.
 */
function linkedInterviewEventIds(ownerId: number, occupations: SlotOccupation[]): Set<string> {
    return new Set(
        occupations
            .filter((occupation) => occupation.ownerUserId === ownerId && occupation.sourceEventId)
            .map((occupation) => `${occupation.sourceCalendarId}|${occupation.sourceEventId}`),
    );
}

/**
 * Vrai si l'événement est un entretien : marqueur Google, ou créneau d'entretien
 * rattaché à cet événement dans `calendar_slot_occupations`.
 */
async function isInterviewEvent(ownerId: number, event: CalendarEvent, calendarId: string): Promise<boolean> {
    if (event.isInterview) return true;
    if (!event.id) return false;
    return occupationRepository.hasForEvent(ownerId, event.id, calendarId);
}

/**
 * Créneaux occupés par les entretiens des RH du même secteur, exposés comme des
 * créneaux non modifiables de l'agenda. Ceux du propriétaire ne sont repris que
 * s'ils n'ont pas d'événement Google (entretien réservé côté candidat), pour ne
 * pas afficher deux fois le même rendez-vous.
 */
function occupationEvents(ownerId: number, occupations: SlotOccupation[]): CalendarEventView[] {
    return occupations
        .filter((occupation) => occupation.ownerUserId !== ownerId || !occupation.sourceEventId)
        .map((occupation) => ({
            id: `occupation-${occupation.id}`,
            summary: occupation.label || 'Créneau réservé',
            start: occupation.start,
            end: occupation.end,
            allDay: false,
            isOccupation: true,
            // Toute occupation est un entretien : le front peut ouvrir le report
            // même si l'événement d'origine a perdu son marqueur.
            isInterview: true,
            occupationOwnerName: occupation.ownerName ?? undefined,
            occupationOwnerId: occupation.ownerUserId,
            sourceEventId: occupation.sourceEventId ?? undefined,
            sourceCalendarId: occupation.sourceCalendarId,
        }));
}

/** GET /api/calendar/users — liste RH + responsables avec état de connexion Google. */
export async function listCalendarUsers(req: AuthRequest, res: Response): Promise<void> {
    const selfId = Number(req.user.id);
    let users = await userService.findByJobRoles([JobRole.RH]);
    // L'utilisateur courant doit toujours voir son propre agenda, même s'il n'est ni RH ni responsable (ex : ADMIN).
    let self = users.find((u) => u.id === selfId);
    if (!self) {
        self = (await userService.findById(selfId)) ?? undefined;
        if (self) users.unshift(self);
    }
    // EMPLOYEE ne voit que les agendas de son propre secteur ; RESPONSABLE+ voit tout le monde.
    if (self && !hasMinPermission(self, Permission.RESPONSABLE)) {
        users = users.filter((u) => u.id === selfId || shareSector(self.sectors, u.sectors));
    }
    // Calendriers secondaires liés : seulement pour soi (un calendrier personnel
    // ne doit pas apparaître dans l'agenda que consultent les collègues).
    const selfSources = self ? await linkedCalendarService.list(selfId) : [];
    res.json({
        users: users.map((u) => ({
            id: u.id,
            firstName: u.firstName,
            lastName: u.lastName,
            role: u.role,
            sectors: u.sectors ?? [],
            connected: Boolean(u.oauthToken),
            isSelf: u.id === selfId,
            sources: u.id === selfId ? selfSources : [],
        })),
    });
}

/** GET /api/calendar/calendars — calendriers Google du compte connecté (sélecteur « ajouter »). */
export async function listCalendars(req: AuthRequest, res: Response): Promise<void> {
    const calendar = await resolveCalendar(req, res);
    if (!calendar) return;
    try {
        res.json({ calendars: await calendar.listCalendars() });
    } catch (error) {
        await replyCalendarError(res, error, Number(req.user.id), 'Échec de récupération des calendriers Google');
    }
}

/** POST /api/calendar/sources — body { calendarId } : lie un calendrier secondaire du compte. */
export async function linkCalendar(req: AuthRequest, res: Response): Promise<void> {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const calendarId = typeof body.calendarId === 'string' ? body.calendarId.trim() : '';
    if (!calendarId || calendarId.length > 191) {
        res.status(400).json({ error: 'calendarId requis' });
        return;
    }
    const calendar = await resolveCalendar(req, res);
    if (!calendar) return;
    try {
        const available = await calendar.listCalendars();
        const source = await linkedCalendarService.link(Number(req.user.id), calendarId, available);
        res.status(201).json({ source });
    } catch (error) {
        if (error instanceof LinkedCalendarNotFoundError) {
            res.status(404).json({ error: error.message });
            return;
        }
        if (error instanceof LinkedCalendarLimitError) {
            res.status(409).json({ error: error.message });
            return;
        }
        await replyCalendarError(res, error, Number(req.user.id), 'Échec de la liaison du calendrier');
    }
}

/** DELETE /api/calendar/sources/:calendarId — délie un calendrier secondaire. */
export async function unlinkCalendar(req: AuthRequest, res: Response): Promise<void> {
    const calendarId = req.params.calendarId as string;
    if (!calendarId) {
        res.status(400).json({ error: 'calendarId requis' });
        return;
    }
    await linkedCalendarService.unlink(Number(req.user.id), calendarId);
    res.status(204).end();
}

/**
 * Calendrier cible d'une écriture : `primary` par défaut, ou un calendrier lié
 * **modifiable** (`owner`/`writer`) du propriétaire de l'agenda. Les droits sont
 * ceux de l'écriture sur l'agenda principal : tout RH pouvant poser un créneau
 * sur cet agenda peut aussi viser ses calendriers liés.
 * Renvoie null après avoir répondu (403/409) si la cible est invalide.
 */
async function resolveWriteCalendar(owner: User, req: AuthRequest, res: Response): Promise<string | null> {
    const requested = typeof req.query.calendarId === 'string' ? req.query.calendarId : 'primary';
    try {
        const calendarId = await linkedCalendarService.resolveWritable(owner.id, requested);
        if (!calendarId) {
            res.status(403).json({ error: 'Calendrier non lié à cet agenda' });
            return null;
        }
        return calendarId;
    } catch (error) {
        if (error instanceof LinkedCalendarReadOnlyError) {
            res.status(409).json({ error: error.message });
            return null;
        }
        throw error;
    }
}

/** Valide et normalise le corps d'un créneau. Renvoie null + 400 si invalide. */
function parseEventInput(body: unknown, res: Response): CalendarEventInput | null {
    const b = (body ?? {}) as Record<string, unknown>;
    const summary = typeof b.summary === 'string' ? b.summary.trim() : '';
    const start = typeof b.start === 'string' ? b.start : '';
    const end = typeof b.end === 'string' ? b.end : '';
    if (!summary || !start || !end) {
        res.status(400).json({ error: 'summary, start et end (ISO) requis' });
        return null;
    }
    if (Number.isNaN(Date.parse(start)) || Number.isNaN(Date.parse(end)) || Date.parse(end) <= Date.parse(start)) {
        res.status(400).json({ error: 'Plage horaire invalide (end doit suivre start)' });
        return null;
    }
    const isInterview = Boolean(b.isInterview);
    let attendeeEmail: string | undefined;
    if (typeof b.attendeeEmail === 'string' && b.attendeeEmail.trim()) {
        const email = b.attendeeEmail.trim();
        if (!isValidEmail(email)) {
            res.status(400).json({ error: 'Email invité invalide' });
            return null;
        }
        attendeeEmail = email;
    }
    // Un entretien doit avoir un email invité : confirmation, report, relance
    // « pas venu » et création du candidat en dépendent tous.
    if (isInterview && !attendeeEmail) {
        res.status(400).json({ error: 'Email invité requis pour un entretien' });
        return null;
    }
    let meetingLink: string | undefined;
    if (typeof b.meetingLink === 'string' && b.meetingLink.trim()) {
        const raw = b.meetingLink.trim();
        try {
            const url = new URL(raw);
            if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('bad protocol');
            meetingLink = url.toString();
        } catch {
            res.status(400).json({ error: 'Lien de rendez-vous invalide (http/https requis)' });
            return null;
        }
    }
    // Nom/prénom de l'invité : optionnels (créneaux historiques sans ces champs), simples libellés de recherche.
    const attendeeFirstName =
        typeof b.attendeeFirstName === 'string' ? b.attendeeFirstName.trim() || undefined : undefined;
    const attendeeLastName =
        typeof b.attendeeLastName === 'string' ? b.attendeeLastName.trim() || undefined : undefined;
    return {
        summary,
        start,
        end,
        description: typeof b.description === 'string' ? b.description : undefined,
        location: typeof b.location === 'string' ? b.location : undefined,
        colorId: typeof b.colorId === 'string' ? b.colorId : undefined,
        meetingLink,
        attendeeEmail,
        attendeeFirstName,
        attendeeLastName,
        isInterview,
    };
}

/**
 * Dédoublonne les événements présents dans plusieurs calendriers fusionnés :
 * une invitation reçue sur l'adresse principale *et* sur l'adresse alias figure
 * dans les deux calendriers avec deux ids, mais le même `iCalUID` et le même
 * début. Le premier (calendrier principal) est conservé, il porte les
 * métadonnées privées de l'application.
 */
function dedupeCalendarEvents(events: CalendarEvent[]): CalendarEvent[] {
    const seen = new Set<string>();
    return events.filter((event) => {
        if (!event.iCalUID) return true;
        const key = `${event.iCalUID}|${event.start}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

/** GET /api/calendar/events?timeMin=ISO&timeMax=ISO */
export async function getEvents(req: AuthRequest, res: Response): Promise<void> {
    const { timeMin, timeMax } = req.query;
    if (typeof timeMin !== 'string' || typeof timeMax !== 'string') {
        res.status(400).json({ error: 'timeMin et timeMax (ISO) requis' });
        return;
    }
    // Lecture de l'agenda d'un autre RH/responsable si userId fourni, sinon le sien.
    let calendar: GoogleCalendarService | null;
    const requestedId = typeof req.query.userId === 'string' ? Number(req.query.userId) : Number(req.user.id);
    if (requestedId === Number(req.user.id)) {
        calendar = await resolveCalendar(req, res);
    } else {
        const target = await userService.findById(requestedId);
        if (!target || !VIEWABLE_ROLES.includes(target.role)) {
            res.status(403).json({ error: 'Agenda non consultable' });
            return;
        }
        // EMPLOYEE ne lit que les agendas partageant au moins un secteur ; RESPONSABLE+/ADMIN lisent tout.
        const self = await userService.findById(Number(req.user.id));
        if (self && !hasMinPermission(self, Permission.RESPONSABLE) && !shareSector(self.sectors, target.sectors)) {
            res.status(403).json({ error: 'Agenda non consultable' });
            return;
        }
        if (!target.oauthToken) {
            res.status(409).json({ error: 'Agenda non connecté' });
            return;
        }
        calendar = calendarForUser(target);
    }
    if (!calendar) return;
    try {
        // Les calendriers liés ne sont fusionnés que pour l'agenda de l'utilisateur
        // lui-même : ils restent privés (pas de fuite via `?userId=`).
        const viewingSelf = requestedId === Number(req.user.id);
        const [primaryEvents, occupations, sources] = await Promise.all([
            calendar.listEvents(timeMin, timeMax),
            occupationRepository.findVisible(requestedId, timeMin, timeMax),
            viewingSelf ? linkedCalendarService.list(requestedId) : Promise.resolve<LinkedCalendar[]>([]),
        ]);
        const linkedEvents = (
            await Promise.all(
                sources.map((source) =>
                    linkedCalendarService.listEvents(
                        calendar,
                        source.calendarId,
                        timeMin,
                        timeMax,
                        (err, calendarId) => {
                            // Accès retiré / calendrier supprimé : on n'empêche pas
                            // d'afficher le reste de l'agenda.
                            logger.warn(
                                { err, ownerId: requestedId, calendarId },
                                'Linked Google calendar unavailable, skipping its events',
                            );
                        },
                    ),
                ),
            )
        ).flat();
        const events = dedupeCalendarEvents([...primaryEvents, ...linkedEvents]);
        // Un événement rattaché à un créneau d'entretien est un entretien, même si
        // son marqueur privé manque : le front s'appuie dessus pour demander la
        // nouvelle date au lieu de marquer « reporté » sans déplacer le créneau.
        // Les occupations ne référencent que des événements du calendrier principal.
        const linkedInterviews = linkedInterviewEventIds(requestedId, occupations);
        const decorated = events.map((event) =>
            linkedInterviews.has(`${event.calendarId ?? 'primary'}|${event.id}`) && !event.isInterview
                ? { ...event, isInterview: true }
                : event,
        );
        res.json({ events: [...decorated, ...occupationEvents(requestedId, occupations)] });
    } catch (error) {
        await replyCalendarError(res, error, requestedId, 'Échec de récupération du calendrier Google');
    }
}

/** POST /api/calendar/events */
export async function createEvent(req: AuthRequest, res: Response): Promise<void> {
    const input = parseEventInput(req.body, res);
    if (!input) return;
    // Le créneau est posé sur l'agenda du propriétaire (soi-même ou un autre RH ciblé),
    // dans son calendrier principal ou l'un de ses calendriers liés (`?calendarId=`).
    const owner = await resolveOwner(req, res);
    if (!owner) return;
    const calendarId = await resolveWriteCalendar(owner, req, res);
    if (!calendarId) return;
    // KPI attribués à l'acteur (celui qui saisit), pas au propriétaire du calendrier.
    const actor = await userService.findById(Number(req.user.id));
    try {
        const calendar = calendarForUser(owner);
        const ownerCalendarIds = await linkedCalendarService.calendarIds(owner.id);
        // Un entretien ne peut pas se superposer à celui d'un RH du même secteur (#1241).
        if (input.isInterview && !(await ensureSlotFree(owner, input.start, input.end, res))) return;
        // KPI « entretien placé » : seulement si c'est le premier rendez-vous de cet invité
        // (un même email ne compte qu'une fois, cf. isFirstMeetingForEmail).
        const countsForKpi = input.isInterview
            ? await rhKpiService.isFirstMeetingForEmail(
                  calendar,
                  input.attendeeEmail,
                  input.start,
                  undefined,
                  ownerCalendarIds,
              )
            : false;
        const event = await calendar.createEvent(input, 'none', calendarId);
        // Bloque le créneau pour les RH du même secteur (page de réservation, agenda).
        await syncOccupation(owner, event, input.start, input.end, Boolean(input.isInterview), calendarId);
        // Un entretien réservé côté candidat n'a pas d'événement Google : si le RH
        // pose un créneau au même horaire (même en « autre »), on le rattache à
        // l'entretien pour que la présence et le report restent disponibles.
        const linkedInterview =
            !input.isInterview &&
            Boolean(event.id) &&
            (await occupationRepository.linkEventAtStart(owner.id, input.start, event.id, calendarId));
        // KPI : un entretien placé compte au bucket de sa date de début, dans le secteur de l'acteur.
        if (countsForKpi && actor) {
            await rhKpiService.bump(actor.id, primarySector(actor.sectors), new Date(input.start), {
                interviews_placed: 1,
            });
        }
        // Email de confirmation automatique si un email invité est fourni (settings du propriétaire).
        if (input.attendeeEmail) {
            const settings = await bookingService.getOrCreate(owner.id);
            await sendRdvConfirmation({
                host: owner,
                to: input.attendeeEmail,
                title: input.summary,
                startIso: input.start,
                location: input.location,
                tz: settings.timezone,
                durationMin: settings.durationMin,
                confirmationSubject: settings.confirmationSubject,
                confirmationBody: settings.confirmationBody,
            });
        }
        res.status(201).json({ event: linkedInterview ? { ...event, isInterview: true } : event });
    } catch (error) {
        await replyCalendarError(res, error, owner.id, 'Échec de création du créneau');
    }
}

/** PATCH /api/calendar/events/:id/attendance — body { status: 'arrived' | 'noshow' | 'postponed' | 'declined' } */
export async function setAttendance(req: AuthRequest, res: Response): Promise<void> {
    const status = (req.body ?? {}).status;
    if (!ATTENDANCES.includes(status)) {
        res.status(400).json({ error: 'status doit être "arrived", "noshow", "postponed" ou "declined"' });
        return;
    }
    const owner = await resolveOwner(req, res);
    if (!owner) return;
    const calendarId = await resolveWriteCalendar(owner, req, res);
    if (!calendarId) return;
    const actor = await userService.findById(Number(req.user.id));
    try {
        const calendar = calendarForUser(owner);
        const ownerCalendarIds = await linkedCalendarService.calendarIds(owner.id);
        const before = await calendar.getEvent(req.params.id as string, calendarId);
        // Le marqueur privé peut manquer : l'occupation rattachée fait foi (report,
        // relance « pas venu » et « venu » → création de candidat en dépendent).
        const interview = await isInterviewEvent(owner.id, before, calendarId);
        const event = await calendar.setAttendance(req.params.id as string, status, calendarId);
        // KPI : venu / pas venu / reporté / décliné (tout créneau, entretien ou non), attribué à l'acteur.
        // Seul le premier rendez-vous d'un même invité compte, pour ne pas cumuler deux catégories.
        if (actor) {
            const delta = attendanceDelta(before.attendance, status);
            if (Object.keys(delta).length) {
                const countsForKpi = await rhKpiService.isFirstMeetingForEmail(
                    calendar,
                    before.attendeeEmail,
                    before.start,
                    { calendarId, eventId: before.id },
                    ownerCalendarIds,
                );
                if (countsForKpi) {
                    await rhKpiService.bump(actor.id, primarySector(actor.sectors), new Date(event.start), delta);
                }
            }
        }
        // « Reporté » (entretien uniquement) : on prévient le candidat par mail. Ce flux
        // ne fixe pas de nouvelle date (« à reprogrammer »), le mail l'indique.
        if (status === 'postponed' && interview && event.attendeeEmail) {
            const settings = await bookingService.getOrCreate(owner.id);
            await sendRdvPostponed({
                host: owner,
                to: event.attendeeEmail,
                title: event.summary,
                location: event.location,
                tz: settings.timezone,
                durationMin: settings.durationMin,
                postponeSubject: settings.postponeSubject,
                postponeBody: settings.postponeBody,
            });
        }
        // « Pas venu » (entretien uniquement) : on envoie une relance avec le lien de réservation, si on a l'email.
        if (status === 'noshow' && interview && event.attendeeEmail) {
            const settings = await bookingService.getOrCreate(owner.id);
            // Même calendrier cible que celui configuré pour la réservation (`?cal=`).
            const targetSource = settings.calendarId
                ? (await linkedCalendarService.list(owner.id)).find(
                      (source) => source.calendarId === settings.calendarId,
                  )
                : undefined;
            const bookingUrl = `${env.FRONTEND_BASE_URL}/booking/${settings.slug}${
                targetSource ? `?cal=${encodeURIComponent(targetSource.shareKey)}` : ''
            }`;
            await sendNoShowRebooking({
                host: owner,
                to: event.attendeeEmail,
                title: event.summary,
                bookingUrl,
                propositionSubject: settings.propositionSubject,
                propositionBody: settings.propositionBody,
            });
        }
        res.json({ event: interview && !event.isInterview ? { ...event, isInterview: true } : event });
    } catch (error) {
        await replyCalendarError(res, error, owner.id, 'Échec de mise à jour de la présence');
    }
}

/** PATCH /api/calendar/events/:id */
export async function updateEvent(req: AuthRequest, res: Response): Promise<void> {
    const input = parseEventInput(req.body, res);
    if (!input) return;
    const owner = await resolveOwner(req, res);
    if (!owner) return;
    const calendarId = await resolveWriteCalendar(owner, req, res);
    if (!calendarId) return;
    const actor = await userService.findById(Number(req.user.id));
    const calendar = calendarForUser(owner);
    try {
        const ownerCalendarIds = await linkedCalendarService.calendarIds(owner.id);
        const before = await calendar.getEvent(req.params.id as string, calendarId);
        const beforeIsInterview = await isInterviewEvent(owner.id, before, calendarId);
        // Un entretien déplacé ne doit pas atterrir sur le créneau d'un collègue du secteur.
        if (input.isInterview && !(await ensureSlotFree(owner, input.start, input.end, res))) return;
        const event = await calendar.updateEvent(req.params.id as string, input, calendarId);
        // Le créneau bloqué suit l'événement (déplacement) ou disparaît (type « autre »).
        await syncOccupation(owner, event, input.start, input.end, Boolean(input.isInterview), calendarId);
        // KPI : rééquilibre le compteur « entretiens placés » si le flag ou la date a changé (acteur).
        const dayMoved = dayKey(before.start) !== dayKey(input.start);
        const toggled = beforeIsInterview !== input.isInterview;
        if (actor && (dayMoved || toggled)) {
            // Seul le premier rendez-vous d'un même invité porte des KPI (cf. createEvent).
            const countsForKpi = await rhKpiService.isFirstMeetingForEmail(
                calendar,
                before.attendeeEmail,
                before.start,
                { calendarId, eventId: before.id },
                ownerCalendarIds,
            );
            const sector = primarySector(actor.sectors);
            if (countsForKpi && (beforeIsInterview || input.isInterview)) {
                if (beforeIsInterview)
                    await rhKpiService.bump(actor.id, sector, new Date(before.start), { interviews_placed: -1 });
                if (input.isInterview)
                    await rhKpiService.bump(actor.id, sector, new Date(input.start), { interviews_placed: 1 });
            }
            // KPI : un déplacement de date déplace aussi les compteurs de présence (tout créneau).
            if (countsForKpi && dayMoved && before.attendance) {
                const popped = ATTENDANCE_KPI_COLUMN[before.attendance];
                await rhKpiService.bump(actor.id, sector, new Date(before.start), { [popped]: -1 });
                await rhKpiService.bump(actor.id, sector, new Date(input.start), { [popped]: 1 });
            }
        }
        res.json({ event });
    } catch (error) {
        await replyCalendarError(res, error, owner.id, 'Échec de modification du créneau');
    }
}

/** DELETE /api/calendar/events/:id */
export async function deleteEvent(req: AuthRequest, res: Response): Promise<void> {
    const owner = await resolveOwner(req, res);
    if (!owner) return;
    const calendarId = await resolveWriteCalendar(owner, req, res);
    if (!calendarId) return;
    const actor = await userService.findById(Number(req.user.id));
    const calendar = calendarForUser(owner);
    try {
        const ownerCalendarIds = await linkedCalendarService.calendarIds(owner.id);
        const before = await calendar.getEvent(req.params.id as string, calendarId);
        const beforeIsInterview = await isInterviewEvent(owner.id, before, calendarId);
        await calendar.deleteEvent(req.params.id as string, calendarId);
        // Le créneau n'est plus occupé : il redevient proposable aux collègues du secteur.
        await syncOccupation(owner, before, before.start, before.end, false, calendarId);
        // KPI : on retire les compteurs portés par ce créneau (placé pour les entretiens, présence pour tous), acteur.
        // Seul le premier rendez-vous d'un même invité porte des KPI (cf. createEvent).
        if (actor) {
            const delta: Record<string, number> = {};
            if (beforeIsInterview) delta.interviews_placed = -1;
            if (before.attendance) {
                const col = ATTENDANCE_KPI_COLUMN[before.attendance];
                if (col) delta[col] = -1;
            }
            if (Object.keys(delta).length) {
                const countsForKpi = await rhKpiService.isFirstMeetingForEmail(
                    calendar,
                    before.attendeeEmail,
                    before.start,
                    { calendarId, eventId: before.id },
                    ownerCalendarIds,
                );
                if (countsForKpi) {
                    await rhKpiService.bump(actor.id, primarySector(actor.sectors), new Date(before.start), delta);
                }
            }
        }
        res.status(204).end();
    } catch (error) {
        await replyCalendarError(res, error, owner.id, 'Échec de suppression du créneau');
    }
}

/** Reconstruit l'input complet d'un événement existant (le PATCH Google remplace les champs fournis). */
function toCalendarEventInput(event: CalendarEvent, start: string, end: string): CalendarEventInput {
    return {
        summary: event.summary,
        description: event.description,
        location: event.location,
        start,
        end,
        allDay: event.allDay,
        colorId: event.colorId,
        meetingLink: event.meetingLink,
        attendeeEmail: event.attendeeEmail,
        attendeeFirstName: event.attendeeFirstName,
        attendeeLastName: event.attendeeLastName,
        isInterview: event.isInterview,
        saSequenceId: event.saSequenceId,
        saAlternantId: event.saAlternantId,
    };
}

/**
 * PATCH /api/calendar/events/:id/report — body { start, end } (ISO).
 * « Reporté » d'un entretien : le créneau est réellement déplacé à la nouvelle
 * date/heure demandée et marqué reporté en une seule écriture. Le KPI « entretien
 * placé » suit le déplacement et le compteur « reportés » est crédité au bucket
 * de la nouvelle date.
 */
export async function reportEvent(req: AuthRequest, res: Response): Promise<void> {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const start = typeof b.start === 'string' ? b.start : '';
    const end = typeof b.end === 'string' ? b.end : '';
    if (
        !start ||
        !end ||
        Number.isNaN(Date.parse(start)) ||
        Number.isNaN(Date.parse(end)) ||
        Date.parse(end) <= Date.parse(start)
    ) {
        res.status(400).json({ error: 'Nouvelle plage horaire invalide (start et end ISO requis, end après start)' });
        return;
    }
    const owner = await resolveOwner(req, res);
    if (!owner) return;
    const calendarId = await resolveWriteCalendar(owner, req, res);
    if (!calendarId) return;
    const actor = await userService.findById(Number(req.user.id));
    const calendar = calendarForUser(owner);
    try {
        const ownerCalendarIds = await linkedCalendarService.calendarIds(owner.id);
        const before = await calendar.getEvent(req.params.id as string, calendarId);
        // Un entretien réservé via un lien externe peut avoir perdu son marqueur
        // `isInterview` (créneau posé comme « autre ») : l'occupation rattachée fait
        // foi, et le report réécrit le marqueur pour réparer l'événement.
        if (!(await isInterviewEvent(owner.id, before, calendarId))) {
            res.status(400).json({ error: 'Seul un entretien peut être reporté' });
            return;
        }
        // La nouvelle date ne doit pas tomber sur l'entretien d'un collègue du secteur.
        if (!(await ensureSlotFree(owner, start, end, res))) return;
        const event = await calendar.updateEvent(
            req.params.id as string,
            {
                ...toCalendarEventInput(before, start, end),
                attendance: 'postponed',
                isInterview: true,
            },
            calendarId,
        );
        // Le créneau bloqué suit le report.
        await syncOccupation(owner, event, start, end, true, calendarId);
        // Le candidat reçoit la nouvelle date/heure de son entretien par mail.
        if (event.attendeeEmail) {
            const settings = await bookingService.getOrCreate(owner.id);
            await sendRdvPostponed({
                host: owner,
                to: event.attendeeEmail,
                title: event.summary,
                startIso: event.start,
                location: event.location,
                tz: settings.timezone,
                durationMin: settings.durationMin,
                postponeSubject: settings.postponeSubject,
                postponeBody: settings.postponeBody,
            });
        }
        // Seul le premier rendez-vous d'un même invité porte des KPI (cf. createEvent).
        if (
            actor &&
            (await rhKpiService.isFirstMeetingForEmail(
                calendar,
                before.attendeeEmail,
                before.start,
                { calendarId, eventId: before.id },
                ownerCalendarIds,
            ))
        ) {
            const sector = primarySector(actor.sectors);
            const dayMoved = dayKey(before.start) !== dayKey(event.start);
            if (dayMoved) {
                await rhKpiService.bump(actor.id, sector, new Date(before.start), { interviews_placed: -1 });
                await rhKpiService.bump(actor.id, sector, new Date(event.start), { interviews_placed: 1 });
                const popped = before.attendance ? ATTENDANCE_KPI_COLUMN[before.attendance] : undefined;
                if (popped) {
                    await rhKpiService.bump(actor.id, sector, new Date(before.start), { [popped]: -1 });
                }
            }
            if (dayMoved || before.attendance !== 'postponed') {
                await rhKpiService.bump(actor.id, sector, new Date(event.start), { interviews_postponed: 1 });
            }
        }
        res.json({ event });
    } catch (error) {
        await replyCalendarError(res, error, owner.id, 'Échec du report du créneau');
    }
}
