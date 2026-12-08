import { randomUUID } from 'crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../../config/env';
import { tenantTimezone } from '../../../config/tenant';
import { getModels } from '../../../db/mongo/tenant';
import { generateSignature } from '../../../external/crypto';
import { mintAuthCookies } from '../../../../test/helpers/auth';
import { spyOnGoogleMail } from '../../../../test/helpers/googleMail';
import { addDaysToDate, endOfLocalDay, localDate } from '../../../utils/zonedTime';

const API = `http://localhost:${env.API_PORT}`;
const STRONG_PASSWORD = 'Formateur2026!a';

function pedaAuth() {
    return mintAuthCookies({ id: 1, email: 'peda@test.local', role: 'PEDA', permission: 'EMPLOYEE' });
}

function formateurAuth(userId: number) {
    return mintAuthCookies({ id: userId, email: 'formateur@test.local', role: 'FORMATEUR', permission: 'EMPLOYEE' });
}

type Auth = ReturnType<typeof pedaAuth>;

function headers(auth: Auth, json = false): Record<string, string> {
    return {
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        Cookie: auth.cookieHeader,
        'x-csrf-token': auth.csrfHeader,
    };
}

async function call(
    method: string,
    path: string,
    body?: Record<string, unknown>,
    auth: Auth = pedaAuth(),
): Promise<{ status: number; body: any }> {
    const response = await fetch(`${API}/api/formateurs${path}`, {
        method,
        headers: headers(auth, body !== undefined),
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function formateurCall(
    method: string,
    path: string,
    auth: Auth,
    body?: Record<string, unknown>,
): Promise<{ status: number; body: any }> {
    const response = await fetch(`${API}/api/formateur${path}`, {
        method,
        headers: headers(auth, body !== undefined),
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
}

async function createFormateur(overrides: Record<string, unknown> = {}) {
    const suffix = randomUUID().slice(0, 8);
    const { status, body } = await call('POST', '/', {
        name: 'Marie Formatrice',
        email: `marie.${suffix}@test.local`,
        ...overrides,
    });
    expect(status).toBe(201);
    return body.formateur as { id: string; name: string; email: string; account: { userId: number | null } };
}

/** Fiche dotée d'un compte de connexion, comme le fait le Peda depuis la fiche. */
async function withAccount(overrides: Record<string, unknown> = {}) {
    const formateur = await createFormateur(overrides);
    const { status, body } = await call('POST', `/${formateur.id}/account`, { password: STRONG_PASSWORD });
    expect(status).toBe(201);
    return body.formateur as typeof formateur & { account: { userId: number } };
}

/** Promo Filiz minimale : une séance ne se crée que sur une session existante. */
async function seedSession(): Promise<string> {
    const suffix = randomUUID();
    const degreeId = `form-cal-degree-${suffix}`;
    const classId = `form-cal-class-${suffix}`;
    await getModels().FilizDegree.create({
        _id: degreeId,
        degree_type: 'TP',
        title: 'Développeur web',
        prepared_title: 'DW',
        synced_at: new Date(),
    });
    await getModels().FilizClass.create({
        _id: classId,
        degree_id: degreeId,
        name: `Promo calendrier ${suffix.slice(0, 8)}`,
        start_date: '2026-09-01',
        end_date: '2027-06-30',
        synced_at: new Date(),
    });
    return classId;
}

function seanceInput(sessionId: string, overrides: Record<string, unknown> = {}) {
    return {
        sessionId,
        date: addDaysToDate(localDate(new Date(), tenantTimezone()), 5),
        site: 'Nord',
        mode: 'salle',
        formateurName: 'Marie Formatrice',
        formateurEmail: 'formateur@test.local',
        morningClassStart: '08:00',
        morningClassEnd: '12:30',
        afternoonClassStart: null,
        afternoonClassEnd: null,
        morningStart: '08:00',
        morningEnd: '10:30',
        afternoonStart: null,
        afternoonEnd: null,
        ...overrides,
    };
}

async function createSeanceHttp(auth: Auth, input: Record<string, unknown>) {
    const response = await fetch(`${API}/api/emargement/seances`, {
        method: 'POST',
        headers: headers(auth, true),
        body: JSON.stringify(input),
    });
    return { status: response.status, body: await response.json() };
}

async function updateSeanceHttp(auth: Auth, id: string, input: Record<string, unknown>) {
    const response = await fetch(`${API}/api/emargement/seances/${id}`, {
        method: 'PUT',
        headers: headers(auth, true),
        body: JSON.stringify(input),
    });
    return { status: response.status, body: await response.json() };
}

/** Séance posée directement en base, sans passer par le service ni l'invitation. */
async function seedSeance(formateurId: string, email: string, date: string): Promise<void> {
    await getModels().Seance.create({
        _id: randomUUID(),
        session_id: `form-cal-${randomUUID()}`,
        session_nom: 'Promo calendrier',
        date,
        start_time: '09:00',
        end_time: '12:00',
        site: 'Nord',
        mode: 'salle',
        formateur_id: formateurId,
        formateur_name: 'Marie Formatrice',
        formateur_email: email,
        morning_start: '09:00',
        morning_end: '12:00',
        afternoon_start: null,
        afternoon_end: null,
        timezone: tenantTimezone(),
        token_secret: generateSignature(),
        invite_expires_at: endOfLocalDay(date, tenantTimezone()),
        created_by: 1,
    });
}

function futureDate(days: number): string {
    return addDaysToDate(localDate(new Date(), tenantTimezone()), days);
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('espace formateur — calendrier et indisponibilités', () => {
    it('déclare une indisponibilité et la sert dans son calendrier', async () => {
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        const day = futureDate(10);
        await seedSeance(formateur.id, formateur.email, futureDate(12));

        const created = await formateurCall('POST', '/availability', auth, {
            fromDate: day,
            reason: 'Congé',
        });
        expect(created.status).toBe(201);
        expect(created.body.unavailability).toMatchObject({
            fromDate: day,
            toDate: day,
            reason: 'Congé',
            createdBy: 'formateur',
        });

        const calendar = await formateurCall('GET', `/calendar?from=${futureDate(8)}&to=${futureDate(14)}`, auth);
        expect(calendar.status).toBe(200);
        expect(calendar.body.fromDate).toBe(futureDate(8));
        expect(calendar.body.seances).toHaveLength(1);
        expect(calendar.body.seances[0].date).toBe(futureDate(12));
        expect(calendar.body.seances[0].emargementUrl).toContain('/emargement/formateur/');
        expect(calendar.body.unavailabilities).toHaveLength(1);
        expect(calendar.body.unavailabilities[0].fromDate).toBe(day);
    });

    it('refuse une date invalide, une plage inversée et plus d’un an', async () => {
        const formateur = await withAccount();
        const auth = formateurAuth(formateur.account.userId);
        const day = futureDate(10);

        const invalid = await formateurCall('POST', '/availability', auth, { fromDate: '2026-02-31' });
        expect(invalid.status).toBe(400);
        expect(invalid.body.code).toBe('validation');

        const reversed = await formateurCall('POST', '/availability', auth, {
            fromDate: day,
            toDate: futureDate(9),
        });
        expect(reversed.status).toBe(400);

        const tooLong = await formateurCall('POST', '/availability', auth, {
            fromDate: day,
            toDate: addDaysToDate(day, 400),
        });
        expect(tooLong.status).toBe(400);

        const missingReason = await formateurCall('POST', '/availability', auth, {
            fromDate: day,
            toDate: addDaysToDate(day, 2),
        });
        expect(missingReason.status).toBe(201);
        expect(missingReason.body.unavailability.reason).toBeNull();
    });

    it('ne laisse pas un formateur retirer l’indisponibilité d’un autre', async () => {
        const first = await withAccount();
        const second = await withAccount();
        const day = futureDate(11);

        const created = await formateurCall('POST', '/availability', formateurAuth(first.account.userId), {
            fromDate: day,
        });
        const id = created.body.unavailability.id;

        const stolen = await formateurCall('DELETE', `/availability/${id}`, formateurAuth(second.account.userId));
        expect(stolen.status).toBe(404);

        const removed = await formateurCall('DELETE', `/availability/${id}`, formateurAuth(first.account.userId));
        expect(removed.status).toBe(204);
        const list = await formateurCall('GET', '/availability', formateurAuth(first.account.userId));
        expect(list.body.unavailabilities).toHaveLength(0);
    });

    it('refuse un compte sans fiche formateur', async () => {
        const orphan = formateurAuth(999_999);
        expect((await formateurCall('GET', '/calendar?from=2026-12-01&to=2026-12-31', orphan)).status).toBe(403);
        expect((await formateurCall('POST', '/availability', orphan, { fromDate: '2026-12-01' })).status).toBe(403);
    });

    it('expose les indisponibilités à venir dans l’annuaire du Peda', async () => {
        const formateur = await createFormateur();
        const day = futureDate(6);
        const created = await call('POST', `/${formateur.id}/availability`, { fromDate: day, reason: 'Séminaire' });
        expect(created.status).toBe(201);
        expect(created.body.unavailability.createdBy).toBe('peda');

        const list = await call('GET', '/');
        const row = list.body.formateurs.find((entry: { id: string }) => entry.id === formateur.id);
        expect(row.unavailabilities).toHaveLength(1);
        expect(row.unavailabilities[0]).toMatchObject({ fromDate: day, reason: 'Séminaire' });

        const detail = await call('GET', `/${formateur.id}`);
        expect(
            detail.body.formateur.history.some((e: { action: string }) => e.action === 'unavailability_created'),
        ).toBe(true);
    });
});

describe('affectation d’une séance — blocage sur indisponibilité', () => {
    it('refuse la création sur un jour indisponible, puis accepte un override journalisé', async () => {
        spyOnGoogleMail();
        const formateur = await withAccount();
        const day = futureDate(5);
        const classId = await seedSession();

        const declared = await call('POST', `/${formateur.id}/availability`, { fromDate: day, reason: 'Congé' });
        expect(declared.status).toBe(201);

        const blocked = await createSeanceHttp(
            pedaAuth(),
            seanceInput(classId, {
                date: day,
                formateurId: formateur.id,
                formateurName: formateur.name,
                formateurEmail: formateur.email,
            }),
        );
        expect(blocked.status).toBe(409);
        expect(blocked.body.code).toBe('unavailable');
        expect(blocked.body.error).toContain('indisponible');

        const forced = await createSeanceHttp(
            pedaAuth(),
            seanceInput(classId, {
                date: day,
                formateurId: formateur.id,
                formateurName: formateur.name,
                formateurEmail: formateur.email,
                force: true,
            }),
        );
        expect(forced.status).toBe(201);
        expect(forced.body.seance.date).toBe(day);

        const detail = await call('GET', `/${formateur.id}`);
        const actions = detail.body.formateur.history.map((entry: { action: string }) => entry.action);
        expect(actions).toContain('seance_forced');
    });

    it('accepte une création sur un jour disponible', async () => {
        spyOnGoogleMail();
        const formateur = await createFormateur();
        const classId = await seedSession();
        await call('POST', `/${formateur.id}/availability`, { fromDate: futureDate(20) });

        const created = await createSeanceHttp(
            pedaAuth(),
            seanceInput(classId, {
                date: futureDate(21),
                formateurId: formateur.id,
                formateurName: formateur.name,
                formateurEmail: formateur.email,
            }),
        );
        expect(created.status).toBe(201);
    });

    it('refuse le déplacement d’une séance vers un jour indisponible', async () => {
        spyOnGoogleMail();
        const formateur = await withAccount();
        const from = futureDate(30);
        const to = futureDate(32);
        const classId = await seedSession();

        const created = await createSeanceHttp(
            pedaAuth(),
            seanceInput(classId, {
                date: from,
                formateurId: formateur.id,
                formateurName: formateur.name,
                formateurEmail: formateur.email,
            }),
        );
        expect(created.status).toBe(201);
        const seanceId = created.body.seance.id;

        await call('POST', `/${formateur.id}/availability`, { fromDate: to });

        const blocked = await updateSeanceHttp(pedaAuth(), seanceId, { date: to });
        expect(blocked.status).toBe(409);
        expect(blocked.body.code).toBe('unavailable');

        const forced = await updateSeanceHttp(pedaAuth(), seanceId, { date: to, force: true });
        expect(forced.status).toBe(200);
        expect(forced.body.seance.date).toBe(to);

        const detail = await call('GET', `/${formateur.id}`);
        expect(detail.body.formateur.history.some((e: { action: string }) => e.action === 'seance_forced')).toBe(true);
    });

    it('ne bloque pas une modification d’heure ou de lieu sans changement de date', async () => {
        spyOnGoogleMail();
        const formateur = await withAccount();
        const day = futureDate(40);
        const classId = await seedSession();

        const created = await createSeanceHttp(
            pedaAuth(),
            seanceInput(classId, {
                date: day,
                formateurId: formateur.id,
                formateurName: formateur.name,
                formateurEmail: formateur.email,
            }),
        );
        expect(created.status).toBe(201);

        // Le formateur déclare son indisponibilité *après* la planification : la
        // séance existante reste modifiable, sinon la déclaration la figerait.
        await call('POST', `/${formateur.id}/availability`, { fromDate: day });

        const updated = await updateSeanceHttp(pedaAuth(), created.body.seance.id, {
            location: 'Salle 305',
            morningEnd: '11:00',
        });
        expect(updated.status).toBe(200);
        expect(updated.body.seance.location).toBe('Salle 305');
        expect(updated.body.seance.morningEnd).toBe('11:00');
    });
});
