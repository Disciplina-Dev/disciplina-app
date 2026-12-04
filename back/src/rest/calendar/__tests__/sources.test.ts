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
        expect(await sourceRepo.findByUserId(auth.id)).toEqual([
            {
                userId: auth.id,
                calendarId: RECRUTEMENT_CALENDAR.id,
                label: 'Recrutement',
                color: '#60207E',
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
            await sourceRepo.upsert({
                userId: auth.id,
                calendarId: `cal-${i}@test.local`,
                label: `Cal ${i}`,
                color: null,
            });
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
        await sourceRepo.upsert({
            userId: auth.id,
            calendarId: RECRUTEMENT_CALENDAR.id,
            label: 'Recrutement',
            color: '#60207E',
        });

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

    it('refuse les écritures visant un calendrier lié', async () => {
        const auth = await seedUser({ oauth: true });
        mockEvents({ primary: [event({ id: 'evt-primary' })] });

        const res = await fetch(
            `${API}/events/evt-primary/attendance?calendarId=${encodeURIComponent(RECRUTEMENT_CALENDAR.id)}`,
            {
                method: 'PATCH',
                headers: headers(auth, true),
                body: JSON.stringify({ status: 'arrived' }),
            },
        );
        expect(res.status).toBe(400);
    });

    it('inclut les calendriers liés dans les disponibilités de la page de réservation', async () => {
        const auth = await seedUser({ oauth: true });
        await sourceRepo.upsert({
            userId: auth.id,
            calendarId: RECRUTEMENT_CALENDAR.id,
            label: 'Recrutement',
            color: null,
        });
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
        };

        await new BookingService().computeSlots(settings, '2030-06-10', '2030-06-10');

        expect(freeBusy).toHaveBeenCalledTimes(1);
        expect(freeBusy.mock.calls[0][2]).toEqual([RECRUTEMENT_CALENDAR.id]);
    });
});
