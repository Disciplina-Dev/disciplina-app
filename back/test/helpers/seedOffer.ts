import { randomUUID } from 'crypto';
import { getModels } from '../../src/db/mongo/tenant';
import { Offer } from '../../src/types/offer.types';
import { TitleProfessionalType } from '../../src/types/candidate.types';
import { OfferStatus, Localisation, Sector, MatchingCandidate } from '../../src/types/matching.types';
import type { CompanyRegion } from '../../src/types/needsAnalysisNoSql.types';

// Seed d'une offre de matching dans la collection `offers`. Remplace l'ancien
// JobRepository.create des tests. Accepte l'ancienne forme plate d'un « job » et
// la projette sur le modèle Offer ; renvoie { _id } = l'id stable de l'offre.
export interface SeedOfferInput {
    _id?: string;
    company_name?: string;
    /** Secteur/région de l'AB (company_infos.sector), zone de repli de l'offre. */
    company_sector?: CompanyRegion;
    age_range?: string;
    desired_tp?: string | null;
    desired_sex?: string | null;
    driving_license_b?: boolean;
    professional_experience?: boolean;
    status?: OfferStatus;
    localisation?: Localisation[];
    sector?: Sector;
    activities?: string[];
    candidates?: MatchingCandidate[];
    dismissed_candidate_ids?: string[];
    interview_slots?: string[];
    interview_location?: string;
    /** Champs criteria bruts (ex. schedule_options legacy `string[]` ou slots structurés). */
    criteria?: Record<string, unknown>;
    /** Statut actif/inactif de l'annuaire entreprises ; `null`/absent = hérite de l'AB. */
    is_active?: boolean | null;
}

function parseAgeRange(range?: string): { min: number | null; max: number | null } {
    if (!range) return { min: null, max: null };
    const [min, max] = range.split('-').map((value) => Number(value));
    return { min: Number.isFinite(min) ? min : null, max: Number.isFinite(max) ? max : null };
}

export async function seedOffer(input: SeedOfferInput = {}): Promise<{ _id: string }> {
    const offerId = input._id ?? randomUUID();
    const { min, max } = parseAgeRange(input.age_range);
    const offer: Offer = {
        _id: offerId,
        needs_analysis_id: `ab-${offerId}`,
        company_infos:
            input.company_name || input.company_sector
                ? { name: input.company_name, sector: input.company_sector, activities: input.activities }
                : undefined,
        localisation: input.localisation ?? [],
        desired_tp: input.desired_tp
            ? [{ tp_type: input.desired_tp as TitleProfessionalType, missions: [], description_missions: [] }]
            : [],
        criteria: {
            age_min: min,
            age_max: max,
            driving_license: input.driving_license_b ?? false,
            experience_required: input.professional_experience ?? false,
            desired_sex: input.desired_sex ?? null,
            ...input.criteria,
        },
        matching: {
            status: input.status ?? OfferStatus.NOT_MATCHED,
            candidates: input.candidates ?? [],
            dismissed_candidate_ids: input.dismissed_candidate_ids ?? [],
            interview_slots: input.interview_slots ?? [],
            interview_location: input.interview_location,
        },
        is_active: input.is_active ?? null,
    };
    // getModels() et non OfferModel directement : le helper doit écrire dans la
    // base du tenant courant (ALS) comme le fait le code de production, sinon un
    // seed sous syncWithRegion('annemasse') atterrissait dans la base Réunion.
    await getModels().Offer.create(offer);
    return { _id: offerId };
}
