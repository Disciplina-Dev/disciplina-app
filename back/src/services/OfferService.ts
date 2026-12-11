import { OfferRepository } from '../repositories/mongo/OfferRepository';
import { CandidateRepository } from '../repositories/mongo/CandidateRepository';
import { Offer, AbStatus } from '../types/offer.types';
import { NeedsAnalysisService } from './NeedsAnalysisService';
import { logger } from '../external/logger';
import { CompaniesService } from './CompaniesService';
import { CandidateService } from './CandidateService';
import { Candidate, CandidateHistoryType, CandidateStatus, expandTpFilter } from '../types/candidate.types';
import { CandidateHistoryService } from './CandidateHistoryService';
import { OfferHistoryService } from './OfferHistoryService';
import {
    InterviewConclusion,
    ImmersionConclusion,
    OfferStatus,
    MatchedCandidateStatus,
    MatchingCandidate,
    Sex,
} from '../types/matching.types';
import { signMatchUrl } from '../external/crypto';
import { env } from '../config/env';
import { isInterviewDatePast } from '../utils/interview';
import { NotificationService } from './NotificationService';
import { UserRepository } from '../repositories/mysql/UserRepository';
import { regionFromSector } from '../utils/sector';
import { offerTpCodes, positionTpToGql } from './mappers/offer.mapper';
import { toScheduleSlotGql } from './mappers/needsAnalysis.mapper';
import { buildMatchingLink } from '../utils/matchingLink';
import { offerZones, communesForZones, ZONE_TO_TRAINING_SITE } from '../utils/zone';
import { activitySectorFilter } from '../utils/activitySector';
import { ageRangeCondition } from '../utils/age';
import type { Zone } from './mappers/abToOffer';

// Statuts d'un candidat déjà transmis à l'entreprise (vue « proposés »).
const PROPOSED_STATUSES = [
    MatchedCandidateStatus.SEND,
    MatchedCandidateStatus.REFUSED,
    MatchedCandidateStatus.CONTRACT,
    MatchedCandidateStatus.INTERVIEW,
    MatchedCandidateStatus.IMMERSING,
];

// Statuts d'une offre réellement proposée au candidat : proposition envoyée
// (réponse en attente), puis réponse oui (ACCEPTED) ou non (DECLINED).
const MATCH_PROPOSITION_STATUSES = [
    MatchedCandidateStatus.PRE_SELECTED_MAIL_SEND,
    MatchedCandidateStatus.ACCEPTED,
    MatchedCandidateStatus.DECLINED,
];

const INTERVIEW_CONCLUSION_TO_CANDIDATE_STATUS: Record<InterviewConclusion, CandidateStatus> = {
    [InterviewConclusion.REJECTED]: CandidateStatus.SEEKING,
    [InterviewConclusion.IMMERSING]: CandidateStatus.IMMERSING,
    [InterviewConclusion.CONTRACT]: CandidateStatus.CONTRACT,
    [InterviewConclusion.PRESENT]: CandidateStatus.SEEKING,
    [InterviewConclusion.ABSENT]: CandidateStatus.SEEKING,
    [InterviewConclusion.APPOINTMENT_CANCELLED]: CandidateStatus.SEEKING,
};

const IMMERSION_CONCLUSION_TO_CANDIDATE_STATUS: Record<ImmersionConclusion, CandidateStatus> = {
    [ImmersionConclusion.REJECTED]: CandidateStatus.SEEKING,
    [ImmersionConclusion.CONTRACT]: CandidateStatus.CONTRACT,
};

const MATCHED_STATUS_LABELS: Partial<Record<MatchedCandidateStatus, string>> = {
    [MatchedCandidateStatus.PRE_SELECTED]: 'pré-sélectionné',
    [MatchedCandidateStatus.PRE_SELECTED_MAIL_SEND]: 'proposition envoyée au candidat',
    [MatchedCandidateStatus.DECLINED]: 'proposition déclinée par le candidat',
    [MatchedCandidateStatus.ACCEPTED]: 'proposition acceptée par le candidat',
    [MatchedCandidateStatus.SEND]: 'CV transmis à l’entreprise',
    [MatchedCandidateStatus.REFUSED]: 'refusé par l’entreprise',
    [MatchedCandidateStatus.INTERVIEW]: 'retenu pour un entretien',
    [MatchedCandidateStatus.IMMERSING]: 'en immersion',
    [MatchedCandidateStatus.CONTRACT]: 'embauché',
};

function matchingCandidateToGql(
    mc: MatchingCandidate,
    cvById?: Record<string, boolean>,
    isRuptureById?: Record<string, boolean>,
    descriptionStateById?: Record<string, { description?: string; locked?: boolean }>,
): object {
    // La fiche candidat est la source de vérité : description et verrou sont
    // relus en direct pour ne pas afficher un snapshot périmé dans la modale
    // de proposition (qui écrit désormais dans la fiche).
    const descriptionState = descriptionStateById?.[mc.id ?? ''];
    return {
        id: mc.id,
        fullName: mc.full_name,
        age: mc.age,
        sex: mc.sex,
        city: mc.city,
        email: mc.email,
        phone: mc.phone,
        status: mc.status,
        description: mc.description,
        identityDescription: descriptionState?.description ?? mc.identity_description,
        descriptionLocked: descriptionState?.locked ?? mc.description_locked ?? false,
        comment: mc.comment,
        cvWebview: mc.cv_webview,
        hasCv: cvById?.[mc.id ?? ''] ?? Boolean(mc.has_cv),
        isRupture: isRuptureById?.[mc.id ?? ''] ?? Boolean(mc.is_rupture),
        interviewLocation: mc.interview_location,
        bookedInterviewSlot: mc.booked_interview_slot,
        interviewConclusion: mc.interview_conclusion,
        immersionStartDate: mc.immersion_start_date,
        immersionEndDate: mc.immersion_end_date,
        immersionLocation: mc.immersion_location,
        immersionConclusion: mc.immersion_conclusion,
    };
}

function proposedCandidateToGql(
    pc: MatchingCandidate,
    cvById?: Record<string, boolean>,
    isRuptureById?: Record<string, boolean>,
    descriptionStateById?: Record<string, { description?: string; locked?: boolean }>,
): object {
    return {
        ...matchingCandidateToGql(pc, cvById, isRuptureById, descriptionStateById),
        description: pc.description,
        comment: pc.comment,
        interviewLocation: pc.interview_location,
        bookedInterviewSlot: pc.booked_interview_slot,
        interviewConclusion: pc.interview_conclusion,
        immersionStartDate: pc.immersion_start_date,
        immersionEndDate: pc.immersion_end_date,
        immersionLocation: pc.immersion_location,
        immersionConclusion: pc.immersion_conclusion,
    };
}

function toGql(
    offer: Offer,
    suggestedCandidates?: MatchingCandidate[],
    cvById?: Record<string, boolean>,
    isRuptureById?: Record<string, boolean>,
    descriptionStateById?: Record<string, { description?: string; locked?: boolean }>,
): object {
    const ageMin = offer.criteria?.age_min;
    const ageMax = offer.criteria?.age_max;
    const ageRange = ageMin != null && ageMax != null ? `${ageMin}-${ageMax}` : undefined;
    const candidates = offer.matching?.candidates ?? [];

    return {
        id: offer._id,
        needsAnalysisId: offer.needs_analysis_id,
        companyName: offer.company_infos?.name,
        ageRange,
        desiredTp: (offer.desired_tp ?? []).map(positionTpToGql),
        desiredSex: offer.criteria?.desired_sex ?? 'MIXTE',
        drivingLicencseB: offer.criteria?.driving_license ?? false,
        hasVehicle: offer.criteria?.has_vehicle ?? false,
        professionalExperience: offer.criteria?.experience_required ?? false,
        status: offer.matching?.status ?? OfferStatus.NOT_MATCHED,
        isActive: offer.is_active ?? null,
        localisation: offer.localisation,
        sector: null,
        matched: false,
        matchedCandidate: candidates.map((mc) =>
            matchingCandidateToGql(mc, cvById, isRuptureById, descriptionStateById),
        ),
        suggestedCandidates: suggestedCandidates?.map((mc) =>
            matchingCandidateToGql(mc, cvById, isRuptureById, descriptionStateById),
        ),
        proposedCandidate: candidates
            .filter((c) => c.status && PROPOSED_STATUSES.includes(c.status))
            .map((pc) => proposedCandidateToGql(pc, cvById, isRuptureById, descriptionStateById)),
        interviewSlots: offer.matching?.interview_slots,
        interviewLocation: offer.matching?.interview_location,
        salerInfo: offer.saler_info,
        referents: offer.referents
            ? (() => {
                  const legal = offer.referents.legal_referents as any;
                  const recruit = offer.referents.recruitment_referents as any;
                  const hasRecruit = !!(recruit?.name || recruit?.phone || recruit?.email || recruit?.function);
                  const actuallySame =
                      !hasRecruit ||
                      ((recruit?.name ?? null) === (legal?.name ?? null) &&
                          (recruit?.phone ?? null) === (legal?.phone ?? null) &&
                          (recruit?.email ?? null) === (legal?.email ?? null) &&
                          (recruit?.function ?? null) === (legal?.function ?? null));
                  // Override stale is_same flag: if actual contact data differs, treat as distinct so both are shown.
                  const isSame = actuallySame ? (offer.referents.is_same ?? true) : false;
                  return {
                      isSame,
                      legalReferents: legal,
                      recruitmentReferents: recruit,
                  };
              })()
            : undefined,
        softSkills: offer.criteria?.soft_skills,
        schedule: (offer.criteria?.schedule_options ?? []).map(toScheduleSlotGql),
        companyInfos: offer.company_infos
            ? { id: offer.company_infos.id, name: offer.company_infos.name, activities: offer.company_infos.activities }
            : null,
        title: offer.title,
        jobRole: offer.job_role,
    };
}

function candidateToMatchingCandidate(c: Candidate): MatchingCandidate {
    return {
        id: c._id,
        full_name: c.identity.full_name,
        age: c.identity.age,
        city: c.identity.city,
        email: c.identity.email,
        phone: c.identity.phone,
        sex: c.identity.sex as Sex,
        status: MatchedCandidateStatus.PRE_SELECTED,
        identity_description: c.identity.description,
        description_locked: c.identity.description_locked === true,
        has_cv: Boolean(c.cv_link),
        is_rupture: c.status === CandidateStatus.CANCELLED,
    };
}

function deriveOfferStatus(matchedCandidates: MatchingCandidate[], currentStatus?: OfferStatus): OfferStatus {
    if (matchedCandidates.length === 0) return OfferStatus.NOT_MATCHED;

    const manualStages = [OfferStatus.CV_SEND, OfferStatus.IMMERSING, OfferStatus.CONTRACT];
    if (currentStatus && manualStages.includes(currentStatus)) return currentStatus;

    const hasAccepted = matchedCandidates.some((c) => c.status === MatchedCandidateStatus.ACCEPTED);
    return hasAccepted ? OfferStatus.MATCHED : OfferStatus.NOT_MATCHED;
}

export class OfferService {
    private offerRepository = new OfferRepository();
    private candidateRepository = new CandidateRepository();
    private candidateService = new CandidateService();
    private candidateHistoryService = new CandidateHistoryService();
    private offerHistoryService = new OfferHistoryService();
    private companiesService = new CompaniesService();
    private notificationService = new NotificationService();
    private userRepository = new UserRepository();
    private needsAnalysisService = new NeedsAnalysisService();

    /**
     * Statut effectif de l'AB avant mutation (best-effort, null si indisponible).
     * Sert à détecter une réactivation (retour à ACTIVE) pour horodater
     * `last_active_at` sans jamais faire échouer la mutation appelante.
     */
    private async captureAbStatus(needsAnalysisId: string | undefined): Promise<AbStatus | null> {
        if (!needsAnalysisId) return null;
        try {
            return await this.needsAnalysisService.getAbStatus(needsAnalysisId);
        } catch {
            return null;
        }
    }

    private async captureAbStatusByOfferId(
        offerId: string,
    ): Promise<{ needsAnalysisId: string; before: AbStatus | null } | null> {
        const offer = await this.offerRepository.findById(offerId);
        const needsAnalysisId = offer?.needs_analysis_id;
        if (!needsAnalysisId) return null;
        return { needsAnalysisId, before: await this.captureAbStatus(needsAnalysisId) };
    }

    private async stampActivationIfReactivated(
        needsAnalysisId: string | undefined,
        before: AbStatus | null,
    ): Promise<void> {
        if (!needsAnalysisId || !before || before === 'ACTIVE') return;
        try {
            await this.needsAnalysisService.refreshActivationStamp(needsAnalysisId, before);
        } catch (err) {
            logger.error({ err, needsAnalysisId }, '[Offer] Failed to refresh AB activation stamp');
        }
    }

    async findAll(includeClosed = false): Promise<object[]> {
        const offers = includeClosed
            ? await this.offerRepository.listAllOffers()
            : await this.offerRepository.listMatchingOffers();
        return offers.map((offer) => toGql(offer));
    }

    async getCompanyInfo(offerId: string): Promise<object | null> {
        const offer = await this.offerRepository.findById(offerId);
        if (!offer) return null;

        const companyId = offer.company_infos?.id;
        const companyName = offer.company_infos?.name;
        const company = companyId ? await this.companiesService.findById(companyId) : null;

        return { companyName: companyName ?? company?.name ?? null, company };
    }

    async find(id: string, userId?: number): Promise<object | null> {
        const offer = await this.offerRepository.findById(id);
        if (!offer) return null;

        const offerActivities = offer.company_infos?.activities ?? [];
        const sectorFilter = activitySectorFilter(offerActivities);
        // Dès qu'un secteur référencé est porté par l'offre, le filtre est
        // appliqué sans repli : un candidat qui n'a pas coché ce secteur n'est
        // jamais proposé (même si aucun candidat ne le souhaite). Seuls les
        // secteurs entièrement libres (saisis à la main dans l'AB, inconnus du
        // référentiel candidat) ne peuvent pas être comparés et sont ignorés.
        const sectorRelaxed = offerActivities.length > 0 && sectorFilter.keys.length === 0;

        const buildFilter = async (): Promise<Record<string, any>> => {
            const baseFilter: Record<string, any> = {};
            // Clauses combinées par $and (l'âge et la géographie ont leur propre $or).
            const andClauses: Record<string, any>[] = [];
            // Un candidat en rupture a justement besoin d'être rematché : il doit
            // pouvoir être suggéré au même titre qu'un candidat en recherche (#1010).
            baseFilter['status'] = { $in: [CandidateStatus.SEEKING, CandidateStatus.CANCELLED] };

            const tps = expandTpFilter(offerTpCodes(offer));
            if (tps.length) baseFilter['$or'] = [{ tp_types: { $in: tps } }, { tp_type: { $in: tps } }];
            if (offer.criteria?.driving_license) baseFilter['identity.driving_license_b'] = true;
            if (offer.criteria?.has_vehicle) baseFilter['identity.has_vehicle'] = true;

            // Chaque borne d'âge s'applique seule (min ou max facultatif) et l'âge
            // fait foi depuis la date de naissance, comme côté fiche candidat.
            const ageCondition = ageRangeCondition(offer.criteria?.age_min, offer.criteria?.age_max);
            if (ageCondition) andClauses.push(ageCondition);

            // Secteurs effectivement souhaités par le candidat (positif, pas une
            // simple absence d'exclusion). On interroge toutes les formes
            // stockables (code enum et libellés historiques).
            if (sectorFilter.mongoValues.length) {
                baseFilter['desired_sectors'] = { $in: sectorFilter.mongoValues };
            }

            // Filtrage géographique : un candidat n'est suggéré que si sa zone
            // correspond à celle de l'offre ou qu'une commune de sa mobilité
            // recoupe une commune de l'offre. La zone d'une offre est déduite de
            // son secteur (NORD/OUEST/SUD) et/ou de ses communes (via
            // ZONE_TO_COMMUNES) ; celle d'un candidat de ses sites de formation
            // et/ou de sa mobilité.
            const offerZoneSet = offerZones(offer);
            const offerCommunes: string[] = offer.localisation ?? [];
            const allowedTrainingSites = [...offerZoneSet].map((z: Zone) => ZONE_TO_TRAINING_SITE[z]).filter(Boolean);
            const allowedZoneCommunes = communesForZones(offerZoneSet);

            if (offerZoneSet.size > 0 || offerCommunes.length > 0) {
                const or: Record<string, any>[] = [];
                if (offerCommunes.length) or.push({ 'job_info.geographic_mobility': { $in: offerCommunes } });
                if (allowedTrainingSites.length) {
                    or.push({ training_site: { $in: allowedTrainingSites } });
                    or.push({ training_sites: { $in: allowedTrainingSites } });
                }
                if (allowedZoneCommunes.length)
                    or.push({ 'job_info.geographic_mobility': { $in: allowedZoneCommunes } });
                if (or.length === 1) andClauses.push(or[0]);
                else if (or.length > 1) andClauses.push({ $or: or });
            }

            // Filtre utilisateur : si l'appelant a des secteurs (RH mono-secteur),
            // le candidat doit aussi appartenir à la zone de l'utilisateur.
            // Sans cette clause, un RH Nord verrait des candidats Sud pour une offre Nord.
            // Si les zones offre/utilisateur sont disjointes, le $and rend le résultat vide — c'est voulu.
            if (userId) {
                const user = await this.userRepository.findById(userId);
                const userSectorsRaw = user?.sectors ?? null;
                const sectors =
                    typeof userSectorsRaw === 'string'
                        ? (() => {
                              try {
                                  return JSON.parse(userSectorsRaw);
                              } catch {
                                  return [];
                              }
                          })()
                        : userSectorsRaw;
                if (Array.isArray(sectors) && sectors.length) {
                    const userZones = new Set<Zone>();
                    for (const s of sectors as string[]) {
                        const r = regionFromSector(s);
                        if (r) userZones.add(r as unknown as Zone);
                    }
                    if (userZones.size) {
                        const userTrainingSites = [...userZones]
                            .map((z: Zone) => ZONE_TO_TRAINING_SITE[z])
                            .filter(Boolean);
                        const userZoneCommunes = communesForZones(userZones);
                        const userOr: Record<string, any>[] = [];
                        if (userTrainingSites.length) {
                            userOr.push({ training_site: { $in: userTrainingSites } });
                            userOr.push({ training_sites: { $in: userTrainingSites } });
                        }
                        if (userZoneCommunes.length)
                            userOr.push({ 'job_info.geographic_mobility': { $in: userZoneCommunes } });
                        if (userOr.length === 1) andClauses.push(userOr[0]);
                        else if (userOr.length > 1) andClauses.push({ $or: userOr });
                    }
                }
            }

            if (!andClauses.length) return baseFilter;
            // baseFilter peut déjà contenir un $or (TP) : on combine via $and pour ne pas écraser.
            if (Object.keys(baseFilter).length === 0) {
                return andClauses.length === 1 ? andClauses[0] : { $and: andClauses };
            }
            return { $and: [baseFilter, ...andClauses] };
        };

        const candidates = await this.candidateRepository.findByfilter(await buildFilter());
        // Les candidats écartés à la main (« Non » sur le matching automatique)
        // ne sont plus jamais re-suggérés, même après rechargement ou relance.
        const dismissedIds = new Set(offer.matching?.dismissed_candidate_ids ?? []);
        const suggestedCandidates = candidates
            .filter((candidate) => !dismissedIds.has(candidate._id))
            .map(candidateToMatchingCandidate);

        // Statut CV en direct (source de vérité = fiche candidat) pour les
        // candidats déjà retenus, même si le snapshot de matching est plus ancien.
        const matchedIds = (offer.matching?.candidates ?? []).map((c) => c.id).filter(Boolean);
        const cvDocs = matchedIds.length ? await this.candidateRepository.findCvLinksByIds(matchedIds) : [];
        const cvById = Object.fromEntries(cvDocs.map((d) => [String(d._id), Boolean(d.cv_link)]));

        // Statut (rupture ou non) en direct pour les candidats déjà retenus,
        // même si le snapshot de matching est plus ancien (#1010).
        const statusDocs = matchedIds.length ? await this.candidateRepository.findStatusesByIds(matchedIds) : [];
        const isRuptureById = Object.fromEntries(
            statusDocs.map((d) => [String(d._id), d.status === CandidateStatus.CANCELLED]),
        );

        // Description + verrou en direct (source de vérité = fiche candidat) pour
        // la modale de proposition, qui écrit désormais dans la fiche.
        const descriptionDocs = matchedIds.length
            ? await this.candidateRepository.findDescriptionStatesByIds(matchedIds)
            : [];
        const descriptionStateById = Object.fromEntries(
            descriptionDocs.map((d) => [
                String(d._id),
                { description: d.identity?.description, locked: d.identity?.description_locked === true },
            ]),
        );

        const result = toGql(offer, suggestedCandidates, cvById, isRuptureById, descriptionStateById) as Record<
            string,
            unknown
        >;
        result.relaxedCriteria = sectorRelaxed ? ['sector'] : [];

        const companyId = offer.company_infos?.id;
        if (companyId) {
            const company = await this.companiesService.findById(companyId);
            if (company && result.companyInfos) {
                const ci = result.companyInfos as Record<string, unknown>;
                if (company.address) ci.address = company.address;
                if (company.email) ci.email = company.email;
            }
        }

        return result;
    }

    async update(id: string, data: any): Promise<object | null> {
        if (data.status) {
            const captured = await this.captureAbStatusByOfferId(id);
            const offer = await this.offerRepository.setOfferStatus(id, data.status as OfferStatus);
            await this.stampActivationIfReactivated(captured?.needsAnalysisId, captured?.before ?? null);
            return offer ? toGql(offer) : null;
        }
        return null;
    }

    /**
     * Statut actif/inactif propre à une offre (annuaire entreprises). `null`
     * rétablit l'héritage : l'offre suit alors le statut de son AB parente.
     */
    async setActive(id: string, active: boolean | null): Promise<object | null> {
        const offer = await this.offerRepository.setOfferActive(id, active);
        return offer ? toGql(offer) : null;
    }

    async delete(id: string): Promise<boolean> {
        const captured = await this.captureAbStatusByOfferId(id);
        const deleted = await this.offerRepository.deleteById(id);
        await this.stampActivationIfReactivated(captured?.needsAnalysisId, captured?.before ?? null);
        return deleted;
    }

    async deleteByNeedsAnalysisId(needsAnalysisId: string): Promise<number> {
        const before = await this.captureAbStatus(needsAnalysisId);
        const count = await this.offerRepository.deleteByNeedsAnalysisId(needsAnalysisId);
        await this.stampActivationIfReactivated(needsAnalysisId, before);
        return count;
    }

    async findByNeedsAnalysisId(needsAnalysisId: string): Promise<object[]> {
        const offers = await this.offerRepository.findByNeedsAnalysisId(needsAnalysisId);
        return offers.map((o) => toGql(o));
    }

    async addCandidate(offerId: string, candidateId: string): Promise<object | null> {
        const candidate = await this.candidateRepository.findById(candidateId);
        if (!candidate) throw new Error('Candidat introuvable');

        const matchingCandidate = candidateToMatchingCandidate(candidate);
        const offer = await this.offerRepository.addMatchedCandidate(offerId, matchingCandidate);
        if (!offer) return null;

        await this.candidateHistoryService.recordAuto(
            candidateId,
            CandidateHistoryType.RH,
            `Le candidat a été pré-sélectionné pour l'entreprise ${offer.company_infos?.name ?? ''}`,
        );

        await this.offerHistoryService.recordAuto(offerId, `Candidat ${candidate.identity.full_name} ajouté à l'offre`);

        const synced = await this.syncDerivedStatus(offerId, offer);
        return toGql(synced);
    }

    /** Enregistre « Non » sur une suggestion : le candidat ne sera plus re-proposé pour cette offre. */
    async dismissSuggestedCandidate(offerId: string, candidateId: string): Promise<object | null> {
        const offer = await this.offerRepository.dismissSuggestedCandidate(offerId, candidateId);
        return offer ? toGql(offer) : null;
    }

    async removeCandidate(offerId: string, candidateId: string): Promise<object | null> {
        const candidate = await this.candidateRepository.findById(candidateId);
        const name = candidate?.identity?.full_name ?? candidateId;
        const captured = await this.captureAbStatusByOfferId(offerId);
        const offer = await this.offerRepository.removeMatchedCandidate(offerId, candidateId);
        if (!offer) return null;

        await this.offerHistoryService.recordAuto(offerId, `Candidat ${name} retiré de l'offre`);

        const synced = await this.syncDerivedStatus(offerId, offer);
        await this.stampActivationIfReactivated(captured?.needsAnalysisId, captured?.before ?? null);
        return toGql(synced);
    }

    async unmatchAll(offerId: string): Promise<object | null> {
        const captured = await this.captureAbStatusByOfferId(offerId);
        const offer = await this.offerRepository.clearMatchedCandidates(offerId);
        if (offer) {
            await this.offerHistoryService.recordAuto(offerId, "Tous les candidats ont été retirés de l'offre");
        }
        await this.stampActivationIfReactivated(captured?.needsAnalysisId, captured?.before ?? null);
        return offer ? toGql(offer) : null;
    }

    async getMatchedOfferIds(candidateId: string): Promise<string[]> {
        return this.offerRepository.findOfferIdsWithCandidate(candidateId);
    }

    async getCandidateSentCompanies(candidateId: string): Promise<object[]> {
        const offers = await this.offerRepository.findWithCandidate(candidateId);
        const sent: object[] = [];
        for (const offer of offers) {
            const candidate = offer.matching?.candidates?.find((c) => c.id === candidateId);
            if (!candidate?.status || !PROPOSED_STATUSES.includes(candidate.status)) continue;
            sent.push({
                offerId: offer._id,
                companyName: offer.company_infos?.name ?? null,
                status: candidate.status,
                title: offer.title ?? null,
                jobRole: offer.job_role ?? null,
                needsAnalysisId: offer.needs_analysis_id ?? null,
            });
        }
        return sent;
    }

    /**
     * Offres proposées au candidat via le matching, avec sa réponse : proposition
     * envoyée (en attente), acceptée (« oui ») ou déclinée (« non »).
     */
    async getCandidateMatchPropositions(candidateId: string): Promise<object[]> {
        const offers = await this.offerRepository.findWithCandidate(candidateId);
        const propositions: object[] = [];
        for (const offer of offers) {
            const candidate = offer.matching?.candidates?.find((c) => c.id === candidateId);
            if (!candidate?.status || !MATCH_PROPOSITION_STATUSES.includes(candidate.status)) continue;
            propositions.push({
                offerId: offer._id,
                companyName: offer.company_infos?.name ?? null,
                status: candidate.status,
                title: offer.title ?? null,
                jobRole: offer.job_role ?? null,
                needsAnalysisId: offer.needs_analysis_id ?? null,
            });
        }
        return propositions;
    }

    async getCandidatePlacement(candidateId: string): Promise<object | null> {
        const placements = await this.offerRepository.findPlacementOffers(candidateId);

        let contract: { offer: Offer; pc: MatchingCandidate } | null = null;
        let immersion: { offer: Offer; pc: MatchingCandidate } | null = null;
        for (const offer of placements) {
            const pc = offer.matching?.candidates?.find((c) => c.id === candidateId);
            if (!pc) continue;
            if (
                pc.interview_conclusion === InterviewConclusion.CONTRACT ||
                pc.immersion_conclusion === ImmersionConclusion.CONTRACT
            ) {
                contract = { offer, pc };
            } else if (
                pc.interview_conclusion === InterviewConclusion.IMMERSING &&
                pc.immersion_conclusion !== ImmersionConclusion.REJECTED
            ) {
                immersion = { offer, pc };
            }
        }

        const hit = contract ?? immersion;
        if (!hit) return null;

        const kind = contract ? 'CONTRACT' : 'IMMERSING';
        let since: string | null = null;
        if (kind === 'IMMERSING') {
            since = hit.pc.immersion_start_date ?? null;
        } else {
            const candidate = await this.candidateRepository.findById(candidateId);
            if (candidate?.contract_start_date) {
                since = new Date(candidate.contract_start_date).toISOString();
            } else {
                const entries = await this.candidateHistoryService.findByCandidate(candidateId);
                const company = hit.offer.company_infos?.name;
                const entry = company
                    ? entries.find((e) => e.description?.includes(`contrat avec ${company}`))
                    : undefined;
                since = entry?.created_at ? new Date(entry.created_at).toISOString() : null;
            }
        }

        return {
            companyName: hit.offer.company_infos?.name ?? null,
            kind,
            since,
            immersionEndDate: kind === 'IMMERSING' ? (hit.pc.immersion_end_date ?? null) : null,
        };
    }

    async updateMatchedCandidateStatus(offerId: string, candidateId: string, status: string): Promise<object | null> {
        const captured = await this.captureAbStatusByOfferId(offerId);
        const offer = await this.offerRepository.setMatchedCandidateStatus(
            offerId,
            candidateId,
            status as MatchedCandidateStatus,
        );
        if (!offer) return null;

        if (status === MatchedCandidateStatus.CONTRACT) {
            await this.candidateService.update(candidateId, {
                status: CandidateStatus.CONTRACT,
                ...this.contractLink(offerId, offer),
            });
        }

        const entry = this.candidateHistoryService.buildMatchedStatusHistoryEntry(
            status as MatchedCandidateStatus,
            offer.company_infos?.name,
        );
        if (entry) await this.candidateHistoryService.recordAuto(candidateId, entry.type, entry.description);

        const candidate = offer.matching?.candidates?.find((c) => c.id === candidateId);
        const statusLabel = MATCHED_STATUS_LABELS[status as MatchedCandidateStatus] ?? status;
        await this.offerHistoryService.recordAuto(offerId, `${candidate?.full_name ?? candidateId} : ${statusLabel}`);

        if (status === MatchedCandidateStatus.ACCEPTED || status === MatchedCandidateStatus.DECLINED) {
            await this.notifyRhCandidateAnswer(
                status as MatchedCandidateStatus,
                offerId,
                candidate?.full_name,
                offer.company_infos?.name,
                offer.needs_analysis_id,
            );
        }

        const synced = await this.syncDerivedStatus(offerId, offer);
        await this.stampActivationIfReactivated(captured?.needsAnalysisId, captured?.before ?? null);
        return toGql(synced);
    }

    // Rattache le contrat du candidat à l'offre, pour remonter ensuite à l'entreprise (alternants, Filiz).
    private contractLink(offerId: string, offer: Offer): Partial<Candidate> {
        return {
            contract_offer_id: offerId,
            contract_company_id: offer.company_infos?.id,
            contract_company_name: offer.company_infos?.name,
        };
    }

    // Le candidat a répondu au mail de proposition : on prévient les RH.
    private async notifyRhCandidateAnswer(
        status: MatchedCandidateStatus,
        offerId: string,
        candidateName?: string,
        companyName?: string,
        needsAnalysisId?: string,
    ): Promise<void> {
        const rhUsers = (await this.userRepository.findByRoleIds([2, 4, 5])) ?? [];
        const name = candidateName ?? 'Un candidat';
        const company = companyName ?? "l'entreprise";
        const accepted = status === MatchedCandidateStatus.ACCEPTED;
        await Promise.all(
            rhUsers.map((user) =>
                this.notificationService.create({
                    userId: user.id,
                    type: 'candidate_offer_answer',
                    category: 'candidate',
                    level: accepted ? 'success' : 'info',
                    title: accepted ? 'Offre acceptée' : 'Offre déclinée',
                    message: `${name} a ${accepted ? 'accepté' : 'refusé'} l'offre de ${company}`,
                    link: buildMatchingLink(offerId, needsAnalysisId),
                }),
            ),
        );
    }

    private async notifyContractSigned(
        salerInfo: { id?: number } | undefined,
        candidateName: string | undefined,
        companyName: string | undefined,
        offerId: string,
        needsAnalysisId?: string,
    ): Promise<void> {
        const name = candidateName ?? 'Un candidat';
        const company = companyName ?? "l'entreprise";
        const type = 'contract_signed';
        const category = 'company' as const;
        const level = 'success' as const;
        const title = 'Contrat signé';
        const message = `${name} a signé un contrat avec ${company}`;
        const link = buildMatchingLink(offerId, needsAnalysisId);

        if (salerInfo?.id) {
            await this.notificationService.create({
                userId: salerInfo.id,
                type,
                category,
                level,
                title,
                message,
                link,
            });
        } else {
            const responsables = await this.userRepository.findByRoleIdAndPermissionId(1, 2);
            await Promise.all(
                responsables.map((user) =>
                    this.notificationService.create({ userId: user.id, type, category, level, title, message, link }),
                ),
            );
        }
    }

    async addManualProposedCandidate(
        offerId: string,
        candidateId: string,
        interviewDate: string,
        interviewHour: string,
        interviewLocation: string,
        ownerEmail: string,
    ): Promise<object | null> {
        const offer = await this.offerRepository.findById(offerId);
        if (!offer) return null;

        const candidate = await this.candidateRepository.findById(candidateId);
        if (!candidate) throw new Error('Candidat introuvable');

        const proposed: MatchingCandidate = {
            ...candidateToMatchingCandidate(candidate),
            status: MatchedCandidateStatus.INTERVIEW,
            booked_interview_slot: new Date(`${interviewDate}T${interviewHour}:00+04:00`).toISOString(),
            interview_location: interviewLocation,
        };

        const updated = await this.offerRepository.addProposedCandidate(offerId, proposed);
        if (!updated) return null;

        await this.candidateHistoryService.recordManual(
            candidateId,
            `Le candidat.e a un entretien avec ${
                offer.company_infos?.name ?? ''
            } le ${interviewDate} à ${interviewLocation}`,
            ownerEmail,
        );

        await this.offerHistoryService.recordAuto(
            offerId,
            `Entretien programmé pour ${candidate.identity.full_name} le ${interviewDate}`,
        );

        return toGql(updated);
    }

    async addManualProposedCandidateForImmersion(
        offerId: string,
        candidateId: string,
        immersionStartDate: string,
        immersionEndDate: string,
        immersionLocation: string,
        ownerEmail: string,
    ): Promise<object | null> {
        const offer = await this.offerRepository.findById(offerId);
        if (!offer) return null;

        const candidate = await this.candidateRepository.findById(candidateId);
        if (!candidate) throw new Error('Candidat introuvable');

        const proposed: MatchingCandidate = {
            ...candidateToMatchingCandidate(candidate),
            status: MatchedCandidateStatus.IMMERSING,
            immersion_start_date: immersionStartDate,
            immersion_end_date: immersionEndDate,
            immersion_location: immersionLocation,
        };

        const updated = await this.offerRepository.addProposedCandidate(offerId, proposed);
        if (!updated) return null;

        await this.candidateService.update(candidateId, { status: CandidateStatus.IMMERSING });

        await this.candidateHistoryService.recordManual(
            candidateId,
            `Le candidat.e est en immersion chez ${
                offer.company_infos?.name ?? ''
            } du ${immersionStartDate} au ${immersionEndDate}`,
            ownerEmail,
        );

        await this.offerHistoryService.recordAuto(
            offerId,
            `Immersion programmée pour ${candidate.identity.full_name} du ${immersionStartDate} au ${immersionEndDate}`,
        );

        return toGql(updated);
    }

    async setInterviewConclusion(
        offerId: string,
        candidateId: string,
        conclusion: InterviewConclusion,
        immersionStartDate: string | undefined,
        immersionEndDate: string | undefined,
        ownerEmail: string,
    ): Promise<object | null> {
        const offer = await this.offerRepository.findById(offerId);
        if (!offer) return null;

        const proposed = offer.matching?.candidates?.find((c) => c.id === candidateId);
        if (!proposed) throw new Error('Candidat proposé introuvable');

        if (!isInterviewDatePast(proposed.booked_interview_slot)) {
            throw new Error("L'entretien n'a pas encore eu lieu");
        }

        if (conclusion === InterviewConclusion.IMMERSING && (!immersionStartDate || !immersionEndDate)) {
            throw new Error("Les dates d'immersion sont requises pour cette conclusion");
        }

        const before = await this.captureAbStatus(offer.needs_analysis_id);

        const status =
            conclusion === InterviewConclusion.IMMERSING
                ? MatchedCandidateStatus.IMMERSING
                : conclusion === InterviewConclusion.REJECTED
                  ? MatchedCandidateStatus.REFUSED
                  : conclusion === InterviewConclusion.CONTRACT
                    ? MatchedCandidateStatus.CONTRACT
                    : conclusion === InterviewConclusion.ABSENT
                      ? MatchedCandidateStatus.REFUSED
                      : conclusion === InterviewConclusion.APPOINTMENT_CANCELLED
                        ? MatchedCandidateStatus.REFUSED
                        : undefined;
        const updated = await this.offerRepository.setProposedCandidateConclusion(
            offerId,
            candidateId,
            conclusion,
            immersionStartDate,
            immersionEndDate,
            status,
        );
        if (!updated) return null;

        await this.candidateService.update(candidateId, {
            status: INTERVIEW_CONCLUSION_TO_CANDIDATE_STATUS[conclusion],
            ...(conclusion === InterviewConclusion.CONTRACT ? this.contractLink(offerId, offer) : {}),
        });

        const description = this.buildInterviewConclusionHistoryEntry(
            conclusion,
            proposed.full_name,
            offer.company_infos?.name,
            immersionStartDate,
            immersionEndDate,
        );
        await this.candidateHistoryService.recordManual(candidateId, description, ownerEmail);

        await this.offerHistoryService.recordAuto(
            offerId,
            this.buildInterviewConclusionOfferHistoryEntry(
                conclusion,
                proposed.full_name,
                immersionStartDate,
                immersionEndDate,
            ),
        );

        if (conclusion === InterviewConclusion.CONTRACT) {
            await this.notifyContractSigned(
                offer.saler_info,
                proposed.full_name,
                offer.company_infos?.name,
                offerId,
                offer.needs_analysis_id,
            );
        }

        await this.stampActivationIfReactivated(offer.needs_analysis_id, before);

        return toGql(updated);
    }

    async setImmersionConclusion(
        offerId: string,
        candidateId: string,
        conclusion: ImmersionConclusion,
        ownerEmail: string,
    ): Promise<object | null> {
        const offer = await this.offerRepository.findById(offerId);
        if (!offer) return null;

        const proposed = offer.matching?.candidates?.find((c) => c.id === candidateId);
        if (!proposed) throw new Error('Candidat proposé introuvable');

        if (proposed.interview_conclusion !== InterviewConclusion.IMMERSING) {
            throw new Error("Ce candidat n'est pas en immersion");
        }

        const before = await this.captureAbStatus(offer.needs_analysis_id);

        const updated = await this.offerRepository.setProposedCandidateImmersionConclusion(
            offerId,
            candidateId,
            conclusion,
            conclusion === ImmersionConclusion.REJECTED
                ? MatchedCandidateStatus.REFUSED
                : conclusion === ImmersionConclusion.CONTRACT
                  ? MatchedCandidateStatus.CONTRACT
                  : undefined,
        );
        if (!updated) return null;

        await this.candidateService.update(candidateId, {
            status: IMMERSION_CONCLUSION_TO_CANDIDATE_STATUS[conclusion],
            ...(conclusion === ImmersionConclusion.CONTRACT ? this.contractLink(offerId, offer) : {}),
        });

        const description = this.buildImmersionConclusionHistoryEntry(
            conclusion,
            proposed.full_name,
            offer.company_infos?.name,
        );
        await this.candidateHistoryService.recordManual(candidateId, description, ownerEmail);

        await this.offerHistoryService.recordAuto(
            offerId,
            this.buildImmersionConclusionOfferHistoryEntry(conclusion, proposed.full_name),
        );

        if (conclusion === ImmersionConclusion.CONTRACT) {
            await this.notifyContractSigned(
                offer.saler_info,
                proposed.full_name,
                offer.company_infos?.name,
                offerId,
                offer.needs_analysis_id,
            );
        }

        await this.stampActivationIfReactivated(offer.needs_analysis_id, before);

        return toGql(updated);
    }

    private buildImmersionConclusionHistoryEntry(
        conclusion: ImmersionConclusion,
        candidateName?: string,
        companyName?: string,
    ): string {
        switch (conclusion) {
            case ImmersionConclusion.REJECTED:
                return `L'immersion c'est soldée par un rejet entre ${candidateName} et ${companyName}`;
            case ImmersionConclusion.CONTRACT:
                return `L'immersion c'est soldée par un contrat avec ${companyName}`;
        }
    }

    private buildImmersionConclusionOfferHistoryEntry(conclusion: ImmersionConclusion, candidateName?: string): string {
        switch (conclusion) {
            case ImmersionConclusion.REJECTED:
                return `Immersion de ${candidateName} conclue : candidat non retenu`;
            case ImmersionConclusion.CONTRACT:
                return `Immersion de ${candidateName} conclue : embauche`;
        }
    }

    private buildInterviewConclusionOfferHistoryEntry(
        conclusion: InterviewConclusion,
        candidateName?: string,
        immersionStartDate?: string,
        immersionEndDate?: string,
    ): string {
        switch (conclusion) {
            case InterviewConclusion.REJECTED:
                return `Entretien de ${candidateName} conclu : candidat non retenu`;
            case InterviewConclusion.IMMERSING:
                return `Entretien de ${candidateName} conclu : immersion du ${immersionStartDate} au ${immersionEndDate}`;
            case InterviewConclusion.CONTRACT:
                return `Entretien de ${candidateName} conclu : embauche`;
            case InterviewConclusion.PRESENT:
                return `Entretien de ${candidateName} conclu : présent`;
            case InterviewConclusion.ABSENT:
                return `Entretien de ${candidateName} conclu : absent`;
            case InterviewConclusion.APPOINTMENT_CANCELLED:
                return `Entretien de ${candidateName} conclu : rendez-vous annulé`;
        }
    }

    private buildInterviewConclusionHistoryEntry(
        conclusion: InterviewConclusion,
        candidateName?: string,
        companyName?: string,
        immersionStartDate?: string,
        immersionEndDate?: string,
    ): string {
        switch (conclusion) {
            case InterviewConclusion.REJECTED:
                return `L'entretien c'est soldé par un rejet entre ${candidateName} et ${companyName}`;
            case InterviewConclusion.IMMERSING:
                return `L'entretien c'est soldé par une immersion du ${immersionStartDate} au ${immersionEndDate} avec ${companyName}`;
            case InterviewConclusion.CONTRACT:
                return `L'entretien c'est soldé par un contrat avec ${companyName}`;
            case InterviewConclusion.PRESENT:
                return `L'entretien s'est soldé par une présence de ${candidateName} chez ${companyName}`;
            case InterviewConclusion.ABSENT:
                return `L'entretien s'est soldé par une absence de ${candidateName} chez ${companyName}`;
            case InterviewConclusion.APPOINTMENT_CANCELLED:
                return `Le rendez-vous d'entretien entre ${candidateName} et ${companyName} a été annulé`;
        }
    }

    private async syncDerivedStatus(offerId: string, offer: Offer): Promise<Offer> {
        const candidates = offer.matching?.candidates ?? [];
        const derived = deriveOfferStatus(candidates, offer.matching?.status);
        if (derived === offer.matching?.status) return offer;
        const updated = await this.offerRepository.setOfferStatus(offerId, derived);
        return updated ?? offer;
    }

    offerResponseLinks(offerId: string, candidateId: string): { ouiUrl: string; nonUrl: string } {
        const oui = signMatchUrl(offerId, candidateId, 'oui');
        const non = signMatchUrl(offerId, candidateId, 'non');
        const base = `${env.APP_BASE_URL}/api/matching/response?offerId=${offerId}&candidateId=${candidateId}`;
        return {
            ouiUrl: `${base}&answer=oui&sig=${oui.sig}&ts=${oui.ts}`,
            nonUrl: `${base}&answer=non&sig=${non.sig}&ts=${non.ts}`,
        };
    }
}
