import { AlternantRepository } from '../repositories/mongo/AlternantRepository';
import { AlternantSequenceRepository } from '../repositories/mongo/AlternantSequenceRepository';
import { AlternantDocumentTemplateRepository } from '../repositories/mongo/AlternantDocumentTemplateRepository';
import { RuptureRepository } from '../repositories/mongo/RuptureRepository';
import { FilizReferenceRepository } from '../repositories/mongo/FilizReferenceRepository';
import { AppSettingsRepository } from '../repositories/mysql/AppSettingsRepository';
import {
    Alternant,
    AlternantArchiveReason,
    AlternantCompany,
    AlternantSequence,
    AlternantSequenceContacts,
    AlternantSequenceDocument,
    AlternantSequenceStatus,
    AlternantSequenceType,
} from '../types/alternant.types';
import { sanitizeMailHtml } from './sanitizeMailHtml';
import { logger } from '../external/logger';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Clé app_settings : les SA existant avant #888 ont déjà reçu un `type` explicite. */
export const ALTERNANT_SEQUENCE_TYPES_BACKFILLED_KEY = 'alternant_sequence_types_backfilled_v1';

export interface SaDate {
    date: Date;
    type: AlternantSequenceType;
}

/**
 * Planning automatique des séquences d'accompagnement :
 * - prise de contact à J+15 (entrée en entreprise),
 * - fin de période d'essai à 10 semaines (70 jours),
 * - puis tous les 4 mois jusqu'à la date de fin en entreprise (incluse).
 * Sans date de fin, on génère les 3 premières (J+15, 10 semaines, +4 mois).
 * Chaque date est tagguée de son `type` (#888) dès ici : un contrat court peut
 * ne produire aucune J15/J10W (coupées par `within()`), donc le type ne peut
 * pas être redéduit après coup par position dans le tableau.
 */
export function buildSaDates(startDate: Date, endDate?: Date | null): SaDate[] {
    const start = new Date(startDate);
    start.setHours(12, 0, 0, 0);
    const end = endDate ? new Date(endDate) : null;
    if (end) end.setHours(23, 59, 59, 999);
    const within = (d: Date): boolean => !end || d.getTime() <= end.getTime();
    const dates: SaDate[] = [];
    const milestones: [Date, AlternantSequenceType][] = [
        [new Date(start.getTime() + 15 * DAY_MS), AlternantSequenceType.J15],
        [new Date(start.getTime() + 70 * DAY_MS), AlternantSequenceType.J10W],
    ];
    for (const [candidate, type] of milestones) {
        if (within(candidate)) dates.push({ date: candidate, type });
    }
    let cursor = new Date(start.getTime() + 70 * DAY_MS);
    for (;;) {
        cursor = new Date(cursor);
        cursor.setMonth(cursor.getMonth() + 4);
        if (end) {
            if (!within(cursor)) break;
            // Évite un doublon quand la fin tombe exactement sur une échéance.
            if (dates.some((d) => d.date.getTime() === cursor.getTime())) break;
            dates.push({ date: new Date(cursor), type: AlternantSequenceType.PERIODIQUE });
        } else {
            if (dates.length >= 3) break;
            dates.push({ date: new Date(cursor), type: AlternantSequenceType.PERIODIQUE });
        }
        // Garde-fou : jamais plus de 25 échéances auto.
        if (dates.length >= 25) break;
    }
    return dates;
}

/**
 * Heuristique de rattrapage pour les SA créées avant #888 (`type` absent en
 * base) : reproduit l'ancienne déduction par position, utilisée au mapper
 * (lecture défensive) et au backfill one-shot (écriture, cf. `AlternantService.backfillLegacySequenceTypes`).
 */
export function inferLegacyType(seq: {
    type?: AlternantSequenceType;
    numero: number;
    auto_generated: boolean;
}): AlternantSequenceType {
    if (seq.type) return seq.type;
    if (seq.auto_generated && seq.numero === 1) return AlternantSequenceType.J15;
    if (seq.auto_generated && seq.numero === 2) return AlternantSequenceType.J10W;
    return AlternantSequenceType.PERIODIQUE;
}

export interface CreateAlternantInput {
    firstName: string;
    lastName: string;
    session: string;
    /** Assigne le jeune à une Session existante (le libellé suit le nom). */
    sessionId?: string | null;
    email?: string | null;
    phone?: string | null;
    candidateId?: string | null;
    company: CompanyInput;
    linkedAlternantIds?: string[];
}

export interface UpdateAlternantInput {
    firstName?: string;
    lastName?: string;
    session?: string;
    /** `null` = désassigner (garde le libellé), chaîne vide ignorée. */
    sessionId?: string | null;
    email?: string | null;
    phone?: string | null;
    candidateId?: string | null;
}

export interface CompanyInput {
    name?: string | null;
    address?: string | null;
    mentorName?: string | null;
    mentorEmail?: string | null;
    siret?: string | null;
    opco?: string | null;
    contactEmail?: string | null;
    contactPhone?: string | null;
    startDate: string;
    endDate?: string | null;
}

function toCompanySnake(input: CompanyInput): AlternantCompany {
    return {
        name: input.name?.trim() || null,
        address: input.address?.trim() || null,
        mentor_name: input.mentorName?.trim() || null,
        mentor_email: input.mentorEmail?.trim() || null,
        siret: input.siret?.trim() || null,
        opco: input.opco?.trim() || null,
        contact_email: input.contactEmail?.trim() || null,
        contact_phone: input.contactPhone?.trim() || null,
        start_date: new Date(input.startDate),
        end_date: input.endDate ? new Date(input.endDate) : null,
    };
}

function requireNonBlank(value: string | undefined, field: string): string {
    const trimmed = value?.trim() ?? '';
    if (!trimmed) throw new Error(`${field} est obligatoire`);
    return trimmed;
}

function requireValidDate(iso: string | undefined, field: string): Date {
    if (!iso) throw new Error(`${field} est obligatoire`);
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) throw new Error(`${field} invalide`);
    return d;
}

export class AlternantService {
    private alternants = new AlternantRepository();
    private sequences = new AlternantSequenceRepository();
    private documentTemplates = new AlternantDocumentTemplateRepository();
    private ruptures = new RuptureRepository();
    private filizReference = new FilizReferenceRepository();

    async findAll(search?: string, includeArchived = false): Promise<Alternant[]> {
        return this.alternants.findAll(search, includeArchived);
    }

    async count(search?: string, includeArchived = false): Promise<number> {
        return this.alternants.count(search, includeArchived);
    }

    async findById(id: string): Promise<Alternant | null> {
        return this.alternants.findById(id);
    }

    async findByEmail(email: string): Promise<Alternant | null> {
        return this.alternants.findByEmail(email);
    }

    async findSequences(alternantId: string): Promise<AlternantSequence[]> {
        return this.sequences.findByAlternantId(alternantId);
    }

    async findSequenceById(id: string): Promise<AlternantSequence | null> {
        return this.sequences.findById(id);
    }

    async findByIds(ids: string[]): Promise<Alternant[]> {
        return this.alternants.findByIds(ids);
    }

    async findSequencesByAlternantIds(alternantIds: string[]): Promise<AlternantSequence[]> {
        return this.sequences.findByAlternantIds(alternantIds);
    }

    async findPendingSequences(from: Date | null, to: Date | null): Promise<AlternantSequence[]> {
        return this.sequences.findPendingInRange(from, to);
    }

    async findBySessionId(sessionId: string, includeArchived = false): Promise<Alternant[]> {
        return this.alternants.findBySessionId(sessionId, includeArchived);
    }

    async findByFilizClassId(classId: string, includeArchived = false): Promise<Alternant[]> {
        return this.alternants.findByFilizClassId(classId, includeArchived);
    }

    async create(input: CreateAlternantInput): Promise<Alternant> {
        const firstName = requireNonBlank(input.firstName, 'Le prénom');
        const lastName = requireNonBlank(input.lastName, 'Le nom');
        // Si une Session est choisie, le libellé suit son nom (prioritaire).
        let sessionId: string | null = null;
        let session = input.session?.trim() ?? '';
        if (input.sessionId?.trim()) {
            const linked = await this.filizReference.findClassById(input.sessionId.trim());
            if (!linked) throw new Error('Session introuvable');
            sessionId = linked._id;
            session = linked.name;
        }
        session = requireNonBlank(session, 'La session');
        const startDate = requireValidDate(input.company?.startDate, "La date d'entrée en entreprise");
        const endDate = input.company?.endDate ? requireValidDate(input.company.endDate, 'La date de fin') : null;
        if (endDate && endDate.getTime() < startDate.getTime()) {
            throw new Error("La date de fin doit être postérieure à la date d'entrée");
        }

        const linkedIds = [...new Set(input.linkedAlternantIds ?? [])];
        if (linkedIds.length > 0) {
            const existing = await this.alternants.findByIds(linkedIds);
            if (existing.length !== linkedIds.length) throw new Error('Alternant lié introuvable');
        }

        const email = input.email?.trim() || null;
        if (email) {
            const duplicate = await this.alternants.findByEmail(email);
            if (duplicate) throw new Error('Un alternant existe déjà avec cet email');
        }

        const created = await this.alternants.create({
            first_name: firstName,
            last_name: lastName,
            session,
            session_id: sessionId,
            email,
            phone: input.phone?.trim() || null,
            candidate_id: input.candidateId ?? null,
            company: toCompanySnake({ ...input.company, startDate: startDate.toISOString() }),
            linked_alternant_ids: linkedIds,
        });

        // Liaison symétrique : chaque jeune lié pointe vers le nouveau.
        for (const linkedId of linkedIds) {
            const other = await this.alternants.findById(linkedId);
            if (other && !other.linked_alternant_ids.includes(created._id)) {
                await this.alternants.update(linkedId, {
                    linked_alternant_ids: [...other.linked_alternant_ids, created._id],
                });
            }
        }

        await this.generateAutoSequences(created._id, startDate, endDate);
        logger.info({ alternantId: created._id }, 'Alternant créé');
        return (await this.alternants.findById(created._id)) ?? created;
    }

    async update(id: string, input: UpdateAlternantInput): Promise<Alternant | null> {
        const patch: Record<string, unknown> = {};
        if (input.firstName !== undefined) patch.first_name = requireNonBlank(input.firstName, 'Le prénom');
        if (input.lastName !== undefined) patch.last_name = requireNonBlank(input.lastName, 'Le nom');
        if (input.sessionId !== undefined) {
            if (input.sessionId === null) {
                patch.session_id = null;
            } else if (input.sessionId.trim()) {
                const linked = await this.filizReference.findClassById(input.sessionId.trim());
                if (!linked) throw new Error('Session introuvable');
                patch.session_id = linked._id;
                patch.session = linked.name;
            }
        }
        if (input.session !== undefined && patch.session === undefined) {
            patch.session = requireNonBlank(input.session, 'La session');
        }
        if (input.email !== undefined) {
            const nextEmail = input.email?.trim() || null;
            if (nextEmail) {
                const duplicate = await this.alternants.findByEmail(nextEmail);
                if (duplicate && duplicate._id !== id) throw new Error('Un alternant existe déjà avec cet email');
            }
            patch.email = nextEmail;
        }
        if (input.phone !== undefined) patch.phone = input.phone?.trim() || null;
        if (input.candidateId !== undefined) patch.candidate_id = input.candidateId ?? null;
        return this.alternants.update(id, patch);
    }

    async delete(id: string): Promise<boolean> {
        const existing = await this.alternants.findById(id);
        if (!existing) return false;
        await this.sequences.deleteByAlternantId(id);
        await this.ruptures.deleteByAlternantId(id);
        // Retire le jeune des listes de suivi commun des autres.
        const linked = await this.alternants.findByIds(existing.linked_alternant_ids);
        for (const other of linked) {
            await this.alternants.update(other._id, {
                linked_alternant_ids: other.linked_alternant_ids.filter((x) => x !== id),
            });
        }
        return this.alternants.delete(id);
    }

    /** Changement d'entreprise : remplace les infos + régénère les SA à venir. */
    async changeCompany(id: string, input: CompanyInput): Promise<Alternant | null> {
        const existing = await this.alternants.findById(id);
        if (!existing) return null;
        const startDate = requireValidDate(input.startDate, "La date d'entrée en entreprise");
        const endDate = input.endDate ? requireValidDate(input.endDate, 'La date de fin') : null;
        if (endDate && endDate.getTime() < startDate.getTime()) {
            throw new Error("La date de fin doit être postérieure à la date d'entrée");
        }
        const updated = await this.alternants.setCompany(id, toCompanySnake(input));
        await this.sequences.deleteAutoPending(id);
        await this.generateAutoSequences(id, startDate, endDate);
        logger.info({ alternantId: id }, 'Entreprise alternant modifiée');
        return updated ? ((await this.alternants.findById(id)) ?? updated) : null;
    }

    /**
     * Le jeune n'a plus d'entreprise : infos entreprise + toutes ses SA
     * supprimées (spéc : séquences d'accompagnement supprimées automatiquement).
     */
    async removeCompany(id: string): Promise<Alternant | null> {
        const existing = await this.alternants.findById(id);
        if (!existing) return null;
        await this.sequences.deleteByAlternantId(id);
        const updated = await this.alternants.setCompany(id, null);
        logger.info({ alternantId: id }, 'Entreprise alternant retirée');
        return updated;
    }

    async linkAlternant(id: string, otherId: string): Promise<Alternant | null> {
        if (id === otherId) throw new Error('Un alternant ne peut pas être lié à lui-même');
        const [current, other] = await Promise.all([this.alternants.findById(id), this.alternants.findById(otherId)]);
        if (!current || !other) throw new Error('Alternant introuvable');
        if (!current.linked_alternant_ids.includes(otherId)) {
            await this.alternants.update(id, { linked_alternant_ids: [...current.linked_alternant_ids, otherId] });
        }
        if (!other.linked_alternant_ids.includes(id)) {
            await this.alternants.update(otherId, { linked_alternant_ids: [...other.linked_alternant_ids, id] });
        }
        return this.alternants.findById(id);
    }

    async unlinkAlternant(id: string, otherId: string): Promise<Alternant | null> {
        const [current, other] = await Promise.all([this.alternants.findById(id), this.alternants.findById(otherId)]);
        if (!current) throw new Error('Alternant introuvable');
        await this.alternants.update(id, {
            linked_alternant_ids: current.linked_alternant_ids.filter((x) => x !== otherId),
        });
        if (other) {
            await this.alternants.update(otherId, {
                linked_alternant_ids: other.linked_alternant_ids.filter((x) => x !== id),
            });
        }
        return this.alternants.findById(id);
    }

    /**
     * Archive un alternant et toutes ses SA, en conservant la raison
     * (rupture « quitte la formation » ou fin de formation). Les SA archivées
     * n'alimentent plus le dashboard ni les compteurs.
     */
    async archive(id: string, reason: AlternantArchiveReason = 'rupture'): Promise<Alternant | null> {
        const existing = await this.alternants.findById(id);
        if (!existing) return null;
        const now = new Date();
        await this.sequences.setArchivedByAlternantId(id, now);
        const updated = await this.alternants.setArchived(id, now, reason);
        logger.info({ alternantId: id, reason }, 'Alternant archivé');
        return updated;
    }

    /** Désarchive un alternant et toutes ses SA. */
    async unarchive(id: string): Promise<Alternant | null> {
        const existing = await this.alternants.findById(id);
        if (!existing) return null;
        await this.sequences.setArchivedByAlternantId(id, null);
        const updated = await this.alternants.setArchived(id, null);
        logger.info({ alternantId: id }, 'Alternant désarchivé');
        return updated;
    }

    async createManualSequence(
        alternantId: string,
        prevueLe: string,
        type: AlternantSequenceType = AlternantSequenceType.PERIODIQUE,
    ): Promise<AlternantSequence> {
        const existing = await this.alternants.findById(alternantId);
        if (!existing) throw new Error('Alternant introuvable');
        // J15/J10W restent des jalons exclusivement auto-générés (#888) — une SA
        // créée à la main est un suivi périodique classique, ou la SA finale
        // avant l'examen (#960, jamais auto-générée faute de date d'examen suivie).
        if (type === AlternantSequenceType.J15 || type === AlternantSequenceType.J10W) {
            throw new Error('J15 et J10W sont des jalons auto-générés, pas créables à la main');
        }
        const date = requireValidDate(prevueLe, 'La date de réalisation');
        const numero = await this.sequences.nextNumero(alternantId);
        return this.sequences.create({
            alternant_id: alternantId,
            numero,
            type,
            prevue_le: date,
            status: AlternantSequenceStatus.PENDING,
            contacts: { mentor: false, alternant: false, formateur: false },
            auto_generated: false,
            document: null,
        });
    }

    async updateSequenceContacts(
        sequenceId: string,
        contacts: Partial<AlternantSequenceContacts>,
    ): Promise<AlternantSequence | null> {
        const seq = await this.sequences.findById(sequenceId);
        if (!seq) return null;
        const merged: AlternantSequenceContacts = {
            mentor: contacts.mentor ?? seq.contacts.mentor,
            alternant: contacts.alternant ?? seq.contacts.alternant,
            formateur: contacts.formateur ?? seq.contacts.formateur,
        };
        const patch: Record<string, unknown> = { contacts: merged };
        // Décocher un contact d'une SA réalisée la repasse en attente (la
        // validation 3/3 + date est à refaire). Cocher les 3 ne valide PAS :
        // la SA ne devient réalisée que via `completeSequence` (date + Valider).
        const doneCount = [merged.mentor, merged.alternant, merged.formateur].filter(Boolean).length;
        if (seq.status === AlternantSequenceStatus.DONE && doneCount < 3) {
            patch.status = AlternantSequenceStatus.PENDING;
            patch.realisee_le = null;
        }
        return this.sequences.update(sequenceId, patch);
    }

    /**
     * Valide une SA comme réalisée : exige les 3 contacts + une date de
     * réalisation. Les SA auto-générées suivantes encore en attente sont
     * reprogrammées à partir de cette date (même décalage que l'écart entre
     * la date prévue et la date de réalisation).
     */
    async completeSequence(sequenceId: string, realiseeLe: string): Promise<AlternantSequence | null> {
        const seq = await this.sequences.findById(sequenceId);
        if (!seq) return null;
        const doneCount = [seq.contacts.mentor, seq.contacts.alternant, seq.contacts.formateur].filter(Boolean).length;
        if (doneCount < 3) throw new Error('Les 3 contacts doivent être effectués avant de valider la séquence');
        const date = requireValidDate(realiseeLe, 'La date de réalisation');
        const deltaMs = date.getTime() - new Date(seq.prevue_le).getTime();
        await this.sequences.shiftLaterPending(seq.alternant_id, seq.numero, deltaMs);
        return this.sequences.update(sequenceId, { status: AlternantSequenceStatus.DONE, realisee_le: date });
    }

    async markSequence(sequenceId: string, status: AlternantSequenceStatus): Promise<AlternantSequence | null> {
        if (!Object.values(AlternantSequenceStatus).includes(status)) throw new Error('Statut invalide');
        return this.sequences.update(sequenceId, { status });
    }

    async deleteSequence(sequenceId: string): Promise<boolean> {
        return this.sequences.delete(sequenceId);
    }

    /**
     * Replanifie une SA en attente : déplace sa date prévue et décale d'autant
     * les SA auto-générées suivantes encore en attente (même logique que la
     * validation, pour garder le planning cohérent). Utilisé par l'édition
     * depuis la liste Peda comme par la resynchronisation Google Calendar.
     */
    async rescheduleSequence(sequenceId: string, prevueLe: string): Promise<AlternantSequence | null> {
        const seq = await this.sequences.findById(sequenceId);
        if (!seq) return null;
        if (seq.status === AlternantSequenceStatus.DONE) {
            throw new Error('Une SA réalisée ne peut plus être replanifiée');
        }
        const date = requireValidDate(prevueLe, 'La date prévue');
        const deltaMs = date.getTime() - new Date(seq.prevue_le).getTime();
        await this.sequences.shiftLaterPending(seq.alternant_id, seq.numero, deltaMs);
        return this.sequences.update(sequenceId, { prevue_le: date });
    }

    private async generateAutoSequences(alternantId: string, start: Date, end: Date | null): Promise<void> {
        const dates = buildSaDates(start, end);
        for (const { date, type } of dates) {
            const numero = await this.sequences.nextNumero(alternantId);
            await this.sequences.create({
                alternant_id: alternantId,
                numero,
                type,
                prevue_le: date,
                status: AlternantSequenceStatus.PENDING,
                contacts: { mentor: false, alternant: false, formateur: false },
                auto_generated: true,
                document: null,
            });
        }
    }

    /**
     * Résout le document d'une SA (#888) : si un contenu a déjà été sauvegardé,
     * le renvoie tel quel (snapshot figé, jamais réécrit par un modèle modifié
     * depuis) ; sinon résout le modèle applicable (système pour J15/J10W, celui
     * choisi sur la Session pour le périodique) et renvoie son contenu comme
     * point de départ. Les champs d'en-tête (nom, session, maître d'apprentissage,
     * dates) sont toujours lus en direct — jamais stockés sur la SA.
     */
    async resolveSequenceDocument(sequenceId: string): Promise<ResolvedSequenceDocument> {
        const seq = await this.sequences.findById(sequenceId);
        if (!seq) throw new Error('Séquence introuvable');
        const alternant = await this.alternants.findById(seq.alternant_id);
        if (!alternant) throw new Error('Alternant introuvable');

        const header: ResolvedSequenceDocumentHeader = {
            alternantFullName: `${alternant.first_name} ${alternant.last_name}`.trim(),
            session: alternant.session ?? null,
            companyName: alternant.company?.name ?? null,
            mentorName: alternant.company?.mentor_name ?? null,
            companyStartDate: alternant.company?.start_date ?? null,
            companyEndDate: alternant.company?.end_date ?? null,
        };

        // Résolu systématiquement (même si un snapshot existe déjà) : sert de
        // base à "Réinitialiser au modèle vierge" côté front sans dupliquer
        // cette logique de résolution J15/J10W.
        // Les SA périodiques n'ont plus de modèle : il était choisi sur la Session, et les
        // sessions sont désormais des promotions Filiz en lecture seule (#1015/#1024). Elles
        // démarrent donc sur un document vierge, jusqu'à ce qu'un autre rattachement soit décidé.
        const type = inferLegacyType(seq);
        const resolvedTemplate =
            type === AlternantSequenceType.PERIODIQUE ? null : await this.documentTemplates.findSystemTemplate(type);
        const template: ResolvedSequenceDocumentParts | null = resolvedTemplate
            ? {
                  maitreApprentissage: resolvedTemplate.maitre_apprentissage,
                  alternant: resolvedTemplate.alternant,
                  formateur: resolvedTemplate.formateur,
              }
            : null;

        if (seq.document) {
            return {
                sequenceId,
                header,
                maitreApprentissage: seq.document.maitre_apprentissage,
                alternant: seq.document.alternant,
                formateur: seq.document.formateur,
                signatureMaitreApprentissage: seq.document.signature_maitre_apprentissage,
                signatureAlternant: seq.document.signature_alternant,
                signatureFormateur: seq.document.signature_formateur,
                isSnapshotted: true,
                template,
            };
        }

        return {
            sequenceId,
            header,
            maitreApprentissage: template?.maitreApprentissage ?? null,
            alternant: template?.alternant ?? null,
            formateur: template?.formateur ?? null,
            signatureMaitreApprentissage: null,
            signatureAlternant: null,
            signatureFormateur: null,
            isSnapshotted: false,
            template,
        };
    }

    /**
     * Sauvegarde les 3 parties (texte + signature) d'une SA ensemble (snapshot
     * atomique, #888) — pas de sauvegarde partie par partie, pour éviter un état
     * ambigu où une seule partie serait figée pendant que les autres restent
     * liées au modèle. Signatures : images informelles (PNG data-URL), aucune
     * valeur légale recherchée — juste une vérification de format légère.
     */
    async saveSequenceDocument(
        sequenceId: string,
        input: {
            maitreApprentissage: string;
            alternant: string;
            formateur: string;
            signatureMaitreApprentissage?: string | null;
            signatureAlternant?: string | null;
            signatureFormateur?: string | null;
        },
    ): Promise<ResolvedSequenceDocument> {
        const seq = await this.sequences.findById(sequenceId);
        if (!seq) throw new Error('Séquence introuvable');
        const cleanSignature = (s: string | null | undefined): string | null =>
            s && s.startsWith('data:image') ? s : null;
        const document: AlternantSequenceDocument = {
            maitre_apprentissage: sanitizeMailHtml(input.maitreApprentissage ?? ''),
            alternant: sanitizeMailHtml(input.alternant ?? ''),
            formateur: sanitizeMailHtml(input.formateur ?? ''),
            signature_maitre_apprentissage: cleanSignature(input.signatureMaitreApprentissage),
            signature_alternant: cleanSignature(input.signatureAlternant),
            signature_formateur: cleanSignature(input.signatureFormateur),
        };
        await this.sequences.update(sequenceId, { document });
        return this.resolveSequenceDocument(sequenceId);
    }

    /**
     * Rattrapage one-shot (#888) : écrit un `type` explicite sur les SA créées
     * avant ce champ, avec la même heuristique positionnelle que l'ancien
     * comportement (`inferLegacyType`). Idempotent via flag app_settings.
     */
    async backfillLegacySequenceTypes(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(ALTERNANT_SEQUENCE_TYPES_BACKFILLED_KEY)) return;

        const updates: { filter: Record<string, unknown>; type: AlternantSequenceType }[] = [
            { filter: { type: { $exists: false }, auto_generated: true, numero: 1 }, type: AlternantSequenceType.J15 },
            { filter: { type: { $exists: false }, auto_generated: true, numero: 2 }, type: AlternantSequenceType.J10W },
            {
                filter: {
                    type: { $exists: false },
                    $or: [{ auto_generated: false }, { numero: { $gte: 3 } }],
                },
                type: AlternantSequenceType.PERIODIQUE,
            },
        ];
        let total = 0;
        for (const { filter, type } of updates) {
            total += await this.sequences.updateManyType(filter, type);
        }
        logger.info({ total }, 'alternant-sequences: backfill des types legacy effectué');
        await settings.set(ALTERNANT_SEQUENCE_TYPES_BACKFILLED_KEY, '1');
    }
}

export interface ResolvedSequenceDocumentHeader {
    alternantFullName: string;
    session: string | null;
    companyName: string | null;
    mentorName: string | null;
    companyStartDate: Date | string | null;
    companyEndDate: Date | string | null;
}

export interface ResolvedSequenceDocumentParts {
    maitreApprentissage: string | null;
    alternant: string | null;
    formateur: string | null;
}

export interface ResolvedSequenceDocument {
    sequenceId: string;
    header: ResolvedSequenceDocumentHeader;
    maitreApprentissage: string | null;
    alternant: string | null;
    formateur: string | null;
    signatureMaitreApprentissage: string | null;
    signatureAlternant: string | null;
    signatureFormateur: string | null;
    /** `true` si le contenu vient d'un snapshot déjà sauvegardé, `false` si c'est encore le modèle résolu. */
    isSnapshotted: boolean;
    /** Contenu brut du modèle résolu (J15/J10W système ou périodique de la Session), indépendant
     *  du snapshot déjà sauvegardé — sert au bouton "Réinitialiser au modèle vierge" côté front. */
    template: ResolvedSequenceDocumentParts | null;
}
