import { randomUUID } from 'crypto';
import { NeedsAnalysisRepository } from '../repositories/mongo/NeedsAnalysisRepository';
import { OfferRepository } from '../repositories/mongo/OfferRepository';
import { OfferAbFilter, AbStatus } from '../types/offer.types';
import {
    NeedsAnalysis as NeedsAnalysisNoSql,
    NeedsAnalysisWriteInput,
    NeedsAnalysisStatus,
    CompanyIndicator,
    CompanyRegion,
} from '../types/needsAnalysisNoSql.types';
import { toNeedsAnalysis, toNeedsAnalysisDocument, NeedsAnalysisGql } from './mappers/needsAnalysis.mapper';
import { buildOffers, mergeOfferIdentity } from './mappers/offer.mapper';
import { CompaniesService } from './CompaniesService';
import { PdfService } from './PdfService';
import { DocuSealService } from '../external/docuseal/docuseal.service';
import { MailTemplateService } from './MailTemplateService';
import { CommercialSignatureService } from './CommercialSignatureService';
import { DEFAULT_COMMERCIAL_SIGNATURE } from './commercialSignatureTemplate';
import { UserService } from './UserService';
import { GoogleGmailService } from '../external/google/gmail.service';
import { AB_SIGNATURE_SUBJECT, AB_SIGNATURE_BODY } from './abSignatureTemplate';
import { UserRepository } from '../repositories/mysql/UserRepository';
import { NotificationService } from './NotificationService';
import { TodoService } from './TodoService';
import { JobRole, Permission } from '../types/user.types';
import { getRegion } from '../db/tenant';
import { isSector, sectorFromRegion } from '../utils/sector';
import { abDriveConfigService } from './AbDriveConfigService';
import { sendSystemEmail } from '../external/google/system-mail';
import { withNoReply } from '../external/google/no-reply';
import { env } from '../config/env';
import { logger } from '../external/logger';
import { PDFDocument } from 'pdf-lib';

/**
 * Nombre de pages d'un PDF. Min 1.
 * pdf-lib lit la structure réelle du document : fiable même quand Puppeteer
 * compresse les objets en `object streams` (où `/Type /Page` n'apparaît pas en
 * clair, ce qui faisait échouer l'ancien comptage par regex).
 */
function hasActiveOfferFilter(filter: OfferAbFilter): boolean {
    return Boolean(
        filter.search ||
        filter.statuses?.length ||
        filter.desiredTp?.length ||
        filter.sectors?.length ||
        filter.localisations?.length,
    );
}

/** Vrai si l'utilisateur est rattaché au secteur de l'AB (ou n'a pas de secteur défini). */
function userBelongsToSector(user: { sectors?: string | string[] | null }, region: string | undefined): boolean {
    if (!region) return true;
    const raw = user.sectors;
    const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? (JSON.parse(raw) as string[]) : [];
    if (list.length === 0) return true;
    // Tenant Annemasse : dossier Drive et notifications uniques — tout secteur
    // connu du tenant (les 6 opérationnels comme les 3 historiques) appartient.
    if (getRegion() === 'annemasse') return list.some((s) => isSector(s));
    const sector = sectorFromRegion(region as CompanyRegion);
    if (!sector) return true;
    return list.includes(sector);
}

async function countPdfPages(buffer: Buffer): Promise<number> {
    try {
        const pdf = await PDFDocument.load(buffer);
        return Math.max(1, pdf.getPageCount());
    } catch (err) {
        logger.error({ err }, '[NeedsAnalysis] Failed to count PDF pages, defaulting to 1');
        return 1;
    }
}

/** Échappe le texte injecté dans le HTML d'un mail (nom d'entreprise, etc.). */
function escapeHtml(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export class NeedsAnalysisService {
    private repository: NeedsAnalysisRepository;
    private offerRepository: OfferRepository;
    private companiesService: CompaniesService;
    private docusealService: DocuSealService;
    private mailTemplateService: MailTemplateService;
    private commercialSignatureService: CommercialSignatureService;
    private userService: UserService;
    private gmailService: GoogleGmailService;
    private userRepository: UserRepository;
    private notificationService: NotificationService;
    private todoService: TodoService;

    constructor() {
        this.repository = new NeedsAnalysisRepository();
        this.offerRepository = new OfferRepository();
        this.companiesService = new CompaniesService();
        this.docusealService = new DocuSealService();
        this.mailTemplateService = new MailTemplateService();
        this.commercialSignatureService = new CommercialSignatureService();
        this.userService = new UserService();
        this.gmailService = new GoogleGmailService();
        this.userRepository = new UserRepository();
        this.notificationService = new NotificationService();
        this.todoService = new TodoService();
    }

    async findAll(): Promise<NeedsAnalysisGql[]> {
        const docs = await this.repository.findAll();
        return docs.map(toNeedsAnalysis);
    }

    async findPage(first: number, after?: string, filter?: OfferAbFilter): Promise<NeedsAnalysisNoSql[]> {
        const hasOfferFilter = Boolean(filter && hasActiveOfferFilter(filter));
        const abStatus = filter?.abStatus;
        const hasAdminFilter = Boolean(filter?.administrationTypes?.length);

        // Aucune contrainte : liste brute (la liste « Tous » inclut les AB inactives).
        if (!hasOfferFilter && !abStatus && !hasAdminFilter) {
            return this.repository.findPage(first, after);
        }

        // Contrainte par offres (statut, TP, secteur, localisation, recherche…).
        let offerIds: string[] | undefined;
        if (hasOfferFilter) {
            offerIds = await this.offerRepository.findNeedsAnalysisIdsByFilter(filter!);
            if (offerIds.length === 0) return [];
        }

        // Contrainte par statut d'AB dérivé (onglets Actif / Archivé / Inactif).
        let statusIds: string[] | undefined;
        if (abStatus) {
            statusIds = await this.resolveAbStatusIds(abStatus);
            if (statusIds.length === 0) return [];
        }

        // Contrainte par type d'administration (directement sur needs_analysis).
        let adminIds: string[] | undefined;
        if (hasAdminFilter) {
            adminIds = await this.repository.findIdsByAdministrationTypes(filter!.administrationTypes!);
            if (adminIds.length === 0) return [];
        }

        // Intersection de toutes les contraintes présentes.
        const allSets: string[][] = [offerIds, statusIds, adminIds].filter((a): a is string[] => !!a);
        if (allSets.length === 0) return this.repository.findPage(first, after);
        if (allSets.length === 1) {
            const only = allSets[0];
            if (only.length === 0) return [];
            return this.repository.findPage(first, after, only);
        }
        let restrictIds = allSets[0];
        for (let i = 1; i < allSets.length; i++) {
            const set = new Set(allSets[i]);
            restrictIds = restrictIds.filter((id) => set.has(id));
            if (restrictIds.length === 0) return [];
        }

        return this.repository.findPage(first, after, restrictIds);
    }

    /**
     * Ids des AB correspondant à l'onglet choisi, hors AB supprimées pour Actif/Archivé.
     * Le statut d'onglet peut être forcé manuellement (`ab_status`) : il prime alors
     * sur le calcul dérivé des offres. Les AB à statut manuel sont exclues du calcul
     * dérivé pour ne jamais apparaître dans deux onglets à la fois.
     */
    private async resolveAbStatusIds(abStatus: AbStatus): Promise<string[]> {
        const deletedIds = await this.repository.findDeletedIds();
        const deletedSet = new Set(deletedIds);

        if (abStatus === 'INACTIVE') {
            const manualInactive = await this.repository.findIdsByManualStatus('INACTIVE');
            return [...new Set([...manualInactive, ...deletedIds])];
        }

        const manualIds = (await this.repository.findIdsByManualStatus(abStatus)).filter((id) => !deletedSet.has(id));
        const manualSet = new Set(await this.repository.findIdsWithManualStatus());

        if (abStatus === 'ARCHIVED') {
            const ids = await this.offerRepository.findNeedsAnalysisIdsByAbStatus('ARCHIVED');
            const derived = ids.filter((id) => !deletedSet.has(id) && !manualSet.has(id));
            return [...new Set([...manualIds, ...derived])];
        }

        // ACTIVE : au moins une offre pas encore en contrat, ou aucune offre du tout
        // (AB en cours de création non encore envoyée en signature).
        const [withOffers, withoutOffers] = await Promise.all([
            this.offerRepository.findNeedsAnalysisIdsByAbStatus('ACTIVE'),
            this.repository.findIdsWithoutOffers(),
        ]);
        const unique = [...new Set([...withOffers, ...withoutOffers])];
        const derived = unique.filter((id) => !deletedSet.has(id) && !manualSet.has(id));
        return [...new Set([...manualIds, ...derived])];
    }

    /**
     * Statut d'onglet effectif d'une AB : INACTIVE si soft-deletée, sinon manuel
     * (`ab_status`) s'il est posé, sinon dérivé des offres (ACTIVE/ARCHIVED).
     */
    async getAbStatus(id: string): Promise<AbStatus> {
        const doc = await this.repository.findById(id);
        if (!doc) {
            throw new Error('Needs analysis not found');
        }
        if (doc.is_deleted) return 'INACTIVE';
        if (doc.ab_status) return doc.ab_status;
        return this.offerRepository.findDerivedAbStatus(id);
    }

    /**
     * Force le statut d'onglet d'une AB (onglets de la liste matching RH). `null`
     * réinitialise le calcul automatique (dérivé des offres / soft delete).
     */
    async setAbStatus(id: string, abStatus: AbStatus | null): Promise<NeedsAnalysisGql> {
        if (!id) {
            throw new Error('Valid needs analysis ID is required');
        }
        const existing = await this.repository.findById(id);
        if (!existing) {
            throw new Error('Needs analysis not found');
        }
        const before = await this.getAbStatus(id);
        const updated = await this.repository.update(id, { ab_status: abStatus ?? null });
        if (!updated) {
            throw new Error('Needs analysis not found after update');
        }
        await this.refreshActivationStamp(id, before);
        // Relecture : le stamp d'activation a pu modifier le document après `update`.
        const final = await this.repository.findById(id);
        return toNeedsAnalysis(final ?? updated);
    }

    /**
     * Pose la pastille couleur manuelle du suivi entreprise (annuaire RH).
     * `null` réinitialise la couleur automatique dérivée (immersion → vert,
     * mandat signé → jaune, sinon blanc).
     */
    async setIndicator(id: string, indicator: CompanyIndicator | null): Promise<NeedsAnalysisGql> {
        if (!id) {
            throw new Error('Valid needs analysis ID is required');
        }
        const existing = await this.repository.findById(id);
        if (!existing) {
            throw new Error('Needs analysis not found');
        }
        if (indicator !== null && !Object.values(CompanyIndicator).includes(indicator)) {
            throw new Error('Invalid company indicator');
        }
        const updated = await this.repository.update(id, { company_indicator: indicator ?? null });
        if (!updated) {
            throw new Error('Needs analysis not found after update');
        }
        logger.info({ id, indicator }, '[NeedsAnalysis] company indicator updated');
        return toNeedsAnalysis(updated);
    }

    /**
     * Met à jour les références libres du suivi entreprise (annuaire RH) :
     * « France Travail » et « KOANN ». Chaîne vide / blanche = `null`
     * (non renseigné). Tronque à 500 caractères (garde-fou de saisie libre).
     */
    async setTrackingRefs(id: string, franceTravail?: string | null, koann?: string | null): Promise<NeedsAnalysisGql> {
        if (!id) {
            throw new Error('Valid needs analysis ID is required');
        }
        const existing = await this.repository.findById(id);
        if (!existing) {
            throw new Error('Needs analysis not found');
        }
        const patch: Record<string, string | null> = {};
        if (franceTravail !== undefined) {
            const trimmed = (franceTravail ?? '').trim();
            patch.france_travail = trimmed ? trimmed.slice(0, 500) : null;
        }
        if (koann !== undefined) {
            const trimmed = (koann ?? '').trim();
            patch.koann = trimmed ? trimmed.slice(0, 500) : null;
        }
        const updated = await this.repository.update(id, patch as any);
        if (!updated) {
            throw new Error('Needs analysis not found after update');
        }
        logger.info({ id }, '[NeedsAnalysis] company tracking refs updated');
        return toNeedsAnalysis(updated);
    }

    /**
     * Corrige manuellement la date d'activation (`last_active_at`) affichée
     * dans l'annuaire des entreprises. `null` / vide l'efface (repli sur la
     * date de création côté front). N'interfère pas avec le tampon
     * automatique : une future (ré)activation la ré-horodatera.
     */
    async setActivationDate(id: string, lastActiveAt?: string | null): Promise<NeedsAnalysisGql> {
        if (!id) {
            throw new Error('Valid needs analysis ID is required');
        }
        const existing = await this.repository.findById(id);
        if (!existing) {
            throw new Error('Needs analysis not found');
        }
        let date: Date | null = null;
        const raw = (lastActiveAt ?? '').trim();
        if (raw) {
            const parsed = new Date(raw);
            if (Number.isNaN(parsed.getTime())) {
                throw new Error('Invalid activation date');
            }
            date = parsed;
        }
        const updated = await this.repository.update(id, { last_active_at: date });
        if (!updated) {
            throw new Error('Needs analysis not found after update');
        }
        logger.info({ id }, '[NeedsAnalysis] activation date updated manually');
        return toNeedsAnalysis(updated);
    }

    /**
     * Met à jour `last_active_at` si l'AB vient de (re)devenir effectivement
     * ACTIVE alors qu'elle ne l'était pas juste avant (`before`). Appelé après
     * chaque mutation susceptible de faire basculer le statut effectif
     * (forçage manuel, ajout/retrait d'offres, évolution du matching).
     * Best-effort : n'échoue jamais l'opération appelante.
     */
    async refreshActivationStamp(id: string, before: AbStatus | null): Promise<void> {
        if (!id || before === 'ACTIVE') return;
        let after: AbStatus;
        try {
            after = await this.getAbStatus(id);
        } catch (err) {
            logger.error({ err, id }, '[NeedsAnalysis] Failed to compute status for activation stamp');
            return;
        }
        if (after !== 'ACTIVE') return;
        try {
            await this.repository.update(id, { last_active_at: new Date() });
        } catch (err) {
            logger.error({ err, id }, '[NeedsAnalysis] Failed to stamp activation date');
        }
    }

    async findById(id: string): Promise<NeedsAnalysisGql | null> {
        const doc = await this.repository.findById(id);
        return doc ? toNeedsAnalysis(doc) : null;
    }

    /**
     * Lien Drive du PDF d'AB : lien mémorisé à l'archivage, sinon résolution à
     * la demande pour les AB antérieures au champ (avec mémorisation au
     * passage). `null` si l'AB n'a jamais été archivée (brouillon) ou reste
     * introuvable sur le Drive.
     */
    async resolveAbDriveUrl(analysis: NeedsAnalysisGql, actingUserId?: number): Promise<string | null> {
        if (analysis.abDriveUrl) return analysis.abDriveUrl;
        // Seules les AB envoyées en signature / signées sont archivées sur le Drive.
        if (analysis.status === NeedsAnalysisStatus.BROUILLON) return null;

        const resolved = await abDriveConfigService.resolveAbPdfLink(analysis, actingUserId);
        if (!resolved) return null;
        // On ne mémorise que le fichier : le repli dossier peut devenir obsolète
        // dès que le PDF apparaît, il doit donc être résolu à chaque clic.
        if (resolved.isFile) {
            await this.repository.update(analysis.id, { ab_drive_url: resolved.url }).catch((err) => {
                logger.warn({ err, id: analysis.id }, "[NeedsAnalysis] Impossible d'enregistrer le lien Drive de l'AB");
            });
        }
        return resolved.url;
    }

    async findByCompanyId(companyId: number): Promise<NeedsAnalysisGql[]> {
        const docs = await this.repository.findByCompanyId(companyId);
        return docs.map(toNeedsAnalysis);
    }

    async findForDashboard(
        limit: number,
        regions?: string[],
    ): Promise<{
        items: {
            id: string;
            companyName: string | null;
            positionsCount: number;
            createdAt: string | null;
            status: string;
        }[];
        totalCount: number;
    }> {
        const [docs, totalCount] = await Promise.all([
            this.repository.findByStatusNotBrouillon(limit, regions),
            this.repository.countByStatusNotBrouillon(regions),
        ]);
        return {
            items: docs.map((doc) => ({
                id: doc._id!,
                companyName: doc.company_infos?.name ?? null,
                positionsCount: doc.positions?.length ?? 0,
                createdAt: doc.created_at?.toISOString() ?? null,
                status: doc.status ?? 'BROUILLON',
            })),
            totalCount,
        };
    }

    async create(data: Partial<NeedsAnalysisWriteInput>): Promise<NeedsAnalysisGql> {
        logger.info(
            { companyID: data.companyID, userID: data.userID, title: data.positions?.[0]?.title },
            '[NeedsAnalysis] create() called',
        );
        this.validateData(data);

        const company = await this.companiesService.findById(data.companyID!);
        if (!company) {
            logger.error({ companyID: data.companyID }, '[NeedsAnalysis] Company not found');
            throw new Error(`Company with ID ${data.companyID} not found`);
        }
        // Le représentant légal est facultatif (parfois inconnu), mais une AB doit
        // toujours porter au moins un contact référent : représentant légal (porté
        // par l'entreprise) ou responsable de recrutement.
        if (!company.legalReferent?.trim() && !data.recruitmentResponsibleName?.trim()) {
            throw new Error(
                'Un représentant légal ou un responsable de recrutement est requis pour créer une analyse du besoin.',
            );
        }

        const saler = data.userID ? await this.userRepository.findById(data.userID) : null;
        const id = randomUUID();
        const document = toNeedsAnalysisDocument(
            { ...data, id, status: NeedsAnalysisStatus.BROUILLON },
            company,
            saler,
        );
        const created = await this.repository.create(document);
        await this.companiesService.setAbId(company.id, id);
        // Brouillon publié dans le matching : offres créées sans envoi en
        // signature, statut BROUILLON conservé (affiché « Non envoyée »).
        // Hors du chemin critique : on log mais on ne fait pas échouer la création.
        if (data.isVisibleInMatching) {
            await this.createOffersAndNotifyRh(created, id, company.name || 'Entreprise').catch((err) => {
                logger.error({ err, id }, '[NeedsAnalysis] Failed to create offers / notify RH');
            });
        }
        logger.info({ id, status: created.status }, '[NeedsAnalysis] create() complete');
        return toNeedsAnalysis(created);
    }

    // Yousign sending is intentionally not wired up yet: the AB stays BROUILLON
    // and the commercial downloads the PDF instead.
    async generatePdf(id: string): Promise<{ buffer: Buffer; filename: string }> {
        const doc = await this.repository.findById(id);
        if (!doc) {
            throw new Error('Needs analysis not found');
        }
        const analysis = toNeedsAnalysis(doc);
        const company = await this.companiesService.findById(analysis.companyInfos?.id!);
        if (!company) {
            throw new Error(`Company with ID ${analysis.companyInfos?.id} not found`);
        }
        const buffer = await PdfService.generateNeedsAnalysisPdf(analysis, company);
        const filename = `Analyse_Besoin_${company.name?.replace(/\s+/g, '_') || 'Entreprise'}_${id}.pdf`;
        return { buffer, filename };
    }

    /**
     * Génère l'AB en PDF et l'envoie en signature électronique via DocuSeal au
     * responsable recrutement. Passe le statut à EN_ATTENTE_SIGNATURE et stocke
     * l'identifiant de submission.
     */
    async sendForSignature(
        id: string,
        actingUserId: number,
        emailOverride?: { subject?: string; body?: string },
    ): Promise<NeedsAnalysisGql> {
        const doc = await this.repository.findById(id);
        if (!doc) {
            throw new Error('Needs analysis not found');
        }
        const analysis = toNeedsAnalysis(doc);

        const signerEmail = analysis.referents?.recruitmentReferents?.email;
        if (!signerEmail) {
            throw new Error('No recruitment responsible email to send the signature request to');
        }

        // L'app envoie elle-même le mail via le Gmail du commercial : son compte
        // Google doit être connecté (comme pour /api/email/send).
        const actingUser = await this.userService.findById(actingUserId);
        if (!actingUser?.oauthToken) {
            throw new Error('Google account not connected');
        }

        const company = await this.companiesService.findById(analysis.companyInfos?.id!);
        if (!company) {
            throw new Error(`Company with ID ${analysis.companyInfos?.id} not found`);
        }

        const buffer = await PdfService.generateNeedsAnalysisPdf(analysis, company);
        const filename = `Analyse_Besoin_${company.name?.replace(/\s+/g, '_') || 'Entreprise'}_${id}.pdf`;

        const [firstName, ...rest] = (analysis.referents?.recruitmentReferents?.name ?? '').trim().split(/\s+/);
        const lastName = rest.join(' ');

        // 1. Créer la procédure DocuSeal SANS envoi d'email → on récupère le lien.
        const { submissionId, signUrl } = await this.docusealService.initiateSignatureProcedure(
            buffer,
            filename,
            signerEmail,
            firstName || 'Responsable',
            lastName || 'Recrutement',
            await countPdfPages(buffer),
        );

        if (!signUrl) {
            throw new Error('DocuSeal did not return a signing link; cannot send the signature email');
        }

        // 2. Envoyer notre mail (Gmail du commercial) avec le lien de signature.
        const { subject, body } = await this.buildSignatureEmail(
            actingUserId,
            emailOverride,
            company.name || 'votre entreprise',
            signUrl,
        );
        await this.gmailService.sendEmail(
            { access_token: actingUser.oauthToken, refresh_token: actingUser.refreshToken ?? undefined },
            { to: signerEmail, subject, html: body, text: body.replace(/<[^>]*>/g, '') },
            this.userService.googleTokenPersister(actingUser.id),
        );

        const wasDraft = doc.status === NeedsAnalysisStatus.BROUILLON;

        await this.repository.update(id, {
            status: NeedsAnalysisStatus.EN_ATTENTE_SIGNATURE,
            signature_request_id: submissionId,
            // Point de départ de la relance auto : une re-sélection manuelle
            // repart de zéro (la relance ne doit intervenir que 2 semaines après
            // le dernier envoi). last_relance_at est conservé tel quel.
            signature_sent_at: new Date(),
            signature_url: signUrl,
        });

        // Archivage Drive du PDF non signé, dans le dossier du secteur de l'AB
        // (région de l'entreprise), pas celui du commercial.
        // Best-effort : n'échoue pas l'envoi en signature.
        const driveLink = await abDriveConfigService.archiveAbPdf(
            analysis.companyInfos?.sector,
            'UNSIGNED',
            buffer,
            filename,
            company.name || 'Entreprise',
            analysis.salerInfo?.id ?? undefined,
            actingUserId,
        );
        if (driveLink) {
            // Mémorise le lien pour le bouton « Ouvrir l'AB dans le Drive ».
            await this.repository.update(id, { ab_drive_url: driveLink }).catch((err) => {
                logger.warn({ err, id }, "[NeedsAnalysis] Impossible d'enregistrer le lien Drive de l'AB");
            });
        }

        // Au premier envoi : créer les offres de matching et notifier les RH.
        // Hors du chemin critique de signature : on log mais on ne fait pas échouer l'envoi.
        // Un brouillon déjà publié dans le matching a ses offres : pas de doublon.
        if (wasDraft) {
            const existingOffers = await this.offerRepository.findByNeedsAnalysisId(id);
            if (existingOffers.length === 0) {
                await this.createOffersAndNotifyRh(doc, analysis.id, company.name || 'Entreprise').catch((err) => {
                    logger.error({ err, id }, '[NeedsAnalysis] Failed to create offers / notify RH');
                });
            }
        }

        const updated = await this.repository.findById(id);
        if (!updated) {
            throw new Error('Needs analysis not found after update');
        }
        return toNeedsAnalysis(updated);
    }

    /**
     * Construit le mail « AB à signer » à partir de l'override (édité dans l'aperçu),
     * sinon du modèle système `ab_signature`, sinon du modèle par défaut. Remplace
     * les variables : {{entreprise}}, {{lien_signature}} (bouton), {{signature}}.
     * Ajoute la signature commerciale textuelle du commercial (sauvegardée par-user)
     * à la fin du corps.
     */
    private async buildSignatureEmail(
        userId: number,
        override: { subject?: string; body?: string } | undefined,
        companyName: string,
        signUrl: string,
    ): Promise<{ subject: string; body: string }> {
        let subject: string;
        let body: string;
        if (override?.body != null) {
            subject = override.subject ?? AB_SIGNATURE_SUBJECT;
            body = override.body;
        } else {
            const tpl = await this.mailTemplateService.findCommercialTemplateByKind('ab_signature');
            subject = tpl?.subject ?? AB_SIGNATURE_SUBJECT;
            body = tpl?.body ?? AB_SIGNATURE_BODY;
        }

        // Signature commerciale textuelle (deuxième section, par commercial).
        // Ajoutée à la fin du mail avant le remplacement des variables.
        const commercialSig = await this.commercialSignatureService
            .getForUser(userId)
            .catch(() => DEFAULT_COMMERCIAL_SIGNATURE);
        // Evite le double ajout si le front a déjà concaténé la signature
        // (cas d'une requête directe avec body déjà complet).
        if (!body.includes(commercialSig) && commercialSig.trim()) {
            body = `${body}${commercialSig}`;
        }

        const signatureHtml = await this.mailTemplateService.getSignatureHtml(userId, 'commercial').catch(() => '');
        const button =
            `<a href="${signUrl}" style="display:inline-block;background:#2563eb;color:#fff;` +
            `padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:600">Signer les documents</a>`;

        const fillVars = (text: string, allowLink: boolean): string => {
            let out = text
                .replaceAll('{{entreprise}}', escapeHtml(companyName))
                .replaceAll('{{signature}}', allowLink ? signatureHtml : '');
            out = allowLink ? out.replaceAll('{{lien_signature}}', button) : out.replaceAll('{{lien_signature}}', '');
            return out;
        };

        body = fillVars(body, true);
        // Sécurité : le signataire doit toujours avoir le lien, même si le modèle
        // édité a supprimé {{lien_signature}}.
        if (!body.includes(signUrl)) {
            body += `<p>${button}</p>`;
        }
        subject = fillVars(subject, false);
        return { subject, body };
    }

    /**
     * Aperçu (avant envoi) du mail « AB à signer » : renvoie le modèle brut (avec
     * variables) + les valeurs pour que le front affiche un rendu substitué.
     */
    async getSignatureEmailPreview(abId?: string): Promise<{
        templateId: string | null;
        templateName: string | null;
        subject: string;
        body: string;
        variables: Record<string, string>;
    }> {
        const tpl = await this.mailTemplateService.findCommercialTemplateByKind('ab_signature');
        let entreprise = '';
        if (abId) {
            const doc = await this.repository.findById(abId);
            if (doc) {
                const analysis = toNeedsAnalysis(doc);
                const company = analysis.companyInfos?.id
                    ? await this.companiesService.findById(analysis.companyInfos.id)
                    : null;
                entreprise = company?.name ?? '';
            }
        }
        return {
            templateId: tpl?.id ?? null,
            templateName: tpl?.name ?? null,
            subject: tpl?.subject ?? AB_SIGNATURE_SUBJECT,
            body: tpl?.body ?? AB_SIGNATURE_BODY,
            variables: { entreprise },
        };
    }

    /** Crée les offres de matching (collection `offers`) pour l'AB et notifie tous les RH (cloche CRM). */
    private async createOffersAndNotifyRh(
        doc: NeedsAnalysisNoSql,
        analysisId: string,
        companyName: string,
    ): Promise<void> {
        const offers = await this.offerRepository.createMany(buildOffers(doc));
        const offerCount = offers.length;
        logger.info({ id: analysisId, count: offerCount }, '[NeedsAnalysis] Offers created for AB');

        // RH + Responsables + Admin : tous ont accès à l'espace de matching.
        const rhUsers = (await this.userRepository.findByRoleIds([2, 4, 5])) ?? [];
        const onlyRhUsers = rhUsers.filter((u) => u.role_name === JobRole.RH);
        const positionsLabel = `${offerCount} poste${offerCount > 1 ? 's' : ''}`;
        await Promise.all(
            rhUsers.map((user) =>
                this.notificationService.create({
                    userId: user.id,
                    type: 'ab_ready_for_matching',
                    category: 'company',
                    level: 'info',
                    title: 'Nouvelle analyse du besoin à matcher',
                    message: `${companyName} — ${positionsLabel} à pourvoir`,
                    link: `/rh/matching?needsAnalysis=${analysisId}`,
                }),
            ),
        );
        logger.info({ id: analysisId, recipients: rhUsers.length }, '[NeedsAnalysis] RH notified');

        // Notifier par email uniquement les RH du secteur de l'AB
        const region = doc.company_infos?.sector;
        const emailRecipients = onlyRhUsers.filter((user) => user.email && userBelongsToSector(user, region));
        const positionsHtml = `${offerCount} poste${offerCount > 1 ? 's' : ''}`;
        await Promise.all(
            emailRecipients.map((user) => {
                const recipientName = [user.first_name, user.last_name].filter(Boolean).join(' ');
                return sendSystemEmail(
                    withNoReply({
                        to: user.email,
                        subject: `Nouvelle Analyse du Besoin — ${companyName}`,
                        html: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                            <p>Bonjour${recipientName ? ` ${recipientName}` : ''},</p>
                            <p>Une nouvelle Analyse du Besoin en recrutement a été initiée par l'équipe commerciale.</p>
                            <p><strong>${companyName}</strong> — ${positionsHtml} à pourvoir</p>
                            <p style="margin-top: 20px;">
                                <a href="${env.FRONTEND_BASE_URL}/rh/matching?needsAnalysis=${analysisId}"
                                   style="display: inline-block; background: #1130A7; color: #fff; padding: 10px 20px; border-radius: 8px; text-decoration: none; font-weight: 600;">
                                    Voir les candidats
                                </a>
                            </p>
                            <br />
                            <p style="margin-bottom: 0;">Cordialement,</p>
                            <p style="margin-top: 4px; font-weight: bold; color: #1130A7;">L'équipe Disciplina</p>
                        </div>
                    `,
                        text: `Bonjour${recipientName ? ` ${recipientName}` : ''},\n\nUne nouvelle Analyse du Besoin en recrutement a été initiée par l'équipe commerciale.\n\n${companyName} — ${positionsHtml} à pourvoir\n\nAccéder au matching : ${env.FRONTEND_BASE_URL}/rh/matching?needsAnalysis=${analysisId}\n\nCordialement,\nL'équipe Disciplina`,
                    }),
                );
            }),
        );
        logger.info({ id: analysisId, recipients: emailRecipients.length }, '[NeedsAnalysis] RH emailed');

        // Responsables + RH: create an actionable todo
        const todoRecipients = rhUsers.filter(
            (u) => u.permission_name === Permission.RESPONSABLE || u.role_name === JobRole.RH,
        );
        await Promise.all(
            todoRecipients.map((user) =>
                this.todoService.createSystemTodo(
                    user.id,
                    `AB à traiter — ${companyName} (${positionsLabel})`,
                    `ab:${analysisId}`,
                ),
            ),
        );
    }

    async update(id: string, data: Partial<NeedsAnalysisWriteInput>): Promise<NeedsAnalysisGql> {
        if (!id) {
            throw new Error('Valid needs analysis ID is required');
        }
        const existing = await this.repository.findById(id);
        if (!existing) {
            throw new Error('Needs analysis not found');
        }

        const companyID = data.companyID ?? existing.company_infos?.id;
        const userID = data.userID ?? existing.saler_info?.id;
        const merged: NeedsAnalysisWriteInput = {
            id,
            companyID,
            userID,
            legalRepFunction: data.legalRepFunction ?? existing.referents?.legal_referents?.function ?? null,
            recruitmentResponsibleName:
                data.recruitmentResponsibleName ?? existing.referents?.recruitment_referents?.name ?? null,
            recruitmentResponsiblePhone:
                data.recruitmentResponsiblePhone ?? existing.referents?.recruitment_referents?.phone ?? null,
            recruitmentResponsibleEmail:
                data.recruitmentResponsibleEmail ?? existing.referents?.recruitment_referents?.email ?? null,
            recruitmentResponsibleFunction:
                data.recruitmentResponsibleFunction ?? existing.referents?.recruitment_referents?.function ?? null,
            companySectors: data.companySectors ?? existing.company_infos?.activities ?? [],
            companyDescription: data.companyDescription ?? existing.company_infos?.description ?? null,
            opco: data.opco ?? existing.company_infos?.opco ?? null,
            referralSource: data.referralSource ?? existing.company_infos?.referral_source ?? null,
            postalCode: data.postalCode ?? existing.company_infos?.postal_code ?? null,
            commune: data.commune ?? existing.company_infos?.commune ?? null,
            // Adresse de réalisation du contrat : absente de l'input → on garde
            // la valeur existante (les autres appelants ne la connaissent pas).
            contractAddress:
                data.contractAddress !== undefined
                    ? data.contractAddress
                    : (existing.company_infos?.contract_address ?? null),
            administrationType: data.administrationType ?? (existing as any).administration_type ?? null,
            positions: data.positions ?? existing.positions ?? [],
            recruitmentMethod: data.recruitmentMethod ?? existing.recruitment_method,
            immersionPeriod: data.immersionPeriod ?? existing.immersion_period,
            trainingDays: data.trainingDays ?? existing.training_days,
            yousignSignatureRequestID: data.yousignSignatureRequestID ?? existing.signature_request_id ?? null,
            status: data.status ?? existing.status,
            isVisibleInMatching: data.isVisibleInMatching ?? (existing as any).is_visible_in_matching ?? false,
        };

        if (!companyID) {
            throw new Error(`Company with ID ${companyID} not found`);
        }
        this.validateData(merged);
        const before = await this.getAbStatus(id);
        const company = await this.companiesService.findById(companyID);
        if (!company) {
            throw new Error(`Company with ID ${companyID} not found`);
        }
        const saler = userID ? await this.userRepository.findById(userID) : null;
        const document = toNeedsAnalysisDocument(merged, company, saler);
        const updated = await this.repository.update(id, document);
        if (!updated) {
            throw new Error('Needs analysis not found after update');
        }

        // L'AB n'a d'offres que si elle a déjà été envoyée en signature au moins une
        // fois (ou publiée dans le matching à l'état brouillon) : dans ce cas, on
        // répercute les changements de poste sur les offres existantes en
        // préservant leur id stable et leur état de matching.
        await this.syncOffers(id, updated);

        // Publication vers le matching (brouillon rendu visible sans envoi) :
        // crée les offres si elles n'existent pas encore. Dépublier supprime
        // les offres (best-effort) : l'AB redevient un simple brouillon.
        const wasVisible = !!(existing as any).is_visible_in_matching;
        const nowVisible = !!merged.isVisibleInMatching;
        if (nowVisible && !wasVisible) {
            const offers = await this.offerRepository.findByNeedsAnalysisId(id);
            if (offers.length === 0) {
                await this.createOffersAndNotifyRh(updated, id, company.name || 'Entreprise').catch((err) => {
                    logger.error({ err, id }, '[NeedsAnalysis] Failed to create offers / notify RH');
                });
            }
        } else if (!nowVisible && wasVisible) {
            try {
                const removed = await this.offerRepository.deleteByNeedsAnalysisId(id);
                logger.info({ id, removed }, '[NeedsAnalysis] offers cleared (unpublished from matching)');
            } catch (err) {
                logger.error({ err, id }, '[NeedsAnalysis] Failed to clear offers on unpublish');
            }
        }

        // L'ajout/retrait de postes peut réactiver une AB archivée (retour à ACTIVE).
        await this.refreshActivationStamp(id, before);

        return toNeedsAnalysis(updated);
    }

    private async syncOffers(id: string, updated: NeedsAnalysisNoSql): Promise<void> {
        const existingOffers = await this.offerRepository.findByNeedsAnalysisId(id);
        if (existingOffers.length === 0) return;

        const rebuilt = buildOffers(updated);
        const toUpdate = rebuilt
            .slice(0, existingOffers.length)
            .map((offer, index) => mergeOfferIdentity(existingOffers[index], offer));
        const toCreate = rebuilt.slice(existingOffers.length);
        const toDelete = existingOffers.slice(rebuilt.length);

        await Promise.all([
            ...toUpdate.map((offer) => this.offerRepository.updateContent(offer._id!, offer)),
            ...(toCreate.length ? [this.offerRepository.createMany(toCreate)] : []),
            ...toDelete.map((offer) => this.offerRepository.deleteById(offer._id!)),
        ]);
    }

    /**
     * Marque une AB comme signée sans passer par le flux Yousign : cas du candidat
     * ayant trouvé son contrat hors sourcing Disciplina. Crée les offres de matching
     * si elles n'existent pas encore (normalement générées au premier envoi en
     * signature), sans notifier les RH puisque le poste est déjà pourvu.
     */
    async markSigned(id: string): Promise<NeedsAnalysisGql> {
        const doc = await this.repository.findById(id);
        if (!doc) {
            throw new Error('Needs analysis not found');
        }

        const existingOffers = await this.offerRepository.findByNeedsAnalysisId(id);
        if (existingOffers.length === 0) {
            await this.offerRepository.createMany(buildOffers(doc));
        }

        await this.repository.update(id, { status: NeedsAnalysisStatus.SIGNE });

        const updated = await this.repository.findById(id);
        if (!updated) {
            throw new Error('Needs analysis not found after update');
        }
        return toNeedsAnalysis(updated);
    }

    async delete(id: string): Promise<boolean> {
        if (!id) {
            throw new Error('Valid needs analysis ID is required');
        }
        const existing = await this.repository.findById(id);
        if (!existing) {
            // Idempotent : l'AB est déjà absente (double-clic, suppression concurrente,
            // suppression en masse qui rejoue le même id). L'état voulu est atteint →
            // succès, on ne remonte pas d'erreur « not found » à l'utilisateur.
            logger.info({ id }, '[NeedsAnalysis] delete() no-op, already absent');
            return true;
        }

        // Supprime les offres de matching de cette AB.
        // Hors du chemin critique : un échec ne doit pas empêcher la mise en inactif de l'AB.
        try {
            const removed = await this.offerRepository.deleteByNeedsAnalysisId(id);
            logger.info({ id, removed }, '[NeedsAnalysis] offers cleared for AB');
        } catch (err) {
            logger.error({ err, id }, '[NeedsAnalysis] Failed to clear offers for AB');
        }

        // Délie l'entreprise de l'AB supprimée (company.ab_id). Hors chemin critique.
        const companyId = existing.company_infos?.id;
        if (companyId) {
            try {
                await this.companiesService.setAbId(companyId, null);
            } catch (err) {
                logger.error({ err, id }, '[NeedsAnalysis] Failed to clear company.ab_id');
            }
        }

        // Soft delete : l'AB devient inactive (is_deleted) au lieu d'être retirée.
        // Elle reste visible dans l'onglet « Inactif » de la liste matching RH.
        return this.repository.markDeleted(id);
    }

    /**
     * Active/désactive la relance automatique de signature pour une AB.
     * Non destructif : l'AB reste visible et ses offres conservées.
     */
    async setRelanceDisabled(id: string, disabled: boolean): Promise<NeedsAnalysisGql> {
        if (!id) {
            throw new Error('Valid needs analysis ID is required');
        }
        const existing = await this.repository.findById(id);
        if (!existing) {
            throw new Error('Needs analysis not found');
        }
        if (existing.is_deleted) {
            throw new Error('Cannot change relance on a deleted needs analysis');
        }
        await this.repository.update(id, { is_relance_disabled: disabled } as any);
        const updated = await this.repository.findById(id);
        if (!updated) {
            throw new Error('Needs analysis not found after update');
        }
        logger.info({ id, disabled }, '[NeedsAnalysis] relance disabled toggled');
        return toNeedsAnalysis(updated);
    }

    /**
     * Publie un brouillon dans le matching (crée ses offres, sans envoi en
     * signature — l'AB reste BROUILLON, affichée « Non envoyée ») ou l'en
     * retire (supprime ses offres, best-effort). Réservé aux AB BROUILLON :
     * une AB déjà envoyée/signée est déjà matchable.
     */
    async setMatchingVisibility(id: string, visible: boolean): Promise<NeedsAnalysisGql> {
        if (!id) {
            throw new Error('Valid needs analysis ID is required');
        }
        const existing = await this.repository.findById(id);
        if (!existing) {
            throw new Error('Needs analysis not found');
        }
        if (existing.is_deleted) {
            throw new Error('Cannot change matching visibility on a deleted needs analysis');
        }
        if (existing.status !== NeedsAnalysisStatus.BROUILLON) {
            throw new Error('Only draft needs analyses can be published to matching');
        }
        const before = await this.getAbStatus(id);
        await this.repository.update(id, { is_visible_in_matching: visible } as any);
        if (visible) {
            const offers = await this.offerRepository.findByNeedsAnalysisId(id);
            if (offers.length === 0) {
                const doc = await this.repository.findById(id);
                if (doc) {
                    const companyName =
                        doc.company_infos?.name ??
                        (doc.company_infos?.id
                            ? await this.companiesService
                                  .findById(doc.company_infos.id)
                                  .then((c) => c?.name)
                                  .catch(() => null)
                            : null) ??
                        'Entreprise';
                    await this.createOffersAndNotifyRh(doc, id, companyName).catch((err) => {
                        logger.error({ err, id }, '[NeedsAnalysis] Failed to create offers / notify RH');
                    });
                }
            }
        } else {
            try {
                const removed = await this.offerRepository.deleteByNeedsAnalysisId(id);
                logger.info({ id, removed }, '[NeedsAnalysis] offers cleared (unpublished from matching)');
            } catch (err) {
                logger.error({ err, id }, '[NeedsAnalysis] Failed to clear offers on unpublish');
            }
        }
        await this.refreshActivationStamp(id, before);
        const updated = await this.repository.findById(id);
        if (!updated) {
            throw new Error('Needs analysis not found after update');
        }
        logger.info({ id, visible }, '[NeedsAnalysis] matching visibility updated');
        return toNeedsAnalysis(updated);
    }

    private validateData(data: Partial<NeedsAnalysisWriteInput>): void {
        if (!data.companyID) {
            throw new Error('Company ID is required');
        }
        if (!data.userID) {
            throw new Error('User ID is required');
        }
        if (!data.positions?.[0]?.title) {
            throw new Error('Job title is required');
        }
        for (const position of data.positions ?? []) {
            const criteria = (position as any).criteria ?? {};
            const ageMin = criteria.age_min ?? criteria.ageMin ?? null;
            const ageMax = criteria.age_max ?? criteria.ageMax ?? null;
            if (ageMin != null && ageMax != null && ageMax < ageMin) {
                throw new Error("L'âge maximum ne peut pas être inférieur à l'âge minimum.");
            }
        }
    }
}
