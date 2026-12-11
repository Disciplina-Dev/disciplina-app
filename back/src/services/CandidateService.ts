import { OfferRepository } from '../repositories/mongo/OfferRepository';
import {
    CandidateRepository,
    CandidateFilters,
    CandidateSearchField,
    CandidateStats,
} from '../repositories/mongo/CandidateRepository';
import {
    Candidate,
    CandidateRelanceEntry,
    CandidateStatus,
    normalizeTpCode,
    normalizeTpCodes,
} from '../types/candidate.types';
import { Offer } from '../types/offer.types';
import { OfferStatus } from '../types/matching.types';
import { getModels } from '../db/mongo/tenant';
import { computeAge } from '../utils/age';
import { offerTpCodes } from './mappers/offer.mapper';
import { CandidateHistoryService } from './CandidateHistoryService';
import { offerZones, candidateZones } from '../utils/zone';
import { activitySectorFilter, candidateWantsOfferSector } from '../utils/activitySector';
import { NotificationService } from './NotificationService';
import { buildCandidateSummary } from './buildCandidateSummary';
import { UserRepository } from '../repositories/mysql/UserRepository';
import { CompanyRepository } from '../repositories/mysql/CompanyRepository';
import { UserRowJoined } from '../types/db-rows.types';
import { logger } from '../external/logger';
import { QuestionnaireRepository } from '../repositories/mongo/QuestionnaireRepository';
import { CandidateHistoryRepository } from '../repositories/mongo/CandidateHistoryRepository';
import { NotificationRepository } from '../repositories/mongo/NotificationRepository';
import { AlternantRepository } from '../repositories/mongo/AlternantRepository';
import { ExternalAccessRepository } from '../repositories/mysql/ExternalAccessRepository';
import { GoogleDriveService, extractDriveFileId } from '../external/google/drive.service';
import { encryptSsn, MASKED_SSN } from '../external/crypto/ssn-cipher';
import { decryptHealthIfNeeded } from '../external/crypto/health-cipher';
import { encryptCandidateHealth } from './candidateHealthFields';
import { ConsentType } from './consentGuard';

/** Sous-ensemble de GoogleDriveService nécessaire à l'effacement. */
export type DriveEraser = Pick<GoogleDriveService, 'deleteFile'>;

/**
 * Statuts pour lesquels un candidat reste rematchable côté « Offres
 * correspondantes » : miroir exact du filtre de `OfferService.find`, où une
 * rupture (CANCELLED) doit justement être reproposée.
 */
const MATCHABLE_CANDIDATE_STATUSES: CandidateStatus[] = [CandidateStatus.SEEKING, CandidateStatus.CANCELLED];

function isDriveNotFound(error: unknown): boolean {
    const e = error as { code?: number | string; status?: number; response?: { status?: number } };
    return e?.code === 404 || e?.code === '404' || e?.status === 404 || e?.response?.status === 404;
}

function encryptIdentitySsn(identity?: Candidate['identity']): void {
    if (!identity || typeof identity.social_security_number !== 'string') return;
    if (identity.social_security_number === MASKED_SSN) {
        delete identity.social_security_number;
        return;
    }
    identity.social_security_number = encryptSsn(identity.social_security_number);
}

export class CandidateService {
    private repository = new CandidateRepository();
    private offerRepository = new OfferRepository();
    private candidateHistoryService = new CandidateHistoryService();
    private notificationService = new NotificationService();
    private userRepository = new UserRepository();
    private companyRepository = new CompanyRepository();

    async findAll(): Promise<Candidate[]> {
        const candidates = await this.repository.findAll();
        return Promise.all(candidates.map((candidate) => this.refreshAvailability(candidate)));
    }

    async findPage(
        first: number,
        after?: string,
        search?: string,
        filters?: CandidateFilters,
        searchField?: CandidateSearchField,
    ): Promise<Candidate[]> {
        const candidates = await this.repository.findPage(first, after, search, filters, searchField);
        return Promise.all(candidates.map((candidate) => this.refreshAvailability(candidate)));
    }

    /** Lecture pure (MCP) : sans `refreshAvailability`, donc sans écriture ni notification. */
    async findByIdReadOnly(id: string): Promise<Candidate | null> {
        return this.repository.findById(id);
    }

    async findPageReadOnly(first: number, after?: string, search?: string): Promise<Candidate[]> {
        return this.repository.findPage(first, after, search);
    }

    async countPage(search?: string, filters?: CandidateFilters, searchField?: CandidateSearchField): Promise<number> {
        return this.repository.countPage(search, filters, searchField);
    }

    async findById(id: string): Promise<Candidate | null> {
        const candidate = await this.repository.findById(id);
        return candidate ? this.refreshAvailability(candidate) : null;
    }

    /**
     * État courant de la description, sans effet de bord. Utilisé par les
     * écritures externes (proposition matching) pour respecter le verrou.
     */
    async getDescriptionState(id: string): Promise<{ description?: string; locked: boolean } | null> {
        const candidate = await this.repository.findById(id);
        if (!candidate) return null;
        return {
            description: candidate.identity?.description,
            locked: candidate.identity?.description_locked === true,
        };
    }

    /**
     * La description éditée dans la modale de proposition devient la description
     * de la fiche. Source `manual` : une génération automatique ultérieure ne
     * doit pas écraser un texte validé par le RH.
     */
    async saveDescriptionFromProposal(id: string, description: string): Promise<void> {
        await this.update(id, {
            identity: { description, description_source: 'manual' },
        } as Partial<Candidate>);
    }

    // Repasse automatiquement un candidat en recherche une fois une échéance passée :
    // - indisponible : dès que sa date de disponibilité est atteinte ;
    // - immersion : dès que sa date de fin d'immersion est dépassée (jour de fin inclus).
    private async refreshAvailability(candidate: Candidate): Promise<Candidate> {
        if (candidate.status === CandidateStatus.UNAVAILABLE) {
            const availabilityDate = candidate.job_info?.availability_date;
            if (!availabilityDate || new Date(availabilityDate) > new Date()) return candidate;
            const reverted = await this.revertUnavailableToSeeking(candidate);
            if (reverted) {
                const name = candidate.identity?.full_name ?? 'Un candidat';
                const ownerId = candidate.owner?.user_id;
                if (ownerId) {
                    this.notificationService
                        .create({
                            userId: ownerId,
                            type: 'availability_ended',
                            category: 'candidate',
                            level: 'info',
                            title: 'Disponible',
                            message: `${name} est de nouveau disponible.`,
                            link: `/rh/candidats/${candidate._id}`,
                        })
                        .catch(() => {});
                }
            }
            return reverted;
        }

        if (candidate.status === CandidateStatus.IMMERSING) {
            const endDate = candidate.immersion_end_date;
            if (!endDate || !this.immersionEnded(endDate)) return candidate;
            const updated = await this.update(candidate._id, { status: CandidateStatus.SEEKING });
            return updated ?? { ...candidate, status: CandidateStatus.SEEKING, immersion_agreement: false };
        }

        return candidate;
    }

    // L'immersion couvre toute la journée de fin : on ne repasse en recherche qu'une
    // fois cette journée écoulée.
    private immersionEnded(endDate: Date | string): boolean {
        const end = new Date(endDate);
        end.setHours(23, 59, 59, 999);
        return end.getTime() < Date.now();
    }

    // Fin d'indisponibilité : bascule atomique en recherche puis notification RH.
    // La bascule atomique garantit qu'un seul appelant (lecture paresseuse ou
    // scheduler) notifie, même en cas d'accès concurrents.
    private async revertUnavailableToSeeking(candidate: Candidate): Promise<Candidate> {
        const changed = await this.repository.revertUnavailableToSeeking(candidate._id);
        if (changed) await this.notifyBackToSeeking(candidate);
        return { ...candidate, status: CandidateStatus.SEEKING };
    }

    // Parcours proactif (scheduler) : repasse en recherche et notifie les RH pour
    // tout candidat dont la date de fin d'indisponibilité est atteinte. Retourne le
    // nombre de candidats effectivement basculés.
    async processExpiredUnavailable(now: Date = new Date()): Promise<number> {
        const candidates = await this.repository.findExpiredUnavailable(now);
        let reverted = 0;
        for (const candidate of candidates) {
            try {
                const changed = await this.repository.revertUnavailableToSeeking(candidate._id);
                if (changed) {
                    await this.notifyBackToSeeking(candidate);
                    reverted += 1;
                }
            } catch (err) {
                logger.error({ err, candidateId: candidate._id }, 'unavailable-expiry: échec bascule candidat');
            }
        }
        return reverted;
    }

    // Notifie toute l'équipe RH (RH + RESPONSABLE + ADMIN) qu'un candidat est de
    // nouveau en recherche à l'issue de son indisponibilité.
    private async notifyBackToSeeking(candidate: Candidate): Promise<void> {
        const rhUsers = (await this.userRepository.findByRoleIds([2, 4, 5])) ?? [];
        const name = candidate.identity?.full_name ?? 'Un candidat';
        await Promise.all(
            rhUsers.map((user: UserRowJoined) =>
                this.notificationService.create({
                    userId: user.id,
                    type: 'candidate_available_again',
                    category: 'candidate',
                    level: 'info',
                    title: 'Candidat de nouveau disponible',
                    message: `${name} est de nouveau en recherche (indisponibilité terminée).`,
                    link: `/rh/candidats/${candidate._id}`,
                }),
            ),
        );
    }

    async stats(sectors?: string[]): Promise<CandidateStats> {
        return this.repository.stats(sectors);
    }

    async findByEmail(email: string): Promise<Candidate | null> {
        return this.repository.findByEmail(email);
    }

    async create(data: Partial<Candidate>): Promise<Candidate> {
        // Rétro-compat : un client existant peut encore envoyer l'ancien code « SA ».
        if (data.tp_types) data.tp_types = normalizeTpCodes(data.tp_types) as Candidate['tp_types'];
        if (data.identity) {
            if (!data.identity.description) {
                data.identity.description = buildCandidateSummary(data as Candidate);
                data.identity.description_source = 'auto';
            } else if (!data.identity.description_source) {
                // Description fournie à la création (saisie RH, import…) : on la protège
                // des régénérations automatiques.
                data.identity.description_source = 'manual';
            }
        }
        encryptIdentitySsn(data.identity);
        encryptCandidateHealth(data);
        const created = await this.repository.create(data);
        if (created.status === CandidateStatus.CONTRACT) {
            await this.notifyCommercialOnContract(created);
        }
        return created;
    }

    /**
     * Renseigne `created_at` pour un candidat créé avant l'introduction du champ,
     * à partir de sa plus ancienne entrée d'historique. Écriture directe (pas de
     * diff/historique) et une seule fois : self-healing au premier accès à la fiche.
     */
    async backfillCreatedAt(id: string): Promise<Date | null> {
        const entries = await this.candidateHistoryService.findByCandidate(id);
        if (entries.length === 0) return null;
        // findByCandidate trie par created_at décroissant → la plus ancienne est la dernière.
        const oldest = entries[entries.length - 1].created_at;
        if (!oldest) return null;
        await this.repository.update(id, { created_at: new Date(oldest) });
        return new Date(oldest);
    }

    async update(id: string, data: Partial<Candidate>): Promise<Candidate | null> {
        // Rétro-compat : un client existant peut encore envoyer l'ancien code « SA ».
        if (data.tp_types) data.tp_types = normalizeTpCodes(data.tp_types) as Candidate['tp_types'];
        const existing = await this.repository.findById(id);
        // L'accord immersion suit le statut : coché à l'entrée en immersion, décoché
        // dès qu'on en sort (fin, rejet, contrat, retour en recherche). Évite qu'un
        // candidat en recherche arbore encore le badge « Convention immersion signée ».
        if (existing) {
            if (data.status === CandidateStatus.IMMERSING && existing.status !== CandidateStatus.IMMERSING) {
                data.immersion_agreement = true;
            } else if (
                existing.status === CandidateStatus.IMMERSING &&
                data.status &&
                data.status !== CandidateStatus.IMMERSING
            ) {
                data.immersion_agreement = false;
            }
        }
        // Le contact d'urgence est chiffré en bloc : une mise à jour partielle doit fusionner avec
        // l'existant (avant, `flattenObject` ne touchait que les sous-champs envoyés).
        if (existing?.emergency_contact && data.emergency_contact && typeof data.emergency_contact === 'object') {
            data.emergency_contact = {
                ...decryptHealthIfNeeded<Candidate['emergency_contact']>(existing.emergency_contact),
                ...data.emergency_contact,
            };
        }
        if (existing) {
            const merged: Candidate = {
                ...existing,
                ...data,
                identity: { ...existing.identity, ...(data.identity ?? {}) },
            };
            if (data.education) merged.education = { ...existing.education, ...data.education } as any;
            if (data.background) merged.background = { ...existing.background, ...data.background } as any;
            if (data.job_info) merged.job_info = { ...existing.job_info, ...data.job_info } as any;
            if (data.profile) merged.profile = { ...existing.profile, ...data.profile } as any;
            if (data.professional_projects)
                merged.professional_projects = {
                    ...existing.professional_projects,
                    ...data.professional_projects,
                } as any;
            const incomingDescription = data.identity?.description;
            const existingDescription = existing.identity?.description;
            const existingSource = existing.identity?.description_source;
            const wasLocked = existing.identity?.description_locked === true;
            const incomingLock = data.identity?.description_locked;
            const isUnlocking = wasLocked && incomingLock === false;
            if (wasLocked && !isUnlocking) {
                // Verrou actif : la description est immuable, quoi qu'envoie le
                // client (édition de la fiche, résumé IA, proposition matching…).
                // La régénération automatique est elle aussi neutralisée.
                data.identity = {
                    ...(data.identity ?? {}),
                    description: existingDescription,
                    description_source: existingSource ?? 'auto',
                    description_locked: true,
                } as Candidate['identity'];
            } else if (incomingDescription && incomingDescription.trim()) {
                // Description explicitement fournie (saisie RH, ou bouton « Régénérer »
                // qui précise `description_source: 'auto'`). Sans source explicite, un
                // texte différent de l'existant est une modification manuelle : il ne
                // sera plus écrasé par la génération automatique.
                if (!data.identity?.description_source) {
                    data.identity = {
                        ...data.identity,
                        description_source:
                            incomingDescription.trim() === (existingDescription ?? '').trim()
                                ? (existingSource ?? 'auto')
                                : 'manual',
                    } as Candidate['identity'];
                }
            } else if (
                (incomingLock === true && !incomingDescription?.trim()) ||
                (isUnlocking && incomingDescription === undefined)
            ) {
                // Verrouillage (ou déverrouillage sans nouveau texte) : on fige le
                // résumé existant au lieu de le régénérer dans la même mise à jour.
                data.identity = {
                    ...(data.identity ?? {}),
                    description: existingDescription,
                    description_source: existingSource ?? 'auto',
                } as Candidate['identity'];
            } else if (existingSource === 'manual' && incomingDescription !== '') {
                // Résumé personnalisé par un RH : une mise à jour qui ne touche pas à la
                // description (ajout de CV, changement de statut, avatar, dossier Drive…)
                // ne doit pas le remplacer. Une chaîne vide explicite, elle, demande un
                // retour au résumé généré.
                data.identity = {
                    ...(data.identity ?? {}),
                    description: existingDescription,
                } as Candidate['identity'];
            } else {
                data.identity = {
                    ...(data.identity ?? {}),
                    description: buildCandidateSummary(merged),
                    description_source: 'auto',
                } as Candidate['identity'];
            }
        }
        encryptIdentitySsn(data.identity);
        encryptCandidateHealth(data);
        const updated = await this.repository.update(id, data);
        if (updated) {
            // Passage en contrat : l'offre liée bascule elle aussi en contrat.
            if (data.status === CandidateStatus.CONTRACT && existing?.status !== CandidateStatus.CONTRACT) {
                await this.syncOffersToContract(updated);
                await this.notifyCommercialOnContract(updated);
            }
        }
        return updated;
    }

    /**
     * Retire les consentements demandés (GDPR_INF_08.2). Renvoie l'état avant/après,
     * ou null si la fiche n'existe pas. Seuls les types encore accordés sont modifiés :
     * un retrait déjà effectif ne change rien (pas de nouvel événement d'historique).
     */
    async withdrawConsents(
        id: string,
        types: ConsentType[],
    ): Promise<{ previous: Candidate; updated: Candidate } | null> {
        const previous = await this.repository.findById(id);
        if (!previous) return null;
        const granted = types.filter((type) => previous.consentments?.[type] === true);
        if (granted.length === 0) return { previous, updated: previous };
        const updated = await this.repository.withdrawConsents(id, granted);
        return updated ? { previous, updated } : null;
    }

    /** Enregistre une relance envoyée (compteur + historique + `last_relance_at`). */
    async recordRelanceSent(id: string, entry: CandidateRelanceEntry): Promise<void> {
        await this.repository.recordRelanceSent(id, entry);
    }

    /** Rattache la réponse du candidat (Oui/Non) à sa dernière relance sans réponse. */
    async recordRelanceResponse(id: string, answer: string, at: Date): Promise<void> {
        await this.repository.recordRelanceResponse(id, answer, at);
    }

    // Quand un candidat passe en contrat, toutes les offres qui lui sont liées
    // (offre du contrat signé + offres où il figure parmi les candidats retenus)
    // basculent en contrat, pour refléter le placement réel.
    private async syncOffersToContract(candidate: Candidate): Promise<void> {
        const offerIds = new Set<string>();
        if (candidate.contract_offer_id) offerIds.add(candidate.contract_offer_id);
        const linked = await this.offerRepository.findOfferIdsWithCandidate(candidate._id);
        for (const offerId of linked) offerIds.add(offerId);

        await Promise.all(
            Array.from(offerIds).map((offerId) => this.offerRepository.setOfferStatus(offerId, OfferStatus.CONTRACT)),
        );
    }

    // Quand un candidat passe en contrat avec une entreprise sélectionnée, notifie
    // le commercial propriétaire de l'entreprise (companies.user_id).
    private async notifyCommercialOnContract(candidate: Candidate): Promise<void> {
        let companyId: number | undefined = candidate.contract_company_id
            ? Number(candidate.contract_company_id)
            : undefined;

        // Fallback : si l'entreprise n'est pas directement sur le candidat mais via l'offre
        if (!companyId && candidate.contract_offer_id) {
            try {
                const offer = await this.offerRepository.findById(candidate.contract_offer_id);
                const offerCompanyId = offer?.company_infos?.id;
                if (offerCompanyId) companyId = Number(offerCompanyId);
            } catch {
                // best-effort fallback, on continue sans entreprise
            }
        }

        if (!companyId) {
            // Dernier fallback : entreprise renseignée uniquement par son nom (ex. recherche exacte)
            const name = candidate.contract_company_name?.trim();
            if (name && name !== 'Non renseigné') {
                try {
                    const byName = await this.companyRepository.findByName(name);
                    if (byName?.user_id) {
                        const candidateName = candidate.identity?.full_name ?? 'Un candidat';
                        await this.notificationService.create({
                            userId: byName.user_id,
                            type: 'candidate_contract',
                            category: 'company',
                            level: 'success',
                            title: 'Contrat signé',
                            message: `${candidateName} a signé un contrat avec ${byName.name ?? name}`,
                            link: `/rh/candidats/${candidate._id}`,
                        });
                    }
                } catch (err) {
                    logger.error({ err, candidateId: candidate._id }, 'contract notification by name failed');
                }
            }
            return;
        }

        try {
            const company = await this.companyRepository.findById(companyId);
            if (!company?.user_id) {
                logger.warn(
                    { candidateId: candidate._id, companyId },
                    'contract notification skipped: company has no commercial linked',
                );
                return;
            }
            const candidateName = candidate.identity?.full_name ?? 'Un candidat';
            const companyName = company.name ?? candidate.contract_company_name ?? "l'entreprise";
            await this.notificationService.create({
                userId: company.user_id,
                type: 'candidate_contract',
                category: 'company',
                level: 'success',
                title: 'Contrat signé',
                message: `${candidateName} a signé un contrat avec ${companyName}`,
                link: `/rh/candidats/${candidate._id}`,
            });
        } catch (err) {
            logger.error({ err, candidateId: candidate._id, companyId }, 'contract notification failed');
        }
    }

    /**
     * Droit à l'effacement (GDPR_INF_06.4). Les copies tierces (Drive) sont supprimées
     * en premier : en cas d'échec réel on s'arrête, le candidat reste et l'appel est
     * rejouable. Le document candidat est supprimé en dernier pour la même raison.
     * Filiz n'expose pas d'API de suppression : les folder_id sont journalisés pour
     * suppression manuelle. DocuSeal ne contient aucune donnée candidat.
     * `candidate_consent_history` est conservée volontairement (preuve, art. 7.1).
     */
    async delete(id: string, drive: DriveEraser | null = null): Promise<boolean> {
        const candidate = await this.repository.findById(id);
        if (!candidate) return false;

        try {
            const driveFiles = await this.eraseDriveCopies(candidate, drive);

            const avatar = await this.repository.deleteAvatar(id);
            const history = await new CandidateHistoryRepository().deleteByCandidate(id);
            const offerMatchings = await this.offerRepository.removeCandidateFromAllMatchings(id);
            const notifications = await new NotificationRepository().deleteByCandidateLink(id);
            const attempts = await new QuestionnaireRepository().deleteAttemptsByCandidate(id);
            const externalAccess = await new ExternalAccessRepository().deleteByCandidate(id);

            const filizFolderIds = await new AlternantRepository().unlinkCandidate(id);
            if (candidate.filiz_folder_id) filizFolderIds.push(candidate.filiz_folder_id);
            if (filizFolderIds.length > 0) {
                logger.warn(
                    { candidateId: id, filizFolderIds: [...new Set(filizFolderIds)] },
                    "[Erasure] suppression manuelle Filiz requise (pas d'API de suppression)",
                );
            }

            const deleted = await this.repository.delete(id);
            logger.info(
                {
                    candidateId: id,
                    driveFiles,
                    avatar,
                    history,
                    offerMatchings,
                    notifications,
                    attempts,
                    externalAccess,
                    filizManual: filizFolderIds.length,
                },
                '[Erasure] candidat effacé',
            );
            return deleted;
        } catch (error) {
            logger.error({ err: error, candidateId: id }, "[Erasure] échec de l'effacement du candidat");
            throw error;
        }
    }

    /** Supprime dossier Drive + fichiers hors dossier. 404 = déjà supprimé. Retourne le nombre supprimé. */
    private async eraseDriveCopies(candidate: Candidate, drive: DriveEraser | null): Promise<number> {
        // Set conserve l'ordre d'insertion : le dossier (qui emporte son contenu) part en premier.
        const ids = new Set<string>();
        if (candidate.drive_folder_id) ids.add(candidate.drive_folder_id);
        if (candidate.identity?.drive_avatar_file_id) ids.add(candidate.identity.drive_avatar_file_id);
        for (const link of [candidate.cv_link, candidate.pdf_link, candidate.photo_link]) {
            const fileId = link ? extractDriveFileId(link) : null;
            if (fileId) ids.add(fileId);
        }
        if (ids.size === 0) return 0;
        if (!drive) {
            throw new Error('Google Drive non connecté : impossible de supprimer les copies Drive du candidat');
        }

        let deleted = 0;
        for (const fileId of ids) {
            try {
                await drive.deleteFile(fileId);
                deleted++;
            } catch (error) {
                if (!isDriveNotFound(error)) throw error;
            }
        }
        return deleted;
    }

    async matchOffers(id: string): Promise<Offer[]> {
        const candidate = await this.repository.findById(id);
        if (!candidate) return [];
        // Mêmes statuts que le matching "offre -> candidats" (OfferService.find) :
        // un candidat en rupture (CANCELLED) doit rester rematchable, sinon sa
        // fiche affiche « aucune offre » alors que la page Matching le propose.
        if (!MATCHABLE_CANDIDATE_STATUSES.includes(candidate.status)) return [];

        const [allOffers, assignedOffers, inactiveIds] = await Promise.all([
            this.offerRepository.listMatchingOffers(),
            this.offerRepository.findWithCandidate(id),
            getModels().NeedsAnalysis.distinct('_id', { $or: [{ is_deleted: true }, { ab_status: 'INACTIVE' }] }),
        ]);

        const inactiveSet = new Set<string>(inactiveIds.map(String));
        // Une offre désactivée dans l'annuaire entreprises (ou rattachée à une AB
        // inactive) n'est plus proposée au candidat, y compris si elle lui avait
        // déjà été assignée.
        const activeAssigned = assignedOffers.filter(
            (offer) => offer.is_active !== false && !inactiveSet.has(String(offer.needs_analysis_id)),
        );

        const matched = allOffers.filter((offer) => this.offerMatchesCandidate(offer, candidate));
        const matchedIds = new Set(matched.map((o) => String(o._id)));

        for (const o of activeAssigned) {
            if (!matchedIds.has(String(o._id))) {
                matched.push(o);
            }
        }

        return matched;
    }

    private offerMatchesCandidate(offer: Offer, candidate: Candidate): boolean {
        const identity = candidate.identity;
        const offerTps = offerTpCodes(offer);
        // Les fiches legacy portent encore « SA » : normaliser avant comparaison.
        // Certaines fiches n'ont que l'ancien champ scalaire `tp_type` (nettoyage
        // des documents hérités encore en cours) : sans ce repli, un candidat
        // proposé par la page Matching n'avait aucune offre correspondante.
        const legacyTpType = (candidate as unknown as { tp_type?: string | null }).tp_type;
        const candidateTps = (candidate.tp_types?.length ? candidate.tp_types : legacyTpType ? [legacyTpType] : []).map(
            normalizeTpCode,
        );
        if (offerTps.length && !offerTps.some((tp) => candidateTps.includes(tp))) return false;
        if (offer.criteria?.driving_license && !identity?.driving_license_b) return false;
        if (offer.criteria?.has_vehicle && !identity?.has_vehicle) return false;

        // Âge : chaque borne s'applique seule (le formulaire AB permet de ne saisir
        // que l'âge minimum ou maximum). Une offre avec tranche d'âge exclut les
        // fiches dont l'âge est inconnu, comme le filtre Mongo du matching RH.
        const ageMin = offer.criteria?.age_min ?? null;
        const ageMax = offer.criteria?.age_max ?? null;
        if (ageMin != null || ageMax != null) {
            const candidateAge = computeAge(identity?.date_of_birth) ?? identity?.age;
            if (candidateAge == null) return false;
            if (ageMin != null && candidateAge < ageMin) return false;
            if (ageMax != null && candidateAge > ageMax) return false;
        }

        // Le candidat ne voit proposées que les offres d'un secteur qu'il a
        // effectivement coché. Un secteur d'offre purement libre (hors
        // référentiel) est ignoré faute de pouvoir être comparé.
        const offerSectorFilter = activitySectorFilter(offer.company_infos?.activities);
        if (!candidateWantsOfferSector(candidate.desired_sectors, offerSectorFilter.keys)) return false;

        const offerZoneSet = offerZones(offer);
        const offerCommunes = offer.localisation ?? [];
        const hasGeoConstraint = offerZoneSet.size > 0 || offerCommunes.length > 0;
        if (hasGeoConstraint) {
            const mobility = (candidate.job_info?.geographic_mobility ?? []) as string[];
            const hasMutualCommune = offerCommunes.length > 0 && offerCommunes.some((c) => mobility.includes(c));
            if (hasMutualCommune) return true;
            const cZones = candidateZones(candidate as any);
            for (const z of offerZoneSet) {
                if (cZones.has(z)) return true;
            }
            return false;
        }

        return true;
    }
}
