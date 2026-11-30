import { randomUUID } from 'crypto';
import { gzipSync, gunzipSync } from 'zlib';
import { getModels } from '../db/mongo/tenant';
import {
    MailTemplate,
    MailTemplateScope,
    MailTemplateAttachment,
    PedaLevel,
    MailTemplateKind,
} from '../types/mailTemplate.types';
import { PEDA_DEFAULT_TEMPLATES } from './pedaDefaultTemplates';
import { AB_SIGNATURE_SUBJECT, AB_SIGNATURE_BODY } from './abSignatureTemplate';
import { AB_RELANCE_SUBJECT, AB_RELANCE_BODY } from './abRelanceTemplate';
import { CV_IMPORT_SUBJECT, CV_IMPORT_BODY } from './cvImportDefaultTemplate';
import { PROPOSITION_CANDIDAT_SUBJECT, PROPOSITION_CANDIDAT_BODY } from './propositionCandidatsTemplate';
import { INTERVIEW_INVITATION_SUBJECT, INTERVIEW_INVITATION_BODY } from './interviewInvitationTemplate';
import { TEST_FAILURE_REDIRECTION_SUBJECT, TEST_FAILURE_REDIRECTION_BODY } from './testFailureRedirectionTemplate';
import { EXTERNAL_LINK_SUBJECT, EXTERNAL_LINK_BODY } from './externalLinkDefaultTemplate';
import { AppSettingsRepository } from '../repositories/mysql/AppSettingsRepository';
import { logger } from '../external/logger';
import { sanitizeMailHtml } from './sanitizeMailHtml';
import { UserService } from './UserService';
import { GoogleDriveService } from '../external/google/drive.service';
import { GoogleTokens } from '../external/google/types';
import { env } from '../config/env';

export class GoogleNotConnectedError extends Error {}
export class TemplateNotFoundError extends Error {}
/** L'identifiant de pièce jointe ne correspond à aucune PJ du modèle. */
export class AttachmentNotFoundError extends Error {}
/** Le modèle a atteint le nombre maximal de pièces jointes. */
export class TooManyAttachmentsError extends Error {
    constructor(public readonly max: number) {
        super(`Trop de pièces jointes (max ${max})`);
    }
}
/** Un seul modèle peut porter un niveau de relance donné. */
export class DuplicatePedaLevelError extends Error {}
/** Un modèle système (kind) ne peut pas être supprimé. */
export class SystemTemplateError extends Error {}

/**
 * Les modèles RH sont communs à tous les RH/responsables : ils sont stockés
 * sous un propriétaire partagé unique. (Le scope commercial reste par-user.)
 * La signature, elle, reste propre à chaque compte.
 */
export const SHARED_RH_USER_ID = 0;

/** Même principe pour les Pedas : modèles communs, propriétaire partagé dédié. */
export const SHARED_PEDA_USER_ID = -1;

/**
 * Modèles « système » du scope commercial (ex. mail d'invitation à signer l'AB) :
 * partagés par tous les commerciaux, stockés sous ce propriétaire dédié. Les modèles
 * commerciaux ordinaires restent, eux, privés à chaque user.
 */
export const SHARED_COMMERCIAL_USER_ID = -2;

/** Clé app_settings : les modèles Peda par défaut ont déjà été semés une fois. */
export const PEDA_TEMPLATES_SEEDED_KEY = 'peda_templates_seeded';

/** Clé app_settings : le modèle système « AB à signer » a déjà été semé une fois. */
export const AB_SIGNATURE_SEEDED_KEY = 'ab_signature_template_seeded';

/** Clé app_settings : le modèle système « Relance AB à signer » a déjà été semé une fois. */
export const AB_RELANCE_SEEDED_KEY = 'ab_relance_template_seeded';

/** Clé app_settings : le modèle « Import CV » par défaut a déjà été semé une fois. */
export const CV_IMPORT_SEEDED_KEY = 'cv_import_template_seeded';

/** Clé app_settings : le modèle « Import CV » a été rafraîchi (bouton, sans code). */
export const CV_IMPORT_TEMPLATE_V2_KEY = 'cv_import_template_v2';

/** Clé app_settings : le modèle « Invitation sélection candidats » a déjà été semé une fois. */
export const PROPOSITION_CANDIDAT_SEEDED_KEY = 'proposition_candidat_template_seeded';

/** Clé app_settings : le modèle « Invitation entretien » a déjà été semé une fois. */
export const INTERVIEW_INVITATION_SEEDED_KEY = 'interview_invitation_template_seeded';

/** Clé app_settings : le modèle « Redirection test non réussi » a déjà été semé une fois. */
export const TEST_FAILURE_REDIRECTION_SEEDED_KEY = 'test_failure_redirection_template_seeded';

/** Clé app_settings : les modèles « sans code » (matching + entretien) ont été rafraîchis. */
export const NO_CODE_RH_TEMPLATES_V2_KEY = 'mails_no_code_rh_templates_v2';

export const EXTERNAL_LINK_SEEDED_KEY = 'external_link_template_seeded';

/** Forme renvoyée au front : pas de _id Mongo brut, pas de contenu de PJ (juste les métadonnées). */
export interface MailTemplateAttachmentDTO {
    id: string;
    filename: string;
    contentType: string;
}

export interface MailTemplateDTO {
    id: string;
    name: string;
    subject: string;
    body: string;
    /** Niveau de relance (scope `peda` uniquement) ; null sinon. */
    pedaLevel: PedaLevel | null;
    /** Modèle système non supprimable (ex. `ab_signature`) ; null pour les modèles utilisateur. */
    kind: MailTemplateKind | null;
    /** Couleur de cadre hex appliquée à l'envoi ; null = classique (pas d'enveloppe). */
    theme: string | null;
    /** Pièces jointes (métadonnées seulement ; le contenu reste sur Drive). */
    attachments: MailTemplateAttachmentDTO[];
}

/** Nombre maximal de pièces jointes par modèle. */
export const MAX_TEMPLATE_ATTACHMENTS = 10;

/** Données modifiables d'un modèle. `pedaLevel` n'est retenu que pour le scope `peda`. */
export interface MailTemplateInput {
    name: string;
    subject: string;
    body: string;
    pedaLevel?: PedaLevel | null;
    theme?: string | null;
}

function toDTO(t: MailTemplate): MailTemplateDTO {
    return {
        id: t._id,
        name: t.name,
        subject: t.subject,
        body: t.body,
        pedaLevel: t.peda_level ?? null,
        kind: t.kind ?? null,
        theme: t.theme ?? null,
        attachments: (t.attachments ?? []).map((a) => ({
            id: a.id,
            filename: a.filename,
            contentType: a.contentType,
        })),
    };
}

export class MailTemplateService {
    private userService = new UserService();

    // ── Drive ────────────────────────────────────────────────────────────
    private async driveForUser(userId: number): Promise<GoogleDriveService> {
        const user = await this.userService.findById(userId);
        if (!user || !user.oauthToken) throw new GoogleNotConnectedError('Google Drive non connecté');
        return GoogleDriveService.fromTokens(
            { access_token: user.oauthToken, refresh_token: user.refreshToken ?? undefined },
            (refreshed: GoogleTokens) =>
                this.userService.updateGoogleTokens(
                    userId,
                    refreshed.access_token ?? null,
                    refreshed.refresh_token ?? null,
                ),
        );
    }

    // Propriétaire de stockage : partagé pour les scopes RH et Peda, sinon le user lui-même.
    private ownerFor(userId: number, scope: MailTemplateScope): number {
        if (scope === 'rh') return SHARED_RH_USER_ID;
        if (scope === 'peda') return SHARED_PEDA_USER_ID;
        return userId;
    }

    // Accès à un modèle : les modèles RH/Peda et les modèles système (kind) sont
    // communs à tous ; les modèles commerciaux ordinaires restent privés.
    private canAccess(
        doc: { scope: string; user_id: number; kind?: MailTemplateKind | null },
        userId: number,
    ): boolean {
        return doc.scope === 'rh' || doc.scope === 'peda' || !!doc.kind || doc.user_id === userId;
    }

    // ── Modèles (CRUD) ───────────────────────────────────────────────────
    async list(userId: number, scope: MailTemplateScope): Promise<MailTemplateDTO[]> {
        // Scope commercial : modèles privés du user + modèles système partagés (kind).
        const filter =
            scope === 'commercial'
                ? { scope, $or: [{ user_id: userId }, { kind: { $ne: null } }] }
                : { user_id: this.ownerFor(userId, scope), scope };
        const docs = await getModels().MailTemplate.find(filter).sort({ created_at: 1 }).lean<MailTemplate[]>();
        return docs.map(toDTO);
    }

    /** Modèle système du scope commercial (ex. mail « AB à signer »), ou null s'il n'existe pas. */
    async findCommercialTemplateByKind(kind: MailTemplateKind): Promise<MailTemplateDTO | null> {
        const doc = await getModels().MailTemplate.findOne({ scope: 'commercial', kind }).lean<MailTemplate>();
        return doc ? toDTO(doc) : null;
    }

    /** Modèle système du scope rh (ex. invitation à la sélection de candidats), ou null s'il n'existe pas. */
    async findRhTemplateByKind(kind: MailTemplateKind): Promise<MailTemplateDTO | null> {
        const doc = await getModels().MailTemplate.findOne({ scope: 'rh', kind }).lean<MailTemplate>();
        return doc ? toDTO(doc) : null;
    }

    /** Modèle accessible à un user (toutes scopes), ou null s'il est introuvable / non autorisé. */
    async findById(userId: number, id: string): Promise<MailTemplateDTO | null> {
        const doc = await getModels().MailTemplate.findOne({ _id: id }).lean<MailTemplate>();
        if (!doc || !this.canAccess(doc, userId)) return null;
        return toDTO(doc);
    }

    /** Le niveau n'a de sens que pour le scope `peda` ; il est ignoré ailleurs. */
    private pedaLevelFor(scope: MailTemplateScope, level: PedaLevel | null | undefined): PedaLevel | null {
        return scope === 'peda' ? (level ?? null) : null;
    }

    /** Refuse deux modèles Peda sur le même niveau : la résolution serait ambiguë. */
    private async assertLevelFree(level: PedaLevel | null, exceptId?: string): Promise<void> {
        if (!level) return;
        const filter: Record<string, unknown> = { scope: 'peda', peda_level: level };
        if (exceptId) filter._id = { $ne: exceptId };
        if (await getModels().MailTemplate.exists(filter)) {
            throw new DuplicatePedaLevelError(`Un modèle porte déjà le niveau ${level}`);
        }
    }

    async create(userId: number, scope: MailTemplateScope, data: MailTemplateInput): Promise<MailTemplateDTO> {
        const now = new Date();
        const pedaLevel = this.pedaLevelFor(scope, data.pedaLevel);
        await this.assertLevelFree(pedaLevel);
        const doc = await getModels().MailTemplate.create({
            _id: randomUUID(),
            user_id: this.ownerFor(userId, scope),
            scope,
            name: data.name,
            subject: data.subject,
            body: sanitizeMailHtml(data.body),
            peda_level: pedaLevel,
            theme: data.theme ?? null,
            attachments: [],
            created_at: now,
            updated_at: now,
        });
        return toDTO(doc.toObject() as MailTemplate);
    }

    async update(userId: number, id: string, data: MailTemplateInput): Promise<MailTemplateDTO> {
        const existing = await getModels().MailTemplate.findOne({ _id: id }).lean<MailTemplate>();
        if (!existing || !this.canAccess(existing, userId)) throw new TemplateNotFoundError();
        const pedaLevel = this.pedaLevelFor(existing.scope, data.pedaLevel);
        await this.assertLevelFree(pedaLevel, id);
        const doc = await getModels()
            .MailTemplate.findOneAndUpdate(
                { _id: id },
                {
                    $set: {
                        name: data.name,
                        subject: data.subject,
                        body: sanitizeMailHtml(data.body),
                        peda_level: pedaLevel,
                        theme: data.theme ?? null,
                        updated_at: new Date(),
                    },
                },
                { new: true },
            )
            .lean<MailTemplate>();
        if (!doc) throw new TemplateNotFoundError();
        return toDTO(doc);
    }

    /** Modèle Peda associé à un niveau de relance, ou null s'il n'a pas été défini. */
    async findPedaTemplateByLevel(level: PedaLevel): Promise<MailTemplateDTO | null> {
        const doc = await getModels().MailTemplate.findOne({ scope: 'peda', peda_level: level }).lean<MailTemplate>();
        return doc ? toDTO(doc) : null;
    }

    /**
     * Sème les 4 modèles Peda par défaut (un par niveau) au premier démarrage.
     * Le flag `app_settings` garantit qu'un modèle supprimé volontairement par
     * un Peda ne réapparaît pas au redémarrage suivant.
     */
    async seedPedaDefaults(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(PEDA_TEMPLATES_SEEDED_KEY)) return;

        let created = 0;
        for (const tpl of PEDA_DEFAULT_TEMPLATES) {
            // Un modèle déjà présent sur ce niveau (créé à la main) a la priorité.
            if (await getModels().MailTemplate.exists({ scope: 'peda', peda_level: tpl.pedaLevel })) continue;
            const now = new Date();
            await getModels().MailTemplate.create({
                _id: randomUUID(),
                user_id: SHARED_PEDA_USER_ID,
                scope: 'peda',
                name: tpl.name,
                subject: tpl.subject,
                body: tpl.body,
                peda_level: tpl.pedaLevel,
                attachments: [],
                created_at: now,
                updated_at: now,
            });
            created++;
        }
        await settings.set(PEDA_TEMPLATES_SEEDED_KEY, '1');
        logger.info({ created }, 'peda-templates: modèles par défaut semés');
    }

    /**
     * Sème le modèle système « Analyse du Besoin à signer » (scope commercial,
     * kind `ab_signature`) au premier démarrage. Idempotent via flag app_settings
     * ET vérification d'existence, pour ne pas dupliquer si un modèle a déjà ce kind.
     */
    async seedAbSignatureDefault(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(AB_SIGNATURE_SEEDED_KEY)) return;

        if (!(await getModels().MailTemplate.exists({ scope: 'commercial', kind: 'ab_signature' }))) {
            const now = new Date();
            await getModels().MailTemplate.create({
                _id: randomUUID(),
                user_id: SHARED_COMMERCIAL_USER_ID,
                scope: 'commercial',
                name: 'Analyse du Besoin à signer',
                subject: AB_SIGNATURE_SUBJECT,
                body: AB_SIGNATURE_BODY,
                peda_level: null,
                kind: 'ab_signature',
                attachments: [],
                created_at: now,
                updated_at: now,
            });
            logger.info('ab-signature: modèle système semé');
        }
        await settings.set(AB_SIGNATURE_SEEDED_KEY, '1');
    }

    /**
     * Sème le modèle système « Relance d'Analyse du Besoin à signer » (scope
     * commercial, kind `ab_relance`) au premier démarrage. Idempotent via flag
     * app_settings ET vérification d'existence, pour ne pas dupliquer si un
     * modèle a déjà ce kind.
     */
    async seedAbRelanceDefault(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(AB_RELANCE_SEEDED_KEY)) return;

        if (!(await getModels().MailTemplate.exists({ scope: 'commercial', kind: 'ab_relance' }))) {
            const now = new Date();
            await getModels().MailTemplate.create({
                _id: randomUUID(),
                user_id: SHARED_COMMERCIAL_USER_ID,
                scope: 'commercial',
                name: 'Relance AB à signer',
                subject: AB_RELANCE_SUBJECT,
                body: AB_RELANCE_BODY,
                peda_level: null,
                kind: 'ab_relance',
                attachments: [],
                created_at: now,
                updated_at: now,
            });
            logger.info('ab-relance: modèle système semé');
        }
        await settings.set(AB_RELANCE_SEEDED_KEY, '1');
    }

    /**
     * Sème le modèle « Import CV » par défaut (scope rh) au premier démarrage.
     * Idempotent via flag app_settings.
     */
    async seedCvImportDefault(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(CV_IMPORT_SEEDED_KEY)) return;

        if (!(await getModels().MailTemplate.exists({ scope: 'rh', name: 'Import CV' }))) {
            const now = new Date();
            await getModels().MailTemplate.create({
                _id: randomUUID(),
                user_id: SHARED_RH_USER_ID,
                scope: 'rh',
                name: 'Import CV',
                subject: CV_IMPORT_SUBJECT,
                body: CV_IMPORT_BODY,
                peda_level: null,
                attachments: [],
                created_at: now,
                updated_at: now,
            });
            logger.info('cv-import: modèle par défaut semé');
        }
        await settings.set(CV_IMPORT_SEEDED_KEY, '1');
    }

    /**
     * Rafraîchit une seule fois le modèle « Import CV » déjà présent en base
     * (semé avant le passage au bouton /external/authenticate et à la
     * suppression du code en ligne). N'écrase que les corps obsolètes.
     */
    async refreshCvImportTemplateButton(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(CV_IMPORT_TEMPLATE_V2_KEY)) return;

        const doc = await getModels().MailTemplate.findOne({ scope: 'rh', name: 'Import CV' }).lean<MailTemplate>();
        if (doc && (doc.body.includes('/public/cv-import') || doc.body.includes('{{code}}'))) {
            await getModels().MailTemplate.updateOne(
                { _id: doc._id },
                { $set: { subject: CV_IMPORT_SUBJECT, body: CV_IMPORT_BODY, updated_at: new Date() } },
            );
            logger.info('cv-import: modèle « Import CV » rafraîchi (bouton, sans code)');
        }
        await settings.set(CV_IMPORT_TEMPLATE_V2_KEY, '1');
    }

    /**
     * Rafraîchit une seule fois les modèles « Proposition de candidats » et
     * « Invitation entretien » déjà présents en base (semés avant la migration
     * vers les sessions sans code en ligne). N'écrase que les corps obsolètes
     * (placeholders {{code}}/{{id}}), laissés par les anciens défauts.
     */
    async refreshNoCodeRHTemplates(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(NO_CODE_RH_TEMPLATES_V2_KEY)) return;

        const defaults = [
            { kind: 'proposition_candidat', subject: PROPOSITION_CANDIDAT_SUBJECT, body: PROPOSITION_CANDIDAT_BODY },
            { kind: 'interview_invitation', subject: INTERVIEW_INVITATION_SUBJECT, body: INTERVIEW_INVITATION_BODY },
        ] as const;

        for (const { kind, subject, body } of defaults) {
            const doc = await getModels().MailTemplate.findOne({ scope: 'rh', kind }).lean<MailTemplate>();
            if (doc && (doc.body.includes('{{code}}') || doc.body.includes('{{id}}'))) {
                await getModels().MailTemplate.updateOne(
                    { _id: doc._id },
                    { $set: { subject, body, updated_at: new Date() } },
                );
                logger.info(`mail-template: modèle « ${kind} » rafraîchi (bouton, sans code)`);
            }
        }
        await settings.set(NO_CODE_RH_TEMPLATES_V2_KEY, '1');
    }

    /**
     * Sème le modèle système « Proposition de candidats » (scope rh,
     * kind `proposition_candidat`) au premier démarrage. Idempotent via flag app_settings
     * ET vérification d'existence, pour ne pas dupliquer si un modèle a déjà ce kind.
     */
    async seedpropositionCandidatsDefault(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(PROPOSITION_CANDIDAT_SEEDED_KEY)) return;

        if (!(await getModels().MailTemplate.exists({ scope: 'rh', kind: 'proposition_candidat' }))) {
            const now = new Date();
            await getModels().MailTemplate.create({
                _id: randomUUID(),
                user_id: SHARED_RH_USER_ID,
                scope: 'rh',
                name: 'Proposition de candidats',
                subject: PROPOSITION_CANDIDAT_SUBJECT,
                body: PROPOSITION_CANDIDAT_BODY,
                peda_level: null,
                kind: 'proposition_candidat',
                attachments: [],
                created_at: now,
                updated_at: now,
            });
            logger.info('match-invitation: modèle système semé');
        }
        await settings.set(PROPOSITION_CANDIDAT_SEEDED_KEY, '1');
    }

    /**
     * Sème le modèle système « Invitation entretien » (scope rh,
     * kind `interview_invitation`) au premier démarrage. Idempotent via flag
     * app_settings ET vérification d'existence.
     */
    async seedInterviewInvitationDefault(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(INTERVIEW_INVITATION_SEEDED_KEY)) return;

        if (!(await getModels().MailTemplate.exists({ scope: 'rh', kind: 'interview_invitation' }))) {
            const now = new Date();
            await getModels().MailTemplate.create({
                _id: randomUUID(),
                user_id: SHARED_RH_USER_ID,
                scope: 'rh',
                name: 'Invitation entretien',
                subject: INTERVIEW_INVITATION_SUBJECT,
                body: INTERVIEW_INVITATION_BODY,
                peda_level: null,
                kind: 'interview_invitation',
                attachments: [],
                created_at: now,
                updated_at: now,
            });
            logger.info('interview-invitation: modèle système semé');
        }
        await settings.set(INTERVIEW_INVITATION_SEEDED_KEY, '1');
    }

    /**
     * Sème le modèle système « Lien d'accès externe » (scope rh,
     * kind `external_link`) au premier démarrage. Idempotent via flag app_settings
     * ET vérification d'existence.
     */
    async seedExternalLinkDefault(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(EXTERNAL_LINK_SEEDED_KEY)) return;

        if (!(await getModels().MailTemplate.exists({ scope: 'rh', kind: 'external_link' }))) {
            const now = new Date();
            await getModels().MailTemplate.create({
                _id: randomUUID(),
                user_id: SHARED_RH_USER_ID,
                scope: 'rh',
                name: "Lien d'accès externe",
                subject: EXTERNAL_LINK_SUBJECT,
                body: EXTERNAL_LINK_BODY,
                peda_level: null,
                kind: 'external_link',
                attachments: [],
                created_at: now,
                updated_at: now,
            });
            logger.info('external-link: modèle système semé');
        }
        await settings.set(EXTERNAL_LINK_SEEDED_KEY, '1');
    }

    /**
     * Sème le modèle système « Redirection test non réussi » (scope rh,
     * kind `test_failure_redirection`) au premier démarrage. Idempotent via
     * flag app_settings ET vérification d'existence.
     */
    async seedTestFailureRedirectionDefault(): Promise<void> {
        const settings = new AppSettingsRepository();
        if (await settings.get(TEST_FAILURE_REDIRECTION_SEEDED_KEY)) return;

        if (!(await getModels().MailTemplate.exists({ scope: 'rh', kind: 'test_failure_redirection' }))) {
            const now = new Date();
            await getModels().MailTemplate.create({
                _id: randomUUID(),
                user_id: SHARED_RH_USER_ID,
                scope: 'rh',
                name: 'Redirection test non réussi',
                subject: TEST_FAILURE_REDIRECTION_SUBJECT,
                body: TEST_FAILURE_REDIRECTION_BODY,
                peda_level: null,
                kind: 'test_failure_redirection',
                attachments: [],
                created_at: now,
                updated_at: now,
            });
            logger.info('test-failure-redirection: modèle système semé');
        }
        await settings.set(TEST_FAILURE_REDIRECTION_SEEDED_KEY, '1');
    }

    async remove(userId: number, id: string): Promise<void> {
        const doc = await getModels().MailTemplate.findOne({ _id: id }).lean<MailTemplate>();
        if (!doc || !this.canAccess(doc, userId)) throw new TemplateNotFoundError();
        // Un modèle système (kind) ne peut pas être supprimé, seulement édité.
        if (doc.kind) throw new SystemTemplateError();
        // Nettoyage des PJ sur Drive (best-effort).
        if (doc.attachments?.length) {
            try {
                const drive = await this.driveForUser(userId);
                await Promise.allSettled(doc.attachments.map((a) => drive.deleteFile(a.driveFileId)));
            } catch {
                /* ignore : on supprime quand même le modèle */
            }
        }
        await getModels().MailTemplate.deleteOne({ _id: id });
    }

    // ── Pièces jointes (0..n par modèle, zippées sur Drive) ──────────────
    /**
     * Ajoute une ou plusieurs PJ au modèle (sans écraser les existantes).
     * Chaque fichier est zippé puis stocké sur le Drive de l'utilisateur.
     */
    async addAttachments(
        userId: number,
        id: string,
        files: { filename: string; contentType: string; content: Buffer }[],
    ): Promise<MailTemplateDTO> {
        const doc = await getModels().MailTemplate.findOne({ _id: id });
        if (!doc || !this.canAccess(doc, userId)) throw new TemplateNotFoundError();
        if (files.length === 0) return toDTO(doc.toObject() as MailTemplate);

        const existing = doc.attachments ?? [];
        if (existing.length + files.length > MAX_TEMPLATE_ATTACHMENTS) {
            throw new TooManyAttachmentsError(MAX_TEMPLATE_ATTACHMENTS);
        }

        const drive = await this.driveForUser(userId);
        const uploaded: MailTemplateAttachment[] = [];
        for (const file of files) {
            const zipped = gzipSync(file.content);
            const driveFile = await drive.uploadFile(
                `${file.filename}.gz`,
                'application/gzip',
                zipped,
                env.DRIVE_TEMPLATES_FOLDER_ID,
            );
            uploaded.push({
                id: randomUUID(),
                filename: file.filename,
                contentType: file.contentType,
                driveFileId: driveFile.id,
            });
        }

        doc.set({ attachments: [...existing, ...uploaded], updated_at: new Date() });
        await doc.save();
        return toDTO(doc.toObject() as MailTemplate);
    }

    /** Supprime une PJ identifiée par son id stable (et le fichier Drive associé). */
    async removeAttachment(userId: number, id: string, attachmentId: string): Promise<MailTemplateDTO> {
        const doc = await getModels().MailTemplate.findOne({ _id: id });
        if (!doc || !this.canAccess(doc, userId)) throw new TemplateNotFoundError();
        const existing: MailTemplateAttachment[] = doc.attachments ?? [];
        const target = existing.find((a) => a.id === attachmentId);
        if (!target) throw new AttachmentNotFoundError();

        try {
            const drive = await this.driveForUser(userId);
            await drive.deleteFile(target.driveFileId);
        } catch {
            /* ignore : on retire quand même la PJ du modèle */
        }

        doc.set({
            attachments: existing.filter((a) => a.id !== attachmentId),
            updated_at: new Date(),
        });
        await doc.save();
        return toDTO(doc.toObject() as MailTemplate);
    }

    /** Télécharge et décompresse toutes les PJ → fichiers originaux (base64) prêts à attacher. */
    async resolveAttachments(
        userId: number,
        id: string,
    ): Promise<{ filename: string; contentType: string; content: string }[]> {
        const doc = await getModels().MailTemplate.findOne({ _id: id }).lean<MailTemplate>();
        if (!doc || !this.canAccess(doc, userId)) throw new TemplateNotFoundError();
        const list = doc.attachments ?? [];
        if (list.length === 0) return [];
        const drive = await this.driveForUser(userId);
        const resolved: { filename: string; contentType: string; content: string }[] = [];
        for (const attachment of list) {
            const { buffer } = await drive.downloadFile(attachment.driveFileId);
            const original = gunzipSync(buffer);
            resolved.push({
                filename: attachment.filename,
                contentType: attachment.contentType,
                content: original.toString('base64'),
            });
        }
        return resolved;
    }

    // ── Signature (une par user+scope, image sur Drive) ──────────────────
    async getSignature(userId: number, scope: MailTemplateScope): Promise<string | null> {
        const sig = await getModels().MailSignature.findOne({ user_id: userId, scope }).lean<{
            driveFileId: string;
            contentType: string;
        }>();
        if (!sig) return null;
        const drive = await this.driveForUser(userId);
        const { buffer } = await drive.downloadFile(sig.driveFileId);
        return `data:${sig.contentType};base64,${buffer.toString('base64')}`;
    }

    /** Signature inline (`<img>` base64) à ajouter en bas d'un mail. '' si aucune. */
    async getSignatureHtml(userId: number, scope: MailTemplateScope): Promise<string> {
        const dataUrl = await this.getSignature(userId, scope).catch(() => null);
        if (!dataUrl) return '';
        return `<br/><img src="${dataUrl}" alt="signature" style="width:100%;max-width:480px;height:auto"/>`;
    }

    async setSignature(userId: number, scope: MailTemplateScope, contentType: string, content: Buffer): Promise<void> {
        const user = await this.userService.findById(userId);
        if (!user || !user.oauthToken) throw new GoogleNotConnectedError('Google Drive non connecté');
        const drive = await this.driveForUser(userId);
        const existing = await getModels()
            .MailSignature.findOne({ user_id: userId, scope })
            .lean<{ driveFileId: string }>();
        if (existing?.driveFileId) {
            try {
                await drive.deleteFile(existing.driveFileId);
            } catch {
                /* ignore */
            }
        }
        const ext = contentType.split('/')[1] || 'png';
        // Nom de fichier lisible sur Drive : "Signature DISCIPLINA - <Nom> (rh).<ext>"
        const safeName =
            `${user.firstName} ${user.lastName}`.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || `user${userId}`;
        const filename = `Signature DISCIPLINA - ${safeName} (${scope}).${ext}`;
        const uploaded = await drive.uploadFile(filename, contentType, content, env.DRIVE_TEMPLATES_FOLDER_ID);
        await getModels().MailSignature.findOneAndUpdate(
            { _id: `${userId}:${scope}` },
            {
                $set: {
                    user_id: userId,
                    scope,
                    driveFileId: uploaded.id,
                    driveWebViewLink: uploaded.webViewLink,
                    filename,
                    contentType,
                    updated_at: new Date(),
                },
            },
            { upsert: true },
        );
    }

    async removeSignature(userId: number, scope: MailTemplateScope): Promise<void> {
        const sig = await getModels().MailSignature.findOne({ user_id: userId, scope }).lean<{ driveFileId: string }>();
        if (!sig) return;
        try {
            const drive = await this.driveForUser(userId);
            await drive.deleteFile(sig.driveFileId);
        } catch {
            /* ignore */
        }
        await getModels().MailSignature.deleteOne({ _id: `${userId}:${scope}` });
    }
}
