import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mintAuthCookies } from '../../../../test/helpers/auth';
import { dropMongo, truncateMysql } from '../../../../test/helpers/db';
import { spyOnGoogleMail } from '../../../../test/helpers/googleMail';
import { env } from '../../../config/env';
import { getConnection, query } from '../../../db/mysql/connection';
import { GoogleCalendarService, type CalendarEvent } from '../../../external/google/calendar.service';

const EVENTS_ENDPOINT = `http://localhost:${env.API_PORT}/api/calendar/events`;
const START = '2024-06-03T09:00:00.000Z';
const END = '2024-06-03T10:00:00.000Z';

/** Faux agenda Google en mémoire (seule frontière mockable, cf. HOWTOTEST). */
function mockCalendar(): Map<string, CalendarEvent> {
    const events = new Map<string, CalendarEvent>();
    const proto = GoogleCalendarService.prototype;

    vi.spyOn(proto, 'createEvent').mockImplementation(async (input) => {
        const event: CalendarEvent = {
            id: `evt-${events.size + 1}`,
            summary: input.summary,
            start: input.start,
            end: input.end,
            allDay: false,
            attendeeEmail: input.attendeeEmail,
            isInterview: Boolean(input.isInterview),
        };
        events.set(event.id, event);
        return { ...event };
    });
    vi.spyOn(proto, 'getEvent').mockImplementation(async (id) => {
        const found = events.get(id);
        if (!found) throw new Error(`event ${id} not found`);
        return { ...found };
    });
    vi.spyOn(proto, 'updateEvent').mockImplementation(async (id, input) => {
        const next = { ...events.get(id)!, start: input.start, end: input.end };
        if (input.isInterview !== undefined) next.isInterview = input.isInterview;
        events.set(id, next);
        return { ...next };
    });
    vi.spyOn(proto, 'listEvents').mockImplementation(async () => [...events.values()].map((e) => ({ ...e })));
    vi.spyOn(proto, 'listEventsByAttendeeEmail').mockResolvedValue([]);

    return events;
}

describe('/api/calendar — email obligatoire pour un entretien', () => {
    const suffix = `cal-email-${Date.now()}`;

    async function seedRh(): Promise<ReturnType<typeof mintAuthCookies> & { id: number }> {
        const conn = await getConnection();
        let id: number;
        try {
            const [result] = await conn.execute(
                'INSERT INTO users (email, first_name, last_name, password, role_id, permission_id, oauth_token, refresh_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                [
                    `${suffix}-${Math.random().toString(36).slice(2)}@test.local`,
                    'Email',
                    'Owner',
                    `pwd-${suffix}`,
                    2, // RH
                    1, // EMPLOYEE
                    'access-token',
                    'refresh-token',
                ],
            );
            id = (result as { insertId: number }).insertId;
        } finally {
            conn.release();
        }
        return {
            ...mintAuthCookies({ id, email: `${suffix}-${id}@test.local`, role: 'RH', permission: 'EMPLOYEE' }),
            id,
        };
    }

    function headers(auth: ReturnType<typeof mintAuthCookies>): Record<string, string> {
        return { Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader, 'Content-Type': 'application/json' };
    }

    async function postEvent(auth: ReturnType<typeof mintAuthCookies>, body: unknown): Promise<Response> {
        return fetch(EVENTS_ENDPOINT, { method: 'POST', headers: headers(auth), body: JSON.stringify(body) });
    }

    async function patchEvent(
        auth: ReturnType<typeof mintAuthCookies>,
        path: string,
        body: unknown,
    ): Promise<Response> {
        return fetch(`${EVENTS_ENDPOINT}${path}`, {
            method: 'PATCH',
            headers: headers(auth),
            body: JSON.stringify(body),
        });
    }

    beforeEach(async () => {
        await truncateMysql();
        await dropMongo();
        await query('DELETE FROM booking_settings');
        spyOnGoogleMail();
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        await query('DELETE FROM booking_settings');
    });

    it('rejects an interview created without an attendee email', async () => {
        const auth = await seedRh();
        const events = mockCalendar();

        const res = await postEvent(auth, { summary: 'Entretien', start: START, end: END, isInterview: true });

        expect(res.status).toBe(400);
        expect(((await res.json()) as { error: string }).error).toContain('Email');
        expect(events.size).toBe(0);
    });

    it('still creates a non-interview slot without an attendee email', async () => {
        const auth = await seedRh();
        mockCalendar();

        const res = await postEvent(auth, { summary: 'Créneau', start: START, end: END });

        expect(res.status).toBe(201);
    });

    it('rejects switching an existing slot to interview when no email is set', async () => {
        const auth = await seedRh();
        mockCalendar();
        expect((await postEvent(auth, { summary: 'Créneau', start: START, end: END })).status).toBe(201);

        const res = await patchEvent(auth, '/evt-1', {
            summary: 'Entretien',
            start: START,
            end: END,
            isInterview: true,
        });

        expect(res.status).toBe(400);
        expect(((await res.json()) as { error: string }).error).toContain('Email');
    });
});
