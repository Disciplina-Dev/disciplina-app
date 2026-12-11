import { describe, it, expect, vi } from 'vitest';
import { MatchAccessService } from '../MatchAccessService';
import { InterviewMailService } from '../InterviewMailService';
import { ExternalAccessRepository } from '../../repositories/mysql/ExternalAccessRepository';
import { OfferRepository } from '../../repositories/mongo/OfferRepository';
import { seedOffer } from '../../../test/helpers/seedOffer';
import { UserRepository } from '../../repositories/mysql/UserRepository';
import { CandidateService } from '../CandidateService';
import { OfferStatus, MatchedCandidateStatus, Sex } from '../../types/matching.types';
import { TitleProfessionalType, CandidateStatus } from '../../types/candidate.types';
import { NotificationRepository } from '../../repositories/mongo/NotificationRepository';

async function createRhUser(suffix: number): Promise<{ id: number; email: string }> {
    const repo = new UserRepository();
    const email = `rh-matchaccess-${suffix}@test.local`;
    const id = await repo.create({
        email,
        first_name: 'RH',
        last_name: String(suffix),
        password: 'hashed',
        role_id: 2,
        permission_id: 1,
        sectors: null,
        oauth_token: null,
        refresh_token: null,
    });
    return { id, email };
}

async function seedCandidateDoc(id: string, suffix: number, dataSharing: boolean): Promise<string> {
    const service = new CandidateService();
    await service.create({
        _id: id,
        candidate_id: id,
        tp_types: [TitleProfessionalType.CC],
        status: CandidateStatus.SEEKING,
        identity: {
            full_name: `Candidat MatchAccess ${suffix}`,
            email: `cand-matchaccess-doc-${suffix}@test.local`,
            phone: '0692000004',
        } as any,
        consentments: {
            data_processing: true,
            data_sharing: dataSharing,
            ai_processing: false,
            photo_processing: false,
            consent_date: new Date(),
            consent_version: '1',
        },
    } as any);
    return id;
}

describe('MatchAccessService', () => {
    it('creates the session in external_access (reference 2) with a SENDING status', async () => {
        const suffix = Date.now();
        const rh = await createRhUser(suffix);
        const offerId = `job-matchaccess-${suffix}`;
        const candidateId = `cand-matchaccess-${suffix}`;
        await seedCandidateDoc(candidateId, suffix, true);

        await seedOffer({
            _id: offerId,
            company_name: `MatchAccess Corp ${suffix}`,
            status: OfferStatus.CV_SEND,
            candidates: [
                {
                    id: candidateId,
                    full_name: `Candidate ${suffix}`,
                    email: `candidate-matchaccess-${suffix}@test.local`,
                    age: 20,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
            ],
        });

        const service = new MatchAccessService();
        const session = await service.createSession({
            offerId,
            rhUserId: rh.id,
            rhEmail: rh.email,
            companyEmail: `company-${suffix}@test.local`,
            candidates: [{ id: candidateId }],
        });

        const row = await new ExternalAccessRepository().findBySignature(session.signature);
        expect(row).not.toBeNull();
        expect(row?.reference_id).toBe(2);
        expect(row?.reference_key).toBe(offerId);
        expect(row?.external_id).toBe(offerId);
        expect(row?.external_type).toBe('COMPANY');
        expect(row?.external_email).toBe(`company-${suffix}@test.local`);
        expect(row?.status).toBe('SENDING');
        expect(session.link).toContain(`/external/authenticate?sig=${session.signature}`);

        // #1074 : une fois proposé à l'entreprise, le candidat doit passer en
        // SEND (« déjà envoyé ») et ne plus rester dans la liste « à envoyer ».
        const offer = await new OfferRepository().findById(offerId);
        expect(offer?.matching?.candidates?.[0].status).toBe(MatchedCandidateStatus.SEND);
    });

    it('passes cc recipients through to the session credentials (mail only, not stored)', async () => {
        const suffix = Date.now();
        const rh = await createRhUser(suffix);
        const offerId = `job-matchaccess-cc-${suffix}`;
        const candidateId = `cand-matchaccess-cc-${suffix}`;
        await seedCandidateDoc(candidateId, suffix, true);

        await seedOffer({
            _id: offerId,
            company_name: `MatchAccess Corp ${suffix}`,
            status: OfferStatus.CV_SEND,
            candidates: [
                {
                    id: candidateId,
                    full_name: `Candidate ${suffix}`,
                    email: `candidate-matchaccess-cc-${suffix}@test.local`,
                    age: 20,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
            ],
        });

        const service = new MatchAccessService();
        const session = await service.createSession({
            offerId,
            rhUserId: rh.id,
            rhEmail: rh.email,
            companyEmail: `company-${suffix}@test.local`,
            cc: [`copy-${suffix}@test.local`],
            candidates: [{ id: candidateId }],
        });

        expect(session.cc).toEqual([`copy-${suffix}@test.local`]);
        // La session reste adressée au destinataire principal uniquement.
        const row = await new ExternalAccessRepository().findBySignature(session.signature);
        expect(row?.external_email).toBe(`company-${suffix}@test.local`);
    });

    it('writes the interview pool at the job level and creates an external_access row (reference 3) + invitation email for accepted candidates', async () => {
        const suffix = Date.now();
        const rh = await createRhUser(suffix);
        const jobRepo = new OfferRepository();
        const externalRepo = new ExternalAccessRepository();

        const sendInvitation = vi.fn().mockResolvedValue(undefined);
        const stubMailService = { sendInvitation } as unknown as InterviewMailService;
        const service = new MatchAccessService(undefined, undefined, undefined, undefined, undefined, stubMailService);

        const offerId = `job-matchaccess-${suffix}`;
        const candidateId = `cand-matchaccess-${suffix}`;
        await seedCandidateDoc(candidateId, suffix, true);
        await seedOffer({
            _id: offerId,
            company_name: `MatchAccess Corp ${suffix}`,
            status: OfferStatus.CV_SEND,
            candidates: [
                {
                    id: candidateId,
                    full_name: `Candidate ${suffix}`,
                    email: `candidate-matchaccess-${suffix}@test.local`,
                    age: 20,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
            ],
        });

        const session = await service.createSession({
            offerId,
            rhUserId: rh.id,
            rhEmail: rh.email,
            companyEmail: `company-${suffix}@test.local`,
            candidates: [{ id: candidateId }],
        });

        const slots = ['2030-06-01T09:00:00.000Z', '2030-06-01T10:00:00.000Z'];
        const location = 'Saint-Pierre, 5 avenue des Tests';

        await service.submitAnswers(session.signature, [
            {
                candidateId,
                status: MatchedCandidateStatus.INTERVIEW,
                interviewSlots: slots,
                interviewLocation: location,
            },
        ]);

        const offer = await jobRepo.findById(offerId);
        expect(offer?.matching?.interview_slots).toEqual(slots);
        expect(offer?.matching?.interview_location).toBe(location);
        expect(offer?.matching?.candidates?.[0].status).toBe(MatchedCandidateStatus.INTERVIEW);
        expect((offer?.matching?.candidates?.[0] as Record<string, unknown> | undefined)?.interview).toBeUndefined();

        expect(sendInvitation).toHaveBeenCalledTimes(1);
        expect(sendInvitation).toHaveBeenCalledWith(
            rh.email,
            `candidate-matchaccess-${suffix}@test.local`,
            `MatchAccess Corp ${suffix}`,
            expect.any(String),
        );

        expect((await externalRepo.findBySignature(session.signature))?.status).toBe('COMPLETED');

        const { query } = await import('../../db/mysql/connection');
        const rows = await query<{ signature: string; status: string }[]>(
            'SELECT signature, status FROM external_access WHERE reference_id = 3 AND external_id = ? AND reference_key = ?',
            [offerId, candidateId],
        );
        expect(rows).toHaveLength(1);
        expect(rows[0].status).toBe('SENDING');
    });

    it('refuses to create a session when a proposed candidate has not consented to data sharing', async () => {
        const suffix = Date.now();
        const rh = await createRhUser(suffix);
        const offerId = `job-matchaccess-noconsent-${suffix}`;
        const candidateId = await seedCandidateDoc(`cand-matchaccess-noconsent-${suffix}`, suffix, false);

        await seedOffer({
            _id: offerId,
            company_name: `MatchAccess Corp ${suffix}`,
            status: OfferStatus.CV_SEND,
            candidates: [
                {
                    id: candidateId,
                    full_name: `Candidat MatchAccess ${suffix}`,
                    email: `cand-matchaccess-doc-${suffix}@test.local`,
                    age: 20,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
            ],
        });

        const service = new MatchAccessService();
        // Sans ce garde-fou, la session est créée puis la vue entreprise filtre
        // le candidat (GET match/candidates → []) : « Aucun candidat à afficher ».
        await expect(
            service.createSession({
                offerId,
                rhUserId: rh.id,
                rhEmail: rh.email,
                companyEmail: `company-${suffix}@test.local`,
                candidates: [{ id: candidateId }],
            }),
        ).rejects.toThrow(/consentement.*partage|data_sharing/i);
    });

    it('notifies RHs when the company requests an interview, an immersion or a contract', async () => {
        const suffix = Date.now();
        const rh = await createRhUser(suffix);
        const offerId = `job-matchaccess-answers-${suffix}`;
        const interviewId = `cand-matchaccess-interview-${suffix}`;
        const favoriteId = `cand-matchaccess-favorite-${suffix}`;
        const contractId = `cand-matchaccess-contract-${suffix}`;
        await Promise.all([
            seedCandidateDoc(interviewId, suffix, true),
            seedCandidateDoc(favoriteId, suffix + 1, true),
            seedCandidateDoc(contractId, suffix + 2, true),
        ]);

        await seedOffer({
            _id: offerId,
            company_name: `MatchAccess Answers Corp ${suffix}`,
            status: OfferStatus.CV_SEND,
            candidates: [
                {
                    id: interviewId,
                    full_name: `Candidat Entretien ${suffix}`,
                    email: `candidate-interview-${suffix}@test.local`,
                    age: 20,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
                {
                    id: favoriteId,
                    full_name: `Candidat Coup de coeur ${suffix}`,
                    email: `candidate-favorite-${suffix}@test.local`,
                    age: 22,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
                {
                    id: contractId,
                    full_name: `Candidat Contrat ${suffix}`,
                    email: `candidate-contract-${suffix}@test.local`,
                    age: 24,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
            ],
        });

        const service = new MatchAccessService();
        const session = await service.createSession({
            offerId,
            rhUserId: rh.id,
            rhEmail: rh.email,
            companyEmail: `company-${suffix}@test.local`,
            candidates: [{ id: interviewId }, { id: favoriteId }, { id: contractId }],
        });

        await service.submitAnswers(session.signature, [
            { candidateId: interviewId, status: MatchedCandidateStatus.INTERVIEW },
            { candidateId: favoriteId, status: MatchedCandidateStatus.IMMERSING },
            { candidateId: contractId, status: MatchedCandidateStatus.CONTRACT },
        ]);

        const offer = await new OfferRepository().findById(offerId);
        expect(offer?.matching?.candidates?.find((c) => c.id === contractId)?.status).toBe(
            MatchedCandidateStatus.CONTRACT,
        );

        const notifications = await new NotificationRepository().findForUser(rh.id);
        const interview = notifications.find((n) => n.type === 'company_interview_request');
        const favorite = notifications.find((n) => n.type === 'company_candidate_favorite');
        const contract = notifications.find((n) => n.type === 'company_candidate_contract');

        expect(interview).toBeDefined();
        expect(interview?.category).toBe('candidate');
        expect(interview?.title).toBe("Entretien demandé par l'entreprise");
        expect(interview?.message).toContain(`Candidat Entretien ${suffix}`);
        expect(interview?.link).toContain(`offer=${offerId}`);

        expect(favorite).toBeDefined();
        expect(favorite?.category).toBe('candidate');
        expect(favorite?.level).toBe('success');
        expect(favorite?.title).toBe("Coup de cœur de l'entreprise");
        expect(favorite?.message).toContain(`Candidat Coup de coeur ${suffix}`);

        expect(contract).toBeDefined();
        expect(contract?.category).toBe('candidate');
        expect(contract?.level).toBe('success');
        expect(contract?.title).toBe("Contrat proposé par l'entreprise");
        expect(contract?.message).toContain(`Candidat Contrat ${suffix}`);
    });

    it('does not notify RHs when the company refuses a candidate', async () => {
        const suffix = Date.now();
        const rh = await createRhUser(suffix);
        const offerId = `job-matchaccess-refused-${suffix}`;
        const candidateId = `cand-matchaccess-refused-${suffix}`;
        await seedCandidateDoc(candidateId, suffix, true);

        await seedOffer({
            _id: offerId,
            company_name: `MatchAccess Refused Corp ${suffix}`,
            status: OfferStatus.CV_SEND,
            candidates: [
                {
                    id: candidateId,
                    full_name: `Candidat Refusé ${suffix}`,
                    email: `candidate-refused-${suffix}@test.local`,
                    age: 20,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
            ],
        });

        const service = new MatchAccessService();
        const session = await service.createSession({
            offerId,
            rhUserId: rh.id,
            rhEmail: rh.email,
            companyEmail: `company-${suffix}@test.local`,
            candidates: [{ id: candidateId }],
        });

        await service.submitAnswers(session.signature, [
            { candidateId, status: MatchedCandidateStatus.REFUSED, comment: 'Profil trop junior' },
        ]);

        const notifications = await new NotificationRepository().findForUser(rh.id);
        expect(
            notifications.some((n) => ['company_interview_request', 'company_candidate_favorite'].includes(n.type)),
        ).toBe(false);
    });

    it('keeps candidates from a previous send when a new batch is sent on the same offer', async () => {
        const suffix = Date.now();
        const rh = await createRhUser(suffix);
        const offerId = `job-matchaccess-batches-${suffix}`;
        const ids = ['a', 'b', 'c'].map((k) => `cand-matchaccess-batch-${k}-${suffix}`);
        await Promise.all(ids.map((id, i) => seedCandidateDoc(id, suffix + i, true)));

        await seedOffer({
            _id: offerId,
            company_name: `MatchAccess Corp ${suffix}`,
            status: OfferStatus.CV_SEND,
            candidates: ids.map((id, i) => ({
                id,
                full_name: `Candidate ${i} ${suffix}`,
                email: `${id}@test.local`,
                age: 20,
                sex: Sex.NONE,
                status: MatchedCandidateStatus.ACCEPTED,
            })),
        });

        const service = new MatchAccessService();
        const companyEmail = `company-${suffix}@test.local`;
        const first = await service.createSession({
            offerId,
            rhUserId: rh.id,
            rhEmail: rh.email,
            companyEmail,
            candidates: [{ id: ids[0], description: 'Envoi de la veille' }],
        });
        const second = await service.createSession({
            offerId,
            rhUserId: rh.id,
            rhEmail: rh.email,
            companyEmail,
            candidates: [{ id: ids[1] }],
        });

        const offer = await new OfferRepository().findById(offerId);
        const statusOf = (id: string) => offer?.matching?.candidates?.find((c) => c.id === id);
        expect(statusOf(ids[0])?.status).toBe(MatchedCandidateStatus.SEND);
        expect(statusOf(ids[0])?.description).toBe('Envoi de la veille');
        expect(statusOf(ids[1])?.status).toBe(MatchedCandidateStatus.SEND);
        expect(statusOf(ids[2])?.status).toBe(MatchedCandidateStatus.ACCEPTED);

        // Les deux liens (ancien et nouveau) montrent tous les candidats en attente de réponse.
        const shownPerLink = await Promise.all(
            [first.signature, second.signature].map((signature) => service.getProposedCandidates(signature)),
        );
        for (const shown of shownPerLink) {
            expect(shown.map((c) => c.id).sort()).toEqual([ids[0], ids[1]].sort());
        }
    });

    it('persiste sur la fiche la description éditée dans la modale de proposition', async () => {
        const suffix = Date.now();
        const rh = await createRhUser(suffix);
        const offerId = `job-matchaccess-desc-${suffix}`;
        const candidateId = `cand-matchaccess-desc-${suffix}`;
        await seedCandidateDoc(candidateId, suffix, true);

        await seedOffer({
            _id: offerId,
            company_name: `MatchAccess Corp ${suffix}`,
            status: OfferStatus.CV_SEND,
            candidates: [
                {
                    id: candidateId,
                    full_name: `Candidate ${suffix}`,
                    email: `candidate-matchaccess-${suffix}@test.local`,
                    age: 20,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
            ],
        });

        const service = new MatchAccessService();
        await service.createSession({
            offerId,
            rhUserId: rh.id,
            rhEmail: rh.email,
            companyEmail: `company-${suffix}@test.local`,
            candidates: [{ id: candidateId, description: 'Description retravaillée dans la modale.' }],
        });

        const sheet = await new CandidateService().findByIdReadOnly(candidateId);
        expect(sheet?.identity.description).toBe('Description retravaillée dans la modale.');
        expect(sheet?.identity.description_source).toBe('manual');

        const offer = await new OfferRepository().findById(offerId);
        expect(offer?.matching?.candidates?.[0].description).toBe('Description retravaillée dans la modale.');
    });

    it('ne modifie pas la fiche quand la description est verrouillée', async () => {
        const suffix = Date.now();
        const rh = await createRhUser(suffix);
        const offerId = `job-matchaccess-locked-${suffix}`;
        const candidateId = `cand-matchaccess-locked-${suffix}`;
        await seedCandidateDoc(candidateId, suffix, true);

        const candidateService = new CandidateService();
        await candidateService.update(candidateId, {
            identity: { description: 'Texte verrouillé sur la fiche.', description_locked: true },
        } as any);

        await seedOffer({
            _id: offerId,
            company_name: `MatchAccess Corp ${suffix}`,
            status: OfferStatus.CV_SEND,
            candidates: [
                {
                    id: candidateId,
                    full_name: `Candidate ${suffix}`,
                    email: `candidate-matchaccess-${suffix}@test.local`,
                    age: 20,
                    sex: Sex.NONE,
                    status: MatchedCandidateStatus.ACCEPTED,
                },
            ],
        });

        const service = new MatchAccessService();
        await service.createSession({
            offerId,
            rhUserId: rh.id,
            rhEmail: rh.email,
            companyEmail: `company-${suffix}@test.local`,
            candidates: [{ id: candidateId, description: 'Texte imposé par la modale.' }],
        });

        const sheet = await candidateService.findByIdReadOnly(candidateId);
        expect(sheet?.identity.description).toBe('Texte verrouillé sur la fiche.');
        expect(sheet?.identity.description_locked).toBe(true);

        // La proposition à l'entreprise réutilise le texte verrouillé, pas la saisie de la modale.
        const offer = await new OfferRepository().findById(offerId);
        expect(offer?.matching?.candidates?.[0].description).toBe('Texte verrouillé sur la fiche.');
    });
});
