import { ZONE_TO_COMMUNES, Zone } from '../services/mappers/abToOffer';
import { TrainingSite } from '../types/candidate.types';
import { Localisation } from '../types/matching.types';
import { CompanyRegion } from '../types/needsAnalysisNoSql.types';

export const TRAINING_SITE_TO_ZONE: Record<TrainingSite, Zone> = {
    [TrainingSite.NORD_SAINTE_MARIE]: 'NORD',
    [TrainingSite.OUEST_SAINT_PAUL]: 'OUEST',
    [TrainingSite.SUD_SAINT_PIERRE]: 'SUD',
};

export const ZONE_TO_TRAINING_SITE: Partial<Record<Zone, TrainingSite>> = {
    NORD: TrainingSite.NORD_SAINTE_MARIE,
    OUEST: TrainingSite.OUEST_SAINT_PAUL,
    SUD: TrainingSite.SUD_SAINT_PIERRE,
    // Les 6 zones du tenant Annemasse (Haute-Savoie) n'ont pas de site de
    // formation dédié : le matching géographique s'y fait par recouvrement
    // de communes (zonesFromCommunes / communesForZones), pas par site.
};

export const COMMUNE_TO_ZONE = new Map<string, Zone>();
for (const [zone, communes] of Object.entries(ZONE_TO_COMMUNES)) {
    for (const commune of communes) {
        COMMUNE_TO_ZONE.set(commune, zone as Zone);
    }
}

export function zonesFromCommunes(communes: string[] | undefined): Set<Zone> {
    const set = new Set<Zone>();
    for (const c of communes ?? []) {
        const z = COMMUNE_TO_ZONE.get(c);
        if (z) set.add(z);
    }
    return set;
}

export function zonesFromTrainingSites(sites: (string | undefined)[] | undefined): Set<Zone> {
    const set = new Set<Zone>();
    for (const s of sites ?? []) {
        if (!s) continue;
        const z = TRAINING_SITE_TO_ZONE[s as TrainingSite];
        if (z) set.add(z);
    }
    return set;
}

/** Zones portées par une offre : communes de localisation, sinon secteur entreprise. */
export function offerZones(offer: {
    company_infos?: { sector?: CompanyRegion | null };
    localisation?: Localisation[];
}): Set<Zone> {
    const set = zonesFromCommunes(offer.localisation);
    // `company_infos.sector` est le secteur de l'AB entière, déduit de sa seule
    // première position (avec repli « NORD » à défaut de commune). Dès que
    // l'offre porte ses propres communes, elles seules font foi : sinon une
    // offre Sud d'une AB multi-zones était proposée aux candidats du Nord.
    if (set.size === 0 && offer.company_infos?.sector) {
        // CompanyRegion partage ses valeurs avec Zone (Réunion + Annemasse).
        set.add(offer.company_infos.sector as unknown as Zone);
    }
    return set;
}

/** Zones portées par un candidat : sites de formation + communes de mobilité. */
export function candidateZones(candidate: {
    training_site?: string | null;
    training_sites?: string[] | null;
    job_info?: { geographic_mobility?: string[] | null } | null;
}): Set<Zone> {
    const set = new Set<Zone>();
    for (const z of zonesFromTrainingSites([candidate.training_site ?? undefined, ...(candidate.training_sites ?? [])]))
        set.add(z);
    for (const z of zonesFromCommunes(candidate.job_info?.geographic_mobility ?? undefined)) set.add(z);
    return set;
}

export function communesForZones(zones: Set<Zone> | Zone[]): string[] {
    const list: string[] = [];
    for (const z of zones) {
        const communes = ZONE_TO_COMMUNES[z as Zone];
        if (communes) list.push(...communes);
    }
    return list;
}
