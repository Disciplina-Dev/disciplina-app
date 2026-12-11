import { describe, it, expect, beforeEach } from 'vitest';
import { mintAuthCookies } from '../../../../test/helpers/auth';
import { truncateMysql } from '../../../../test/helpers/db';
import { CandidateRepository } from '../../../repositories/mongo/CandidateRepository';
import { seedOffer } from '../../../../test/helpers/seedOffer';
import type { SeedOfferInput } from '../../../../test/helpers/seedOffer';
import { env } from '../../../config/env';
import { CandidateStatus, TitleProfessionalType, TrainingSite } from '../../../types/candidate.types';
import { OfferStatus, DesiredSex, Localisation, Sector, MatchedCandidateStatus } from '../../../types/matching.types';
import { CompanyRegion } from '../../../types/needsAnalysisNoSql.types';
import { CandidateService } from '../../../services/CandidateService';
import { getModels } from '../../../db/mongo/tenant';
import pool from '../../../db/mysql/connection';

const ENDPOINT = `http://localhost:${env.API_PORT}/api/graphql/candidates`;

describe('GraphQL candidate queries', () => {
    it('returns an empty list when no candidates exist', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Cookie: auth.cookieHeader,
                'x-csrf-token': auth.csrfHeader,
            },
            body: JSON.stringify({ query: '{ candidates { id status tpTypes } }' }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.candidates).toEqual([]);
    });

    it('returns all seeded candidates with camelCase fields', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = Date.now();
        const repo = new CandidateRepository();

        const c1 = await repo.create({
            _id: `id-${suffix}-1`,
            candidate_id: `id-${suffix}-1`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `Alice ${suffix}`, email: `alice-${suffix}@test.local`, phone: '0100000001' },
        });
        const c2 = await repo.create({
            _id: `id-${suffix}-2`,
            candidate_id: `id-${suffix}-2`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.CONTRACT,
            identity: { full_name: `Bob ${suffix}`, email: `bob-${suffix}@test.local`, phone: '0100000002' },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Cookie: auth.cookieHeader,
                'x-csrf-token': auth.csrfHeader,
            },
            body: JSON.stringify({
                query: `{ candidates { id status tpTypes identity { fullName email } } }`,
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.candidates).toHaveLength(2);
        expect(json.data.candidates[0].id).toBe(c1._id);
        expect(json.data.candidates[0].identity.fullName).toBe(`Alice ${suffix}`);
        expect(json.data.candidates[0].tpTypes).toEqual(['AD']);
        expect(json.data.candidates[1].id).toBe(c2._id);
        expect(json.data.candidates[1].identity.fullName).toBe(`Bob ${suffix}`);
        expect(json.data.candidates[1].tpTypes).toEqual(['CC']);
    });

    it('maps a legacy continuous immersion schedule to morning start / afternoon end', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = Date.now();
        const repo = new CandidateRepository();

        const candidate = await repo.create({
            _id: `legacy-imm-schedule-${suffix}`,
            candidate_id: `legacy-imm-schedule-${suffix}`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.IMMERSING,
            identity: { full_name: `Legacy ${suffix}`, email: `legacy-${suffix}@test.local`, phone: '0100000021' },
            immersion_schedule: [{ day: 'Lundi', start_hour: '08:00', end_hour: '17:00' }],
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Cookie: auth.cookieHeader,
                'x-csrf-token': auth.csrfHeader,
            },
            body: JSON.stringify({
                query: `query($id: String!) {
                    candidate(id: $id) {
                        immersionSchedule { day morningStartHour morningEndHour afternoonStartHour afternoonEndHour }
                    }
                }`,
                variables: { id: candidate._id },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.candidate.immersionSchedule).toEqual([
            {
                day: 'Lundi',
                morningStartHour: '08:00',
                morningEndHour: null,
                afternoonStartHour: null,
                afternoonEndHour: '17:00',
            },
        ]);
    });

    it('paginates candidates with cursors via candidatesPage', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `page-${Date.now()}`;
        const repo = new CandidateRepository();

        const ids = [`${suffix}-1`, `${suffix}-2`, `${suffix}-3`];
        await Promise.all(
            ids.map((id) =>
                repo.create({
                    _id: id,
                    candidate_id: id,
                    tp_types: [TitleProfessionalType.AD],
                    status: CandidateStatus.SEEKING,
                    identity: { full_name: `Candidate ${id}`, email: `${id}@test.local`, phone: '0100000000' },
                }),
            ),
        );

        const query = `query($first: Int, $after: String) {
            candidatesPage(first: $first, after: $after) {
                edges { cursor node { id } }
                pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
                totalCount
            }
        }`;

        const firstPageRes = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({ query, variables: { first: 2 } }),
        });
        const firstPage = (await firstPageRes.json()).data.candidatesPage;

        expect(firstPage.edges).toHaveLength(2);
        expect(firstPage.pageInfo.hasNextPage).toBe(true);
        expect(firstPage.totalCount).toBe(3);

        const secondPageRes = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({ query, variables: { first: 2, after: firstPage.pageInfo.endCursor } }),
        });
        const secondPage = (await secondPageRes.json()).data.candidatesPage;

        const seenIds = [...firstPage.edges, ...secondPage.edges].map((e: any) => e.node.id);
        expect(seenIds).toEqual(expect.arrayContaining(ids));
    });

    it('returns a candidate by id with camelCase fields', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = Date.now();
        const repo = new CandidateRepository();

        const seeded = await repo.create({
            _id: `find-by-id-${suffix}`,
            candidate_id: `find-by-id-${suffix}`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `Target ${suffix}`, email: `target-${suffix}@test.local`, phone: '0600000000' },
            desired_sectors: ['RESTAURATION', 'COMMERCIAL'],
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Cookie: auth.cookieHeader,
                'x-csrf-token': auth.csrfHeader,
            },
            body: JSON.stringify({
                query: `query($id: String!) { candidate(id: $id) { id status tpTypes identity { fullName email } desiredSectors } }`,
                variables: { id: seeded._id },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.candidate.id).toBe(seeded._id);
        expect(json.data.candidate.identity.email).toBe(`target-${suffix}@test.local`);
        expect(json.data.candidate.desiredSectors).toEqual(['RESTAURATION', 'COMMERCIAL']);
    });

    it('exposes the stored consentments on a candidate', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = Date.now();
        const repo = new CandidateRepository();
        const consentDate = new Date('2026-08-01T10:00:00.000Z');

        const seeded = await repo.create({
            _id: `consent-${suffix}`,
            candidate_id: `consent-${suffix}`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `Consent ${suffix}`, email: `consent-${suffix}@test.local`, phone: '0600000001' },
            consentments: {
                data_processing: true,
                data_sharing: true,
                ai_processing: false,
                photo_processing: true,
                consent_date: consentDate,
                consent_version: '2026-11-v2',
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Cookie: auth.cookieHeader,
                'x-csrf-token': auth.csrfHeader,
            },
            body: JSON.stringify({
                query: `query($id: String!) { candidate(id: $id) { consentments { dataProcessing dataSharing aiProcessing photoProcessing consentDate consentVersion } } }`,
                variables: { id: seeded._id },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.candidate.consentments).toEqual({
            dataProcessing: true,
            dataSharing: true,
            aiProcessing: false,
            photoProcessing: true,
            consentDate: consentDate.toISOString(),
            consentVersion: '2026-11-v2',
        });
    });

    it('returns null for a non-existent candidate id', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Cookie: auth.cookieHeader,
                'x-csrf-token': auth.csrfHeader,
            },
            body: JSON.stringify({
                query: `query($id: String!) { candidate(id: $id) { id } }`,
                variables: { id: 'non-existent-id' },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.candidate).toBeNull();
    });

    it('rejects unauthenticated requests', async () => {
        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: '{ candidates { id } }' }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeDefined();
        expect(json.errors[0].message).toMatch(/unauthorized/i);
    });
});

describe('candidateStats', () => {
    it('returns total and breakdowns by status, tpType, and trainingSite', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `stats-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-1`,
            candidate_id: `${suffix}-1`,
            tp_types: [TitleProfessionalType.REM],
            status: CandidateStatus.SEEKING,
            training_site: TrainingSite.SUD_SAINT_PIERRE,
            identity: { full_name: `Stats A ${suffix}`, email: `sa-${suffix}@test.local`, phone: '0600000000' },
        });
        await repo.create({
            _id: `${suffix}-2`,
            candidate_id: `${suffix}-2`,
            tp_types: [TitleProfessionalType.REM],
            status: CandidateStatus.CONTRACT,
            training_site: TrainingSite.SUD_SAINT_PIERRE,
            identity: { full_name: `Stats B ${suffix}`, email: `sb-${suffix}@test.local`, phone: '0600000001' },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `{ candidateStats { total byStatus { key count } byTpType { key count } byTrainingSite { key count } byTpAndStatus { tpType status count } } }`,
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const s = json.data.candidateStats;
        expect(s.total).toBeGreaterThanOrEqual(2);
        expect(s.byStatus.find((b: any) => b.key === 'SEEKING')?.count).toBeGreaterThanOrEqual(1);
        expect(s.byStatus.find((b: any) => b.key === 'CONTRACT')?.count).toBeGreaterThanOrEqual(1);
        expect(s.byTpType.find((b: any) => b.key === 'REM')?.count).toBeGreaterThanOrEqual(2);
        expect(s.byTrainingSite.find((b: any) => b.key === 'SUD_SAINT_PIERRE')?.count).toBeGreaterThanOrEqual(2);
        const tpStatus = s.byTpAndStatus.find((b: any) => b.tpType === 'REM' && b.status === 'SEEKING');
        expect(tpStatus?.count).toBeGreaterThanOrEqual(1);
    });
});

describe('candidateStats sector scoping', () => {
    const suffix = `sector-${Date.now()}`;
    let repo: CandidateRepository;

    /** Crée un user RH en base, secteurs géographiques + permission fournis. */
    async function seedUser(sectors: string[], permissionId: number): Promise<number> {
        const conn = await pool.getConnection();
        try {
            const email = `${suffix}-${Math.random().toString(36).slice(2)}@test.local`;
            const [result] = await conn.execute(
                'INSERT INTO users (email, first_name, last_name, password, role_id, permission_id, sectors) VALUES (?, ?, ?, ?, ?, ?, ?)',
                [
                    email,
                    'Sector',
                    'Test',
                    `pwd-${suffix}`,
                    2,
                    permissionId,
                    sectors.length > 0 ? JSON.stringify(sectors) : null,
                ],
            );
            const userId = (result as any).insertId;
            if (sectors.length > 0) {
                await conn.execute(
                    `INSERT INTO user_sectors (user_id, sector_id) SELECT ?, id FROM sectors WHERE level IN ('region', 'sector') AND label IN (${sectors.map(() => '?').join(', ')})`,
                    [userId, ...sectors],
                );
            }
            return userId;
        } finally {
            conn.release();
        }
    }

    async function seedCandidate(id: string, sector: string): Promise<void> {
        await repo.create({
            _id: id,
            candidate_id: id,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            owner: { user_id: 1, name: 'Owner', sector },
            identity: { full_name: `Cand ${id}`, email: `${id}@test.local`, phone: '0600000000' },
        });
    }

    async function statsFor(auth: { cookieHeader: string; csrfHeader: string }, sectors?: string[]): Promise<any> {
        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($s: [String!]) { candidateStats(sectors: $s) { total } }`,
                variables: { s: sectors },
            }),
        });
        const json = await res.json();
        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        return json.data.candidateStats;
    }

    beforeEach(async () => {
        await truncateMysql();
        repo = new CandidateRepository();
    });

    it('clamps a plain RH to their own sectors even when all sectors are requested', async () => {
        const rhId = await seedUser(['Nord-Est'], 1);
        await seedCandidate(`${suffix}-nord`, 'Nord-Est');
        await seedCandidate(`${suffix}-ouest`, 'Ouest');
        const auth = mintAuthCookies({
            id: rhId,
            email: `rh-${suffix}@test.local`,
            role: 'RH',
            permission: 'EMPLOYEE',
        });

        const all = await statsFor(auth, ['Nord-Est', 'Ouest']);
        expect(all.total).toBe(1); // uniquement son secteur
        expect(all.total).not.toBe(2);
    });

    it('ignores a request for a sector the RH does not belong to', async () => {
        const rhId = await seedUser(['Nord-Est'], 1);
        await seedCandidate(`${suffix}-nord`, 'Nord-Est');
        await seedCandidate(`${suffix}-ouest`, 'Ouest');
        const auth = mintAuthCookies({
            id: rhId,
            email: `rh-${suffix}@test.local`,
            role: 'RH',
            permission: 'EMPLOYEE',
        });

        const ouestOnly = await statsFor(auth, ['Ouest']);
        // « Ouest » est hors périmètre → on reste sur ses propres secteurs (jamais « tous »).
        expect(ouestOnly.total).toBe(1);
    });

    it('lets ADMIN/RESPONSABLE request any sector', async () => {
        await seedCandidate(`${suffix}-nord`, 'Nord-Est');
        await seedCandidate(`${suffix}-ouest`, 'Ouest');
        const admin = mintAuthCookies({ id: 1, email: `admin-${suffix}@test.local`, role: 'RH', permission: 'ADMIN' });

        const all = await statsFor(admin, ['Nord-Est', 'Ouest']);
        expect(all.total).toBe(2);
    });

    it('keeps a RH with no sector assigned unrestricted', async () => {
        const rhId = await seedUser([], 1);
        await seedCandidate(`${suffix}-nord`, 'Nord-Est');
        await seedCandidate(`${suffix}-ouest`, 'Ouest');
        const auth = mintAuthCookies({
            id: rhId,
            email: `rh-${suffix}@test.local`,
            role: 'RH',
            permission: 'EMPLOYEE',
        });

        const all = await statsFor(auth, ['Nord-Est', 'Ouest']);
        expect(all.total).toBe(2);
    });
});

describe('matchCandidate', () => {
    /** Ids des « offres correspondantes » renvoyées par la fiche candidat. */
    async function matchedOfferIds(candidateId: string): Promise<string[]> {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { matchCandidate(id: $id) { matchedOffers { id } } }`,
                variables: { id: candidateId },
            }),
        });
        const json = await res.json();
        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        return (json.data.matchCandidate.matchedOffers ?? []).map((o: { id: string }) => o.id);
    }

    /** Identité minimale d'un candidat de test. */
    function identityOf(id: string, overrides: Record<string, unknown> = {}) {
        return {
            full_name: `Match ${id}`,
            email: `${id}@test.local`,
            phone: '0600000000',
            age: 28,
            driving_license_b: true,
            sex: DesiredSex.MIXTE,
            ...overrides,
        };
    }

    /** Candidat minimal compatible avec les offres de ces tests (sauf mention contraire). */
    function candidateInput(id: string, overrides: Record<string, unknown> = {}) {
        return {
            _id: id,
            candidate_id: id,
            tp_types: [TitleProfessionalType.NTC],
            status: CandidateStatus.SEEKING,
            identity: identityOf(id),
            desired_sectors: [Sector.STATION],
            job_info: { geographic_mobility: [Localisation.SAINT_BENOIT] },
            ...overrides,
        } as Parameters<CandidateRepository['create']>[0];
    }

    function compatibleOffer(id: string, overrides: Record<string, unknown> = {}): SeedOfferInput {
        return {
            _id: id,
            company_name: `Corp ${id}`,
            desired_tp: TitleProfessionalType.NTC,
            driving_license_b: true,
            desired_sex: DesiredSex.MIXTE,
            age_range: '20-40',
            localisation: [Localisation.SAINT_BENOIT],
            activities: [Sector.STATION],
            status: OfferStatus.NOT_MATCHED,
            ...overrides,
        } as SeedOfferInput;
    }

    it('returns matched jobs for a compatible candidate', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `mc-${Date.now()}`;
        const candidateRepo = new CandidateRepository();

        const candidateId = `cand-mc-${suffix}`;
        await candidateRepo.create({
            _id: candidateId,
            candidate_id: candidateId,
            tp_types: [TitleProfessionalType.NTC],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Match Me ${suffix}`,
                email: `matchme-${suffix}@test.local`,
                phone: '0600000000',
                age: 28,
                driving_license_b: true,
                sex: DesiredSex.MIXTE,
            },
            desired_sectors: [Sector.STATION],
            job_info: { geographic_mobility: [Localisation.SAINT_BENOIT] },
        });

        const offerId = `job-mc-${suffix}`;
        await seedOffer({
            _id: offerId,
            company_name: `Match Corp ${suffix}`,
            desired_tp: TitleProfessionalType.NTC,
            driving_license_b: true,
            desired_sex: DesiredSex.MIXTE,
            age_range: '20-40',
            localisation: [Localisation.SAINT_BENOIT],
            sector: Sector.STATION,
            activities: [Sector.STATION],
            status: OfferStatus.NOT_MATCHED,
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { matchCandidate(id: $id) { id matchedOffers { id companyName } } }`,
                variables: { id: candidateId },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.matchCandidate.id).toBe(candidateId);
        expect(json.data.matchCandidate.matchedOffers).toContainEqual(
            expect.objectContaining({ id: offerId, companyName: `Match Corp ${suffix}` }),
        );
    });

    it('does not propose offers in a sector the candidate did not tick', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `mc-sector-${Date.now()}`;
        const candidateRepo = new CandidateRepository();

        const candidateId = `cand-mc-sector-${suffix}`;
        await candidateRepo.create({
            _id: candidateId,
            candidate_id: candidateId,
            tp_types: [TitleProfessionalType.NTC],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Sector Me ${suffix}`,
                email: `sectorme-${suffix}@test.local`,
                phone: '0600000000',
                age: 28,
                driving_license_b: true,
                sex: DesiredSex.MIXTE,
            },
            // Le candidat ne veut pas de restauration.
            desired_sectors: [Sector.STATION],
            job_info: { geographic_mobility: [Localisation.SAINT_BENOIT] },
        });

        const offerId = `job-mc-sector-${suffix}`;
        await seedOffer({
            _id: offerId,
            company_name: `Restaurant Corp ${suffix}`,
            desired_tp: TitleProfessionalType.NTC,
            driving_license_b: true,
            desired_sex: DesiredSex.MIXTE,
            age_range: '20-40',
            localisation: [Localisation.SAINT_BENOIT],
            activities: [Sector.RESTAURATION],
            status: OfferStatus.NOT_MATCHED,
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { matchCandidate(id: $id) { matchedOffers { id } } }`,
                variables: { id: candidateId },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const matchedIds = (json.data.matchCandidate.matchedOffers ?? []).map((o: { id: string }) => o.id);
        expect(matchedIds).not.toContain(offerId);
    });

    it('does not propose offers deactivated in the company directory', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `mc-inactive-${Date.now()}`;
        const candidateRepo = new CandidateRepository();

        const candidateId = `cand-mc-inactive-${suffix}`;
        await candidateRepo.create({
            _id: candidateId,
            candidate_id: candidateId,
            tp_types: [TitleProfessionalType.NTC],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Inactive Match ${suffix}`,
                email: `inactivematch-${suffix}@test.local`,
                phone: '0600000000',
                age: 28,
                driving_license_b: true,
                sex: DesiredSex.MIXTE,
            },
            desired_sectors: [Sector.STATION],
            job_info: { geographic_mobility: [Localisation.SAINT_BENOIT] },
        });

        const offerInput = {
            desired_tp: TitleProfessionalType.NTC,
            driving_license_b: true,
            desired_sex: DesiredSex.MIXTE,
            age_range: '20-40',
            localisation: [Localisation.SAINT_BENOIT],
            activities: [Sector.STATION],
            status: OfferStatus.NOT_MATCHED,
        };

        const inactiveId = `job-mc-inactive-${suffix}`;
        await seedOffer({ ...offerInput, _id: inactiveId, company_name: `Inactive Corp ${suffix}`, is_active: false });

        // Offre sans override : elle hérite du statut de son AB et reste proposée.
        const inheritedId = `job-mc-inherited-${suffix}`;
        await seedOffer({ ...offerInput, _id: inheritedId, company_name: `Inherited Corp ${suffix}` });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { matchCandidate(id: $id) { matchedOffers { id } } }`,
                variables: { id: candidateId },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const matchedIds = (json.data.matchCandidate.matchedOffers ?? []).map((o: { id: string }) => o.id);
        expect(matchedIds).not.toContain(inactiveId);
        expect(matchedIds).toContain(inheritedId);
    });

    it('hides an offer deactivated after being assigned to the candidate', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `mc-inactive-assigned-${Date.now()}`;
        const candidateRepo = new CandidateRepository();

        const candidateId = `cand-mc-inactive-assigned-${suffix}`;
        await candidateRepo.create({
            _id: candidateId,
            candidate_id: candidateId,
            tp_types: [TitleProfessionalType.NTC],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Assigned Inactive ${suffix}`,
                email: `assignedinactive-${suffix}@test.local`,
                phone: '0600000000',
                age: 28,
                driving_license_b: true,
                sex: DesiredSex.MIXTE,
            },
            desired_sectors: [Sector.STATION],
            job_info: { geographic_mobility: [Localisation.SAINT_BENOIT] },
        });

        const offerId = `job-mc-inactive-assigned-${suffix}`;
        await seedOffer({
            _id: offerId,
            company_name: `Assigned Inactive Corp ${suffix}`,
            desired_tp: TitleProfessionalType.NTC,
            driving_license_b: true,
            desired_sex: DesiredSex.MIXTE,
            age_range: '20-40',
            localisation: [Localisation.SAINT_BENOIT],
            activities: [Sector.STATION],
            status: OfferStatus.CV_SEND,
            candidates: [
                {
                    id: candidateId,
                    full_name: `Assigned Inactive ${suffix}`,
                    status: MatchedCandidateStatus.SEND,
                },
            ],
            is_active: false,
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { matchCandidate(id: $id) { matchedOffers { id } } }`,
                variables: { id: candidateId },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const matchedIds = (json.data.matchCandidate.matchedOffers ?? []).map((o: { id: string }) => o.id);
        expect(matchedIds).not.toContain(offerId);
    });

    it('keeps a rupture (CANCELLED) candidate eligible for offers', async () => {
        const suffix = `mc-rupture-${Date.now()}`;
        const candidateId = `cand-${suffix}`;
        await new CandidateRepository().create(candidateInput(candidateId, { status: CandidateStatus.CANCELLED }));
        await seedOffer(compatibleOffer(`job-${suffix}`));

        // Même périmètre que la page Matching : une rupture doit rester rematchée.
        await expect(matchedOfferIds(candidateId)).resolves.toContain(`job-${suffix}`);
    });

    it('applies the age maximum even when no minimum is set', async () => {
        const suffix = `mc-agemax-${Date.now()}`;
        const candidateId = `cand-${suffix}`;
        await new CandidateRepository().create(
            candidateInput(candidateId, { identity: identityOf(candidateId, { age: 30 }) }),
        );
        const tooYoung = `job-too-young-${suffix}`;
        const compatible = `job-age-ok-${suffix}`;
        await seedOffer(compatibleOffer(tooYoung, { criteria: { age_min: null, age_max: 25 } }));
        await seedOffer(compatibleOffer(compatible, { criteria: { age_min: null, age_max: 35 } }));

        const ids = await matchedOfferIds(candidateId);
        expect(ids).not.toContain(tooYoung);
        expect(ids).toContain(compatible);
    });

    it('applies the age minimum even when no maximum is set', async () => {
        const suffix = `mc-agemin-${Date.now()}`;
        const candidateId = `cand-${suffix}`;
        await new CandidateRepository().create(
            candidateInput(candidateId, { identity: identityOf(candidateId, { age: 20 }) }),
        );
        const tooOld = `job-too-old-${suffix}`;
        const compatible = `job-age-ok-${suffix}`;
        await seedOffer(compatibleOffer(tooOld, { criteria: { age_min: 25, age_max: null } }));
        await seedOffer(compatibleOffer(compatible, { criteria: { age_min: 18, age_max: null } }));

        const ids = await matchedOfferIds(candidateId);
        expect(ids).not.toContain(tooOld);
        expect(ids).toContain(compatible);
    });

    it('excludes an offer requiring a licence or a vehicle the candidate does not have', async () => {
        const suffix = `mc-licence-${Date.now()}`;
        const candidateId = `cand-${suffix}`;
        await new CandidateRepository().create(
            candidateInput(candidateId, {
                identity: identityOf(candidateId, { driving_license_b: false, has_vehicle: false }),
            }),
        );
        const needsLicence = `job-licence-${suffix}`;
        const needsVehicle = `job-vehicle-${suffix}`;
        const compatible = `job-no-requirement-${suffix}`;
        await seedOffer(compatibleOffer(needsLicence, { criteria: { driving_license: true } }));
        await seedOffer(compatibleOffer(needsVehicle, { criteria: { driving_license: false, has_vehicle: true } }));
        await seedOffer(compatibleOffer(compatible, { criteria: { driving_license: false, has_vehicle: false } }));

        const ids = await matchedOfferIds(candidateId);
        expect(ids).not.toContain(needsLicence);
        expect(ids).not.toContain(needsVehicle);
        expect(ids).toContain(compatible);
    });

    it('ignores an offer whose only activity sector is « Aucun »', async () => {
        const suffix = `mc-none-${Date.now()}`;
        const candidateId = `cand-${suffix}`;
        await new CandidateRepository().create(candidateInput(candidateId));
        const offerId = `job-none-${suffix}`;
        await seedOffer(compatibleOffer(offerId, { activities: [Sector.NONE] }));

        // « Aucun » = secteur non renseigné : le critère secteur doit être neutre.
        await expect(matchedOfferIds(candidateId)).resolves.toContain(offerId);
    });

    it('only proposes offers located in the candidate zone', async () => {
        const suffix = `mc-geo-${Date.now()}`;
        const candidateId = `cand-${suffix}`;
        await new CandidateRepository().create(candidateInput(candidateId));
        const otherZone = `job-sud-${suffix}`;
        const sameZone = `job-nord-${suffix}`;
        await seedOffer(compatibleOffer(otherZone, { localisation: [Localisation.SAINT_PIERRE] }));
        await seedOffer(compatibleOffer(sameZone, { localisation: [Localisation.SAINTE_MARIE] }));

        const ids = await matchedOfferIds(candidateId);
        expect(ids).not.toContain(otherZone);
        expect(ids).toContain(sameZone);
    });

    it('does not fall back to the AB region when the offer carries its own communes', async () => {
        const suffix = `mc-geo-fallback-${Date.now()}`;
        const candidateId = `cand-${suffix}`;
        // Candidat du Nord.
        await new CandidateRepository().create(
            candidateInput(candidateId, { job_info: { geographic_mobility: [Localisation.SAINT_DENIS] } }),
        );
        // Même AB « NORD » (repli de secteur) mais offre située dans le Sud :
        // ce sont les communes de l'offre qui font foi.
        const otherZone = `job-sud-fallback-${suffix}`;
        const sameZone = `job-nord-fallback-${suffix}`;
        await seedOffer(
            compatibleOffer(otherZone, {
                company_sector: CompanyRegion.NORD,
                localisation: [Localisation.SAINT_PIERRE],
            }),
        );
        await seedOffer(
            compatibleOffer(sameZone, {
                company_sector: CompanyRegion.NORD,
                localisation: [Localisation.SAINTE_MARIE],
            }),
        );

        const ids = await matchedOfferIds(candidateId);
        expect(ids).not.toContain(otherZone);
        expect(ids).toContain(sameZone);
    });

    it('matches a legacy candidate that only carries the old scalar tp_type', async () => {
        const suffix = `mc-legacy-${Date.now()}`;
        const candidateId = `cand-${suffix}`;
        // Document hérité (schéma actuel = tp_types) inséré tel quel en base.
        await getModels().Candidate.collection.insertOne({
            _id: candidateId,
            candidate_id: candidateId,
            tp_type: 'SA',
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Legacy ${suffix}`,
                email: `${candidateId}@test.local`,
                phone: '0600000000',
                age: 28,
                driving_license_b: true,
            },
            desired_sectors: [Sector.STATION],
            job_info: { geographic_mobility: [Localisation.SAINT_BENOIT] },
        } as never);
        const offerId = `job-legacy-${suffix}`;
        // « SA » est l'ancien code de CADGA : l'offre CADGA doit correspondre.
        await seedOffer(compatibleOffer(offerId, { desired_tp: TitleProfessionalType.CADGA }));

        await expect(matchedOfferIds(candidateId)).resolves.toContain(offerId);
    });

    it('errors when candidate is not found', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { matchCandidate(id: $id) { id } }`,
                variables: { id: 'ghost-candidate-id' },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeDefined();
        expect(json.errors[0].message).toMatch(/not found/i);
    });
});

describe('UNAVAILABLE availability transition', () => {
    it('reverts an UNAVAILABLE candidate to SEEKING once the availability date has passed', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `unavail-${Date.now()}`;
        const repo = new CandidateRepository();

        const candidateId = `cand-${suffix}`;
        await repo.create({
            _id: candidateId,
            candidate_id: candidateId,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.UNAVAILABLE,
            identity: { full_name: `Unavail ${suffix}`, email: `${suffix}@test.local`, phone: '0600000000' },
            job_info: { availability_date: new Date('2020-01-01') },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { candidate(id: $id) { id status } }`,
                variables: { id: candidateId },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.candidate.status).toBe('SEEKING');

        const persisted = await repo.findById(candidateId);
        expect(persisted?.status).toBe(CandidateStatus.SEEKING);
    });

    it('keeps an UNAVAILABLE candidate unavailable while the availability date is still in the future', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `stillunavail-${Date.now()}`;
        const repo = new CandidateRepository();

        const candidateId = `cand-${suffix}`;
        const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
        await repo.create({
            _id: candidateId,
            candidate_id: candidateId,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.UNAVAILABLE,
            identity: { full_name: `Still ${suffix}`, email: `${suffix}@test.local`, phone: '0600000001' },
            job_info: { availability_date: future },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { candidate(id: $id) { id status } }`,
                variables: { id: candidateId },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.data.candidate.status).toBe('UNAVAILABLE');
    });
});

describe('unmaskCandidateSsn', () => {
    it('returns the decrypted social security number for an authorized RH user', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `ssn-${Date.now()}`;
        const service = new CandidateService();
        const candidateId = `cand-ssn-${suffix}`;
        const plainSsn = '123456789012345';

        await service.create({
            _id: candidateId,
            candidate_id: candidateId,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Ssn Reveal ${suffix}`,
                email: `ssn-reveal-${suffix}@test.local`,
                phone: '0600000000',
                social_security_number: plainSsn,
            } as any,
        } as any);

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { unmaskCandidateSsn(id: $id) }`,
                variables: { id: candidateId },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.unmaskCandidateSsn).toBe(plainSsn);
    });

    it('returns null when the candidate has no social security number', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `ssn-none-${Date.now()}`;
        const repo = new CandidateRepository();
        const candidateId = `cand-${suffix}`;

        await repo.create({
            _id: candidateId,
            candidate_id: candidateId,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `No Ssn ${suffix}`, email: `${suffix}@test.local`, phone: '0600000000' },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($id: String!) { unmaskCandidateSsn(id: $id) }`,
                variables: { id: candidateId },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        expect(json.data.unmaskCandidateSsn).toBeNull();
    });

    it('rejects unauthenticated requests', async () => {
        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: `query($id: String!) { unmaskCandidateSsn(id: $id) }`,
                variables: { id: 'irrelevant-id' },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeDefined();
        expect(json.errors[0].message).toMatch(/unauthorized/i);
    });
});

describe('candidatesPage with filters', () => {
    it('filters by tpType', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `flt-tp-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-rem-1`,
            candidate_id: `${suffix}-rem-1`,
            tp_types: [TitleProfessionalType.CADGA],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `FLT-TP-${suffix} A`, email: `ftp-a-${suffix}@test.local`, phone: '0600000000' },
        });
        await repo.create({
            _id: `${suffix}-rem-2`,
            candidate_id: `${suffix}-rem-2`,
            tp_types: [TitleProfessionalType.CADGA],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `FLT-TP-${suffix} B`, email: `ftp-b-${suffix}@test.local`, phone: '0600000001' },
        });
        await repo.create({
            _id: `${suffix}-other`,
            candidate_id: `${suffix}-other`,
            tp_types: [TitleProfessionalType.NTC],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `FLT-TP-${suffix} C`, email: `ftp-c-${suffix}@test.local`, phone: '0600000002' },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!, $filters: CandidateFiltersInput) {
                    candidatesPage(first: 10, search: $search, filters: $filters) {
                        edges { node { id tpTypes } }
                        totalCount
                    }
                }`,
                variables: { search: `FLT-TP-${suffix}`, filters: { tpType: 'CADGA' } },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes).toHaveLength(2);
        expect(json.data.candidatesPage.totalCount).toBe(2);
        expect(nodes.every((n: any) => n.tpTypes.includes('CADGA'))).toBe(true);
        expect(nodes.map((n: any) => n.id)).toContain(`${suffix}-rem-1`);
        expect(nodes.map((n: any) => n.id)).toContain(`${suffix}-rem-2`);
    });

    it('returns legacy SA TP documents as CADGA and filters them by CADGA', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `flt-tp-legacy-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-legacy`,
            candidate_id: `${suffix}-legacy`,
            tp_types: ['SA' as TitleProfessionalType],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `FLT-TP-LEGACY-${suffix}`,
                email: `ftp-legacy-${suffix}@test.local`,
                phone: '0600000002',
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!, $filters: CandidateFiltersInput) {
                    candidatesPage(first: 10, search: $search, filters: $filters) {
                        edges { node { id tpTypes } }
                        totalCount
                    }
                }`,
                variables: { search: `FLT-TP-LEGACY-${suffix}`, filters: { tpType: 'CADGA' } },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes).toHaveLength(1);
        expect(nodes[0].tpTypes).toEqual(['CADGA']);
    });

    it('filters by status', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `flt-st-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-seeking`,
            candidate_id: `${suffix}-seeking`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `FLT-ST-${suffix} SEEK`, email: `fst-s-${suffix}@test.local`, phone: '0600000000' },
        });
        await repo.create({
            _id: `${suffix}-matched`,
            candidate_id: `${suffix}-matched`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.CONTRACT,
            identity: { full_name: `FLT-ST-${suffix} MATCH`, email: `fst-m-${suffix}@test.local`, phone: '0600000001' },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!, $filters: CandidateFiltersInput) {
                    candidatesPage(first: 10, search: $search, filters: $filters) {
                        edges { node { id status } }
                    }
                }`,
                variables: { search: `FLT-ST-${suffix}`, filters: { status: 'SEEKING' } },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes).toHaveLength(1);
        expect(nodes[0].id).toBe(`${suffix}-seeking`);
        expect(nodes[0].status).toBe('SEEKING');
    });

    it('filters by drivingLicenseB', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `flt-dl-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-with`,
            candidate_id: `${suffix}-with`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `FLT-DL-${suffix} YES`,
                email: `fdl-y-${suffix}@test.local`,
                phone: '0600000000',
                driving_license_b: true,
            },
        });
        await repo.create({
            _id: `${suffix}-without`,
            candidate_id: `${suffix}-without`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `FLT-DL-${suffix} NO`,
                email: `fdl-n-${suffix}@test.local`,
                phone: '0600000001',
                driving_license_b: false,
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!, $filters: CandidateFiltersInput) {
                    candidatesPage(first: 10, search: $search, filters: $filters) {
                        edges { node { id identity { drivingLicenseB } } }
                    }
                }`,
                variables: { search: `FLT-DL-${suffix}`, filters: { drivingLicenseB: true } },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes).toHaveLength(1);
        expect(nodes[0].id).toBe(`${suffix}-with`);
        expect(nodes[0].identity.drivingLicenseB).toBe(true);
    });

    it('filters by sex (exclusif)', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `flt-sx-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-fille`,
            candidate_id: `${suffix}-fille`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `FLT-SX-${suffix} FILLE`,
                email: `fsx-f-${suffix}@test.local`,
                phone: '0600000000',
                sex: 'FILLE',
            },
        });
        await repo.create({
            _id: `${suffix}-garcon`,
            candidate_id: `${suffix}-garcon`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `FLT-SX-${suffix} GARCON`,
                email: `fsx-g-${suffix}@test.local`,
                phone: '0600000001',
                sex: 'GARCON',
            },
        });
        await repo.create({
            _id: `${suffix}-unknown`,
            candidate_id: `${suffix}-unknown`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `FLT-SX-${suffix} UNKNOWN`,
                email: `fsx-u-${suffix}@test.local`,
                phone: '0600000002',
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!, $filters: CandidateFiltersInput) {
                    candidatesPage(first: 10, search: $search, filters: $filters) {
                        edges { node { id identity { sex } } }
                    }
                }`,
                variables: { search: `FLT-SX-${suffix}`, filters: { sex: 'FILLE' } },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes).toHaveLength(1);
        expect(nodes[0].id).toBe(`${suffix}-fille`);
        expect(nodes[0].identity.sex).toBe('FILLE');
    });

    it('filters by geographicMobility (OR sur les villes souhaitées)', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `flt-gm-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-paul`,
            candidate_id: `${suffix}-paul`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `FLT-GM-${suffix} PAUL`, email: `fgm-p-${suffix}@test.local`, phone: '0600000000' },
            job_info: { geographic_mobility: ['SAINT_PAUL', 'LE_PORT'] },
        } as any);
        await repo.create({
            _id: `${suffix}-denis`,
            candidate_id: `${suffix}-denis`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `FLT-GM-${suffix} DENIS`, email: `fgm-d-${suffix}@test.local`, phone: '0600000001' },
            job_info: { geographic_mobility: ['SAINT_DENIS'] },
        } as any);

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!, $filters: CandidateFiltersInput) {
                    candidatesPage(first: 10, search: $search, filters: $filters) {
                        edges { node { id } }
                    }
                }`,
                variables: { search: `FLT-GM-${suffix}`, filters: { geographicMobility: ['SAINT_PAUL'] } },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes).toHaveLength(1);
        expect(nodes[0].id).toBe(`${suffix}-paul`);
    });

    it('filters by desiredSectors (OR sur les secteurs souhaités)', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `flt-ds-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-boul`,
            candidate_id: `${suffix}-boul`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `FLT-DS-${suffix} BOUL`, email: `fds-b-${suffix}@test.local`, phone: '0600000000' },
            desired_sectors: ['Boulangerie', 'Restauration'],
        } as any);
        await repo.create({
            _id: `${suffix}-auto`,
            candidate_id: `${suffix}-auto`,
            tp_types: [TitleProfessionalType.CC],
            status: CandidateStatus.SEEKING,
            identity: { full_name: `FLT-DS-${suffix} AUTO`, email: `fds-a-${suffix}@test.local`, phone: '0600000001' },
            desired_sectors: ['Automobile'],
        } as any);

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!, $filters: CandidateFiltersInput) {
                    candidatesPage(first: 10, search: $search, filters: $filters) {
                        edges { node { id } }
                    }
                }`,
                variables: { search: `FLT-DS-${suffix}`, filters: { desiredSectors: ['Boulangerie'] } },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes).toHaveLength(1);
        expect(nodes[0].id).toBe(`${suffix}-boul`);
    });
});

describe('candidatesPage search (identity.description $text + $regex)', () => {
    it('matches on a prefix/substring of identity.description (regex branch)', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `srch-pfx-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-jean`,
            candidate_id: `${suffix}-jean`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `${suffix}Jean`,
                email: `jean-${suffix}@test.local`,
                phone: '0600000000',
                description: `${suffix}Jean, 25 ans, basé à Saint-Denis, vise un poste de boulanger.`,
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!) {
                    candidatesPage(first: 10, search: $search) {
                        edges { node { id } }
                    }
                }`,
                // "${suffix}Jea" est un préfixe de "${suffix}Jean" : ne matche pas via
                // $text (tokens entiers) mais doit toujours matcher via le repli $regex (sous-chaîne).
                variables: { search: `${suffix}Jea` },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes.map((n: any) => n.id)).toContain(`${suffix}-jean`);
    });

    it('matches on content outside the name (city/job — $text branch)', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `srch-txt-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-a`,
            candidate_id: `${suffix}-a`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Alpha ${suffix}`,
                email: `alpha-${suffix}@test.local`,
                phone: '0600000000',
                description: `Alpha ${suffix}, vise un poste de patissier${suffix}, basé à Saint-Paul.`,
            },
        });
        await repo.create({
            _id: `${suffix}-b`,
            candidate_id: `${suffix}-b`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Beta ${suffix}`,
                email: `beta-${suffix}@test.local`,
                phone: '0600000001',
                description: `Beta ${suffix}, vise un poste de boulanger, basé à Saint-Denis.`,
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!) {
                    candidatesPage(first: 10, search: $search) {
                        edges { node { id } }
                    }
                }`,
                variables: { search: `patissier${suffix}` },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes.map((n: any) => n.id)).toEqual([`${suffix}-a`]);
    });

    it('quoted-phrase search only matches candidates having both words, not just one', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `srch-phr-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-both`,
            candidate_id: `${suffix}-both`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Jean${suffix} Dupont${suffix}`,
                email: `both-${suffix}@test.local`,
                phone: '0600000000',
                description: `Jean${suffix} Dupont${suffix}, candidat motivé.`,
            },
        });
        await repo.create({
            _id: `${suffix}-partial`,
            candidate_id: `${suffix}-partial`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Jean${suffix} Martin${suffix}`,
                email: `partial-${suffix}@test.local`,
                phone: '0600000001',
                description: `Jean${suffix} Martin${suffix}, candidat motivé.`,
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!) {
                    candidatesPage(first: 10, search: $search) {
                        edges { node { id } }
                    }
                }`,
                variables: { search: `Jean${suffix} Dupont${suffix}` },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes.map((n: any) => n.id)).toEqual([`${suffix}-both`]);
    });

    it('deduplicates a candidate matched by both the $text and $regex branches', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `srch-dedup-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-dup`,
            candidate_id: `${suffix}-dup`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Dup ${suffix}`,
                email: `dup-${suffix}@test.local`,
                phone: '0600000000',
                description: `Dup ${suffix}, candidat motivé.`,
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!) {
                    candidatesPage(first: 10, search: $search) {
                        edges { node { id } }
                    }
                }`,
                variables: { search: `Dup ${suffix}` },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes.map((n: any) => n.id)).toEqual([`${suffix}-dup`]);
    });

    it('searches by phone number when searchField is PHONE', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `srch-phone-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-target`,
            candidate_id: `${suffix}-target`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Alice ${suffix}`,
                email: `alice-${suffix}@test.local`,
                phone: `0692${suffix.slice(-4)}1234`,
                description: `Alice ${suffix}, boulangère.`,
            },
        });
        await repo.create({
            _id: `${suffix}-other`,
            candidate_id: `${suffix}-other`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Bob ${suffix}`,
                email: `bob-${suffix}@test.local`,
                phone: '0600000001',
                description: `Bob ${suffix}, boulanger.`,
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!, $searchField: CandidateSearchField) {
                    candidatesPage(first: 10, search: $search, searchField: $searchField) {
                        edges { node { id } }
                    }
                }`,
                // Suffixe partiel du numéro ciblé : seule la fiche Alice doit ressortir.
                variables: { search: `${suffix.slice(-4)}1234`, searchField: 'PHONE' },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes.map((n: any) => n.id)).toEqual([`${suffix}-target`]);
    });

    it('does not match a phone number when searching by name (default searchField)', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `srch-phone-neg-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-a`,
            candidate_id: `${suffix}-a`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Alice ${suffix}`,
                email: `alice-${suffix}@test.local`,
                phone: `0692${suffix.slice(-4)}7777`,
                description: `Alice ${suffix}, boulangère.`,
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!) {
                    candidatesPage(first: 10, search: $search) {
                        edges { node { id } }
                    }
                }`,
                variables: { search: `0692${suffix.slice(-4)}` },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes.length).toBe(0);
    });

    it('searches by email when searchField is EMAIL', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `srch-mail-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-target`,
            candidate_id: `${suffix}-target`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Alice ${suffix}`,
                email: `alice-${suffix.slice(-4)}@test.local`,
                phone: '0600000000',
                description: `Alice ${suffix}, boulangère.`,
            },
        });
        await repo.create({
            _id: `${suffix}-other`,
            candidate_id: `${suffix}-other`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Bob ${suffix}`,
                email: `bob-${suffix.slice(-4)}@test.local`,
                phone: '0600000001',
                description: `Bob ${suffix}, boulanger.`,
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!, $searchField: CandidateSearchField) {
                    candidatesPage(first: 10, search: $search, searchField: $searchField) {
                        edges { node { id } }
                    }
                }`,
                // Le préfixe local (avant le @) est unique à la fiche ciblée ; le match
                // doit rester restreint au champ email et non s'étendre au nom.
                variables: { search: `alice-${suffix.slice(-4)}@`, searchField: 'EMAIL' },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes.map((n: any) => n.id)).toEqual([`${suffix}-target`]);
    });

    it('does not match an email, phone or ID by default name search', async () => {
        const auth = mintAuthCookies({ id: 1, email: 'admin@test.local', role: 'RH', permission: 'ADMIN' });
        const suffix = `srch-mail-neg-${Date.now()}`;
        const repo = new CandidateRepository();

        await repo.create({
            _id: `${suffix}-a`,
            candidate_id: `${suffix}-a`,
            tp_types: [TitleProfessionalType.AD],
            status: CandidateStatus.SEEKING,
            identity: {
                full_name: `Alice ${suffix}`,
                email: `alice${suffix}@test.local`,
                phone: '0600000000',
                description: `Alice ${suffix}, boulangère.`,
            },
        });

        const res = await fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: auth.cookieHeader, 'x-csrf-token': auth.csrfHeader },
            body: JSON.stringify({
                query: `query($search: String!) {
                    candidatesPage(first: 10, search: $search) {
                        edges { node { id } }
                    }
                }`,
                variables: { search: 'alice@' },
            }),
        });
        const json = await res.json();

        expect(res.status).toBe(200);
        expect(json.errors).toBeUndefined();
        const nodes = json.data.candidatesPage.edges.map((e: any) => e.node);
        expect(nodes.length).toBe(0);
    });
});
