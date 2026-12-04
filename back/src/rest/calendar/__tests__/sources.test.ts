import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mintAuthCookies } from '../../../../test/helpers/auth';
import { truncateMysql } from '../../../../test/helpers/db';
import { env } from '../../../config/env';
import { getConnection } from '../../../db/mysql/connection';
import {
    GoogleCalendarService,
    type CalendarEvent,
    type CalendarSummary,
} from '../../../external/google/calendar.service';
import { UserCalendarSourceRepository } from '../../../repositories/mysql/UserCalendarSourceRepository';
import { BookingService } from '../../booking/service';
import type { BookingSettings } from '../../booking/repository';
import { LinkedCalendarService } from '../../../services/LinkedCalendarService';
import { RhKpiService } from '../../../services/RhKpiService';
import { GoogleGmailService } from '../../../external/google/gmail.service';
import { SlotOccupationRepository } from '../../../repositories/mysql/SlotOccupationRepository';

const API = `http://localhost:${env.API_PORT}/api/calendar`;
const suffix = `cal-src-${Date.now()}`;
const sourceRepo = new UserCalendarSourceRepository();

const PRIMARY_CALENDAR: CalendarSummary = {
    id: 'primary',
    summary: 'Agenda principal',
    color: null,
    accessRole: 'owner',
    primary: true,
};
const RECRUTEMENT_CALENDAR: CalendarSummary = {
    id: 'recrutement@test.local',
    summary: 'Recrutement',
    color: '#60207E',
    accessRole: 'owner',
    primary: false,
};

/** Faux `calendarList.list` : les calendriers du compte connecté. */
function mockCalendars(calendars: CalendarSummary[]): void {
    vi.spyOn(GoogleCalendarService.prototype, 'listCalendars').mockImplementation(async () =>
        calendars.map((calendar) => ({ ...calendar })),
    );
}

/** Faux `events.list` : un jeu d'événements par `calendarId`. */
function mockEvents(byCalendar: Record<string, CalendarEvent[]>): void {
    vi.spyOn(GoogleCalendarService.prototype, 'listEvents').mockImplementation(
        async (_timeMin, _timeMax, calendarId = 'primary') =>
            (byCalendar[calendarId] ?? []).map((event) => ({ ...event, calendarId })),
    );
}

/** Lien stocké tel qu'il serait créé par `POST /sources`. */
function linkedSource(
    userId: number,
    overrides: Partial<{ calendarId: string; accessRole: string; shareKey: string }> = {},
) {
    return {
        userId,
        calendarId: overrides.calendarId ?? RECRUTEMENT_CALENDAR.id,
        label: 'Recrutement',
        color: '#60207E',
        accessRole: overrides.accessRole ?? 'owner',
        shareKey: overrides.shareKey ?? `key${Math.random().toString(16).slice(2, 11)}`,
    };
}

async function seedUser(
    options: { oauth?: boolean; permission?: 'EMPLOYEE' | 'RESPONSABLE' } = {},
): Promise<ReturnType<typeof mintAuthCookies> & { id: number }> {
    const permission = options.permission ?? 'EMPLOYEE';
    const conn = await getConnection();
    try {
        const [result] = await conn.execute(
            'INSERT INTO users (email, first_name, last_name, password, role_id, permission_id, oauth_token, refresh_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [
                `${suffix}-${Math.random().toString(36).slice(2)}@test.local`,
                'Cal',
                'Owner',
                `pwd-${suffix}`,
                2, // RH
                permission === 'RESPONSABLE' ? 2 : 1,
                options.oauth ? 'access-token' : null,
                options.oauth ? 'refresh-token' : null,
            ],
        );
        const id = (result as { insertId: number }).insertId;
        return { id, ...mintAuthCookies({ id, email: `${suffix}-${id}@test.local`, role: 'RH', permission }) };
    } finally {
        conn.release();
    }
}

function event(overrides: Partial<CalendarEvent> = {}): CalendarEvent {
    return {
        id: `evt-${Math.random().toString(36).slice(2)}`,
        summary: 'Créneau',
        start: '2026-06-10T09:00:00Z',
        end: '2026-06-10T09:30:00Z',
        allDay: false,
        ...overrides,
    };
}

function eventsEndpoint(auth: ReturnType<typeof mintAuthCookies>, query = ''): string {
    return `${API}/events?timeMin=2026-06-01T00:00:00Z&timeMax=2026-06-30T00:00:00Z${query}`;
}

/** En-têtes d'un appel authentifié ; le double-submit CSRF est exigé sur les écritures. */
function headers(auth: ReturnType<typeof mintAuthCookies>, json = false): Record<string, string> {
    return {
        Cookie: auth.cookieHeader,
        'x-csrf-token': auth.csrfHeader,
        ...(json ? { 'Content-Type': 'application/json' } : {}),
    };
}

describe('/api/calendar — calendriers Google liés (#1288)', () => {
    beforeEach(async () => {
        await truncateMysql();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("renvoie 409 sur /calendars quand le compte Google n'est pas connecté", async () => {
        const auth = await seedUser();
        const res = await fetch(`${API}/calendars`, { headers: { Cookie: auth.cookieHeader } });
        expect(res.status).toBe(409);
    });

    it('liste les calendriers du compte et exclut un id inconnu à la liaison', async () => {
        const auth = await seedUser({ oauth: true });
        mockCalendars([PRIMARY_CALENDAR, RECRUTEMENT_CALENDAR]);

        const listRes = await fetch(`${API}/calendars`, { headers: { Cookie: auth.cookieHeader } });
        expect(listRes.status).toBe(200);
        const body = (await listRes.json()) as { calendars: CalendarSummary[] };
        expect(body.calendars.map((c) => c.id)).toEqual(['primary', 'recrutement@test.local']);

        // Un id absent de `calendarList` ne peut pas être stocké.
        const api = await fetch(`${API}/sources`, {
            method: 'POST',
            headers: headers(auth, true),
            body: JSON.stringify({ calendarId: 'inconnu@test.local' }),
        });
        expect(api.status).toBe(404);
        expect(await sourceRepo.findByUserId(auth.id)).toEqual([]);

        // Le calendrier principal est toujours affiché : on ne le lie pas.
        const primary = await fetch(`${API}/sources`, {
            method: 'POST',
            headers: headers(auth, true),
            body: JSON.stringify({ calendarId: 'primary' }),
        });
        expect(primary.status).toBe(404);
    });

    it('lie puis délie un calendrier, et le renvoie seulement pour soi dans /users', async () => {
        const auth = await seedUser({ oauth: true, permission: 'RESPONSABLE' });
        const colleague = await seedUser({ oauth: true });
        mockCalendars([PRIMARY_CALENDAR, RECRUTEMENT_CALENDAR]);

        const linked = await fetch(`${API}/sources`, {
            method: 'POST',
            headers: headers(auth, true),
            body: JSON.stringify({ calendarId: RECRUTEMENT_CALENDAR.id }),
        });
        expect(linked.status).toBe(201);
        expect(await sourceRepo.findByUserId(auth.id)).toMatchObject([
            {
                userId: auth.id,
                calendarId: RECRUTEMENT_CALENDAR.id,
                label: 'Recrutement',
                color: '#60207E',
                accessRole: 'owner',
            },
        ]);

        const usersRes = await fetch(`${API}/users`, { headers: { Cookie: auth.cookieHeader } });
        expect(usersRes.status).toBe(200);
        const users = (
            (await usersRes.json()) as {
                users: { id: number; isSelf: boolean; sources: { calendarId: string }[] }[];
            }
        ).users;
        expect(users.find((u) => u.id === auth.id)?.sources.map((s) => s.calendarId)).toEqual([
            RECRUTEMENT_CALENDAR.id,
        ]);
        // Un collègue ne voit pas les calendriers liés des autres.
        expect(users.find((u) => u.id === colleague.id)?.sources).toEqual([]);

        const unlinked = await fetch(`${API}/sources/${encodeURIComponent(RECRUTEMENT_CALENDAR.id)}`, {
            method: 'DELETE',
            headers: headers(auth),
        });
        expect(unlinked.status).toBe(204);
        expect(await sourceRepo.findByUserId(auth.id)).toEqual([]);
    });

    it('refuse de lier plus de 10 calendriers', async () => {
        const auth = await seedUser({ oauth: true });
        for (let i = 0; i < 10; i += 1) {
            await sourceRepo.upsert(
                linkedSource(auth.id, {
                    calendarId: `cal-${i}@test.local`,
                    shareKey: `limit${i}key`,
                }),
            );
        }
        mockCalendars([PRIMARY_CALENDAR, RECRUTEMENT_CALENDAR]);

        const res = await fetch(`${API}/sources`, {
            method: 'POST',
            headers: headers(auth, true),
            body: JSON.stringify({ calendarId: RECRUTEMENT_CALENDAR.id }),
        });
        expect(res.status).toBe(409);
        expect(await sourceRepo.findByUserId(auth.id)).toHaveLength(10);
    });

    it('fusionne les événements du calendrier lié pour soi, sans doublon iCalUID, et pas pour les collègues', async () => {
        const auth = await seedUser({ oauth: true, permission: 'RESPONSABLE' });
        const colleague = await seedUser({ oauth: true });
        await sourceRepo.upsert(linkedSource(auth.id));

        const invitation = event({ id: 'evt-primary', summary: 'Entretien — Alice', iCalUID: 'uid-1@google' });
        const linkedDuplicate = event({ id: 'evt-linked-dup', summary: 'Entretien — Alice', iCalUID: 'uid-1@google' });
        const linkedOnly = event({
            id: 'evt-linked',
            summary: 'Réunion recrutement',
            start: '2026-06-11T14:00:00Z',
            end: '2026-06-11T15:00:00Z',
            iCalUID: 'uid-2@google',
        });
        mockEvents({
            primary: [invitation],
            [RECRUTEMENT_CALENDAR.id]: [linkedDuplicate, linkedOnly],
        });

        const selfRes = await fetch(eventsEndpoint(auth), { headers: { Cookie: auth.cookieHeader } });
        expect(selfRes.status).toBe(200);
        const selfEvents = ((await selfRes.json()) as { events: CalendarEvent[] }).events;

        expect(selfEvents.map((e) => e.id).sort()).toEqual(['evt-linked', 'evt-primary']);
        expect(selfEvents.find((e) => e.id === 'evt-primary')?.calendarId).toBe('primary');
        expect(selfEvents.find((e) => e.id === 'evt-linked')?.calendarId).toBe(RECRUTEMENT_CALENDAR.id);

        // Un collègue voit l'agenda principal de sa cible, jamais ses calendriers liés.
        const listEventsSpy = vi.mocked(GoogleCalendarService.prototype.listEvents);
        listEventsSpy.mockClear();
        const colleagueRes = await fetch(eventsEndpoint(auth, `&userId=${colleague.id}`), {
            headers: headers(auth),
        });
        expect(colleagueRes.status).toBe(200);
        const colleagueEvents = ((await colleagueRes.json()) as { events: CalendarEvent[] }).events;
        expect(colleagueEvents.every((e) => e.calendarId === 'primary')).toBe(true);
        expect(listEventsSpy.mock.calls.every((call) => (call[2] ?? 'primary') === 'primary')).toBe(true);
    });

    it('refuse une écriture sur un calendrier non lié', async () => {
        const auth = await seedUser({ oauth: true });
        mockEvents({ primary: [event({ id: 'evt-primary' })] });

        const res = await fetch(
            `${API}/events/evt-primary/attendance?calendarId=${encodeURIComponent('pas-lie@test.local')}`,
            {
                method: 'PATCH',
                headers: headers(auth, true),
                body: JSON.stringify({ status: 'arrived' }),
            },
        );
        expect(res.status).toBe(403);
    });

    it('refuse une écriture sur un calendrier partagé en lecture seule', async () => {
        const auth = await seedUser({ oauth: true });
        await sourceRepo.upsert(linkedSource(auth.id, { accessRole: 'reader' }));
        mockEvents({ primary: [event({ id: 'evt-primary' })] });

        const create = await fetch(`${API}/events?calendarId=${encodeURIComponent(RECRUTEMENT_CALENDAR.id)}`, {
            method: 'POST',
            headers: headers(auth, true),
            body: JSON.stringify({
                summary: 'Entretien',
                start: '2026-06-10T09:00:00Z',
                end: '2026-06-10T09:30:00Z',
            }),
        });
        expect(create.status).toBe(409);
    });

    it('crée et modifie un créneau dans le calendrier lié demandé', async () => {
        const auth = await seedUser({ oauth: true });
        await sourceRepo.upsert(linkedSource(auth.id));
        const create = vi
            .spyOn(GoogleCalendarService.prototype, 'createEvent')
            .mockImplementation(async (input, _sendUpdates, calendarId = 'primary') => ({
                id: 'evt-new',
                summary: input.summary,
                start: input.start,
                end: input.end,
                allDay: false,
                calendarId,
            }));
        const get = vi
            .spyOn(GoogleCalendarService.prototype, 'getEvent')
            .mockImplementation(async (id, calendarId = 'primary') => ({
                ...event({ id }),
                calendarId,
            }));
        const attendance = vi
            .spyOn(GoogleCalendarService.prototype, 'setAttendance')
            .mockImplementation(async (id, status, calendarId = 'primary') => ({
                ...event({ id }),
                attendance: status,
                calendarId,
            }));

        const created = await fetch(`${API}/events?calendarId=${encodeURIComponent(RECRUTEMENT_CALENDAR.id)}`, {
            method: 'POST',
            headers: headers(auth, true),
            body: JSON.stringify({
                summary: 'Entretien — Alice',
                start: '2026-06-10T09:00:00Z',
                end: '2026-06-10T09:30:00Z',
            }),
        });
        expect(created.status).toBe(201);
        expect(create.mock.calls[0][2]).toBe(RECRUTEMENT_CALENDAR.id);
        expect(((await created.json()) as { event: CalendarEvent }).event.calendarId).toBe(RECRUTEMENT_CALENDAR.id);

        const marked = await fetch(
            `${API}/events/evt-new/attendance?calendarId=${encodeURIComponent(RECRUTEMENT_CALENDAR.id)}`,
            {
                method: 'PATCH',
                headers: headers(auth, true),
                body: JSON.stringify({ status: 'arrived' }),
            },
        );
        expect(marked.status).toBe(200);
        expect(get.mock.calls[0][1]).toBe(RECRUTEMENT_CALENDAR.id);
        expect(attendance.mock.calls[0][2]).toBe(RECRUTEMENT_CALENDAR.id);
    });

    it("scope les créneaux occupés par calendrier (mêmes ids Google d'un calendrier à l'autre)", async () => {
        const auth = await seedUser({ oauth: true });
        const repo = new SlotOccupationRepository();
        await repo.upsert({
            ownerUserId: auth.id,
            start: '2026-06-10T09:00:00Z',
            end: '2026-06-10T09:30:00Z',
            label: 'Entretien',
            source: 'CALENDAR',
            sourceEventId: 'evt-1',
            sourceCalendarId: RECRUTEMENT_CALENDAR.id,
        });

        expect(await repo.hasForEvent(auth.id, 'evt-1', RECRUTEMENT_CALENDAR.id)).toBe(true);
        expect(await repo.hasForEvent(auth.id, 'evt-1', 'primary')).toBe(false);

        await repo.deleteForEvent(auth.id, 'evt-1', 'primary');
        expect(await repo.hasForEvent(auth.id, 'evt-1', RECRUTEMENT_CALENDAR.id)).toBe(true);
    });

    it('dédoublonne les KPI sur les calendriers liés (un même candidat, un seul rendez-vous)', async () => {
        const earlier = { ...event({ id: 'evt-old' }), start: '2026-06-01T09:00:00Z' };
        const listEvents = vi.fn(async (_email: string, _from: string, _to: string, calendarId = 'primary') =>
            calendarId === RECRUTEMENT_CALENDAR.id ? [earlier] : [],
        );
        const kpi = new RhKpiService();

        await expect(
            kpi.isFirstMeetingForEmail(
                { listEventsByAttendeeEmail: listEvents },
                'alice@test.local',
                '2026-06-10T09:00:00Z',
                undefined,
                ['primary', RECRUTEMENT_CALENDAR.id],
            ),
        ).resolves.toBe(false);
    });

    it('résout la clé opaque `?cal=` vers le calendrier lié, sinon le principal', async () => {
        const auth = await seedUser({ oauth: true });
        const source = linkedSource(auth.id, { shareKey: 'abc123def456' });
        await sourceRepo.upsert(source);
        const service = new LinkedCalendarService();

        await expect(service.resolveSharedTarget(auth.id, 'abc123def456')).resolves.toBe(RECRUTEMENT_CALENDAR.id);
        await expect(service.resolveSharedTarget(auth.id, 'inconnu')).resolves.toBe('primary');
    });

    it('pose le rendez-vous réservé sur le calendrier cible des réglages', async () => {
        const auth = await seedUser({ oauth: true });
        await sourceRepo.upsert(linkedSource(auth.id));
        const create = vi
            .spyOn(GoogleCalendarService.prototype, 'createEvent')
            .mockImplementation(async (input, _sendUpdates, calendarId = 'primary') => ({
                id: 'evt-booked',
                summary: input.summary,
                start: input.start,
                end: input.end,
                allDay: false,
                calendarId,
            }));
        vi.spyOn(GoogleCalendarService.prototype, 'listEventsByAttendeeEmail').mockImplementation(async () => []);
        vi.spyOn(GoogleGmailService.prototype, 'sendEmail').mockImplementation(async () => undefined);

        const service = new BookingService();
        vi.spyOn(service, 'computeSlots').mockResolvedValue([
            {
                start: '2026-06-10T09:00:00Z',
                end: '2026-06-10T09:30:00Z',
            },
        ]);
        const settings: BookingSettings = {
            userId: auth.id,
            slug: `slug-${Math.random().toString(36).slice(2, 10)}`,
            enabled: true,
            durationMin: 30,
            bufferMin: 0,
            timezone: 'Europe/Paris',
            minNoticeHours: 0,
            maxDaysAhead: 30,
            workingHours: {},
            title: 'Rendez-vous',
            location: null,
            confirmationSubject: null,
            confirmationBody: null,
            propositionSubject: null,
            propositionBody: null,
            postponeSubject: null,
            postponeBody: null,
            calendarId: RECRUTEMENT_CALENDAR.id,
        };

        await service.book(settings, '2026-06-10T09:00:00Z', {
            firstName: 'Alice',
            lastName: 'Martin',
            phone: '0692000000',
            email: 'alice@test.local',
        });

        expect(create.mock.calls[0][2]).toBe(RECRUTEMENT_CALENDAR.id);
    });

    it('refuse un calendrier cible non lié dans les réglages de réservation', async () => {
        const auth = await seedUser({ oauth: true });
        const res = await fetch(`http://localhost:${env.API_PORT}/api/booking/settings`, {
            method: 'PUT',
            headers: headers(auth, true),
            body: JSON.stringify({ calendarId: 'pas-lie@test.local' }),
        });
        expect(res.status).toBe(400);
    });

    it('inclut les calendriers liés dans les disponibilités de la page de réservation', async () => {
        const auth = await seedUser({ oauth: true });
        await sourceRepo.upsert(linkedSource(auth.id));
        const freeBusy = vi.spyOn(GoogleCalendarService.prototype, 'freeBusy').mockImplementation(async () => []);

        const settings: BookingSettings = {
            userId: auth.id,
            slug: `slug-${Math.random().toString(36).slice(2, 10)}`,
            enabled: true,
            durationMin: 30,
            bufferMin: 0,
            timezone: 'Europe/Paris',
            minNoticeHours: 0,
            maxDaysAhead: 30,
            workingHours: {},
            title: 'Rendez-vous',
            location: null,
            confirmationSubject: null,
            confirmationBody: null,
            propositionSubject: null,
            propositionBody: null,
            postponeSubject: null,
            postponeBody: null,
            calendarId: null,
        };

        await new BookingService().computeSlots(settings, '2030-06-10', '2030-06-10');

        expect(freeBusy).toHaveBeenCalledTimes(1);
        expect(freeBusy.mock.calls[0][2]).toEqual([RECRUTEMENT_CALENDAR.id]);
    });
});
