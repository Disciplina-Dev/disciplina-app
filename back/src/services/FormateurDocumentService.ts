import { GoogleDriveService } from '../external/google/drive.service';
import { logger } from '../external/logger';
import { FormateurDocumentRepository } from '../repositories/mongo/FormateurDocumentRepository';
import { FormateurHistoryRepository } from '../repositories/mongo/FormateurHistoryRepository';
import { FormateurRepository } from '../repositories/mongo/FormateurRepository';
import { Formateur, FormateurDocument } from '../types/formateur.types';
import { User } from '../types/user.types';
import { formateurDriveConfigService } from './FormateurDriveConfigService';
import { httpError } from './httpError';
import { UserService } from './UserService';

/** Taille maximale d'un fichier déposé (20 Mo). */
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
/** Plafond du nombre de documents actifs par formateur. */
export const MAX_DOCUMENTS_PER_FORMATEUR = 200;
/** Plafond du volume total actif par formateur (500 Mo). */
export const MAX_DOCUMENT_BYTES_PER_FORMATEUR = 500 * 1024 * 1024;

const NAME_MAX = 180;
const FOLDER_NAME_MAX = 200;

/**
 * Formats acceptés, **extension → type MIME**. Le type n'est jamais celui
 * annoncé par le client : il découle de l'extension. HTML, SVG et autres
 * formats capables d'exécuter du script sont volontairement absents, et le
 * téléchargement est servi en pièce jointe (`Content-Disposition: attachment`).
 */
const MIME_BY_EXTENSION: Record<string, string> = {
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ppt: 'application/vnd.ms-powerpoint',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    odt: 'application/vnd.oasis.opendocument.text',
    ods: 'application/vnd.oasis.opendocument.spreadsheet',
    odp: 'application/vnd.oasis.opendocument.presentation',
    csv: 'text/csv',
    txt: 'text/plain',
    rtf: 'application/rtf',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    heic: 'image/heic',
    heif: 'image/heif',
};

export const DOCUMENT_EXTENSIONS = Object.keys(MIME_BY_EXTENSION);

export interface FormateurDocumentDto {
    id: string;
    name: string;
    mimeType: string;
    /** Taille en octets. */
    size: number;
    uploadedBy: 'formateur' | 'peda';
    createdAt: string;
}

export interface FormateurDocumentsDto {
    documents: FormateurDocumentDto[];
    quota: {
        count: number;
        maxCount: number;
        bytes: number;
        maxBytes: number;
        maxFileBytes: number;
        allowedExtensions: string[];
    };
}

export interface FormateurDocumentDownload {
    buffer: Buffer;
    mimeType: string;
    name: string;
}

interface ValidatedUpload {
    name: string;
    mimeType: string;
    size: number;
    buffer: Buffer;
}

/** Erreur Google : jeton du propriétaire mort (le compte suivant prend le relais). */
function isDriveAuthError(error: unknown): boolean {
    const err = error as {
        code?: number;
        status?: number;
        response?: { status?: number; data?: { error?: string | { status?: string } } };
    };
    const status = err?.code ?? err?.status ?? err?.response?.status;
    const reason = typeof err?.response?.data?.error === 'string' ? err.response.data.error : undefined;
    return status === 401 || status === 403 || reason === 'invalid_grant' || reason === 'unauthorized_client';
}

function isDriveNotFound(error: unknown): boolean {
    const err = error as { code?: number; status?: number; response?: { status?: number } };
    return (err?.code ?? err?.status ?? err?.response?.status) === 404;
}

/** Erreur métier déjà traduite (`services/httpError`) : ne pas la remplacer par un 503. */
function isHttpError(error: unknown): boolean {
    return typeof (error as { status?: number } | null)?.status === 'number';
}

/** Caractères interdits dans un nom de fichier (contrôle, séparateurs, réservés Windows). */
const FORBIDDEN_NAME_CHARS = new Set(['<', '>', ':', '"', '/', '\\', '|', '?', '*']);

function sanitizeFileStem(value: string): string {
    const cleaned = Array.from(value)
        .map((char) => {
            const code = char.codePointAt(0) ?? 0;
            return code < 0x20 || code === 0x7f || FORBIDDEN_NAME_CHARS.has(char) ? ' ' : char;
        })
        .join('');
    return cleaned.replace(/\s+/g, ' ').trim();
}

function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} o`;
    const units = ['Ko', 'Mo', 'Go'];
    let value = bytes / 1024;
    let unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
        value /= 1024;
        unit += 1;
    }
    return `${value.toFixed(value >= 10 ? 0 : 1).replace('.', ',')} ${units[unit]}`;
}

function toDto(document: FormateurDocument): FormateurDocumentDto {
    return {
        id: document._id,
        name: document.name,
        mimeType: document.mime_type,
        size: document.size,
        uploadedBy: document.uploaded_by,
        createdAt: new Date(document.created_at).toISOString(),
    };
}

/**
 * « Mes documents » du formateur (AUDIT_FORMATEUR.md §3.7).
 *
 * Le contenu est écrit dans le Drive d'un compte **staff** (jamais celui du
 * formateur, qui n'a pas de Google autorisé), dans un dossier
 * `<Nom> (<email>)` créé sous le dossier parent configuré par le service
 * pédagogique (`formateur_drive_config.root_folder_id`), et seuls les métadonnées sont conservées en
 * base — c'est elles qui portent l'auteur et la date du dépôt, et qui évitent
 * un appel Drive à chaque affichage. Aucun partage public n'est créé : le
 * fichier ne sort que par le téléchargement proxifié, authentifié par la
 * session formateur.
 */
export class FormateurDocumentService {
    constructor(
        private readonly documents = new FormateurDocumentRepository(),
        private readonly formateurs = new FormateurRepository(),
        private readonly history = new FormateurHistoryRepository(),
        private readonly driveConfig = formateurDriveConfigService,
        private readonly users = new UserService(),
    ) {}

    async listForUser(userId: number): Promise<FormateurDocumentsDto> {
        const formateur = await this.requireFiche(userId);
        const [rows, totals] = await Promise.all([
            this.documents.findActiveByFormateur(formateur._id),
            this.documents.activeTotals(formateur._id),
        ]);
        return {
            documents: rows.map(toDto),
            quota: {
                count: totals.count,
                maxCount: MAX_DOCUMENTS_PER_FORMATEUR,
                bytes: totals.bytes,
                maxBytes: MAX_DOCUMENT_BYTES_PER_FORMATEUR,
                maxFileBytes: MAX_DOCUMENT_BYTES,
                allowedExtensions: DOCUMENT_EXTENSIONS,
            },
        };
    }

    async uploadForUser(userId: number, file?: Express.Multer.File): Promise<FormateurDocumentDto> {
        const formateur = await this.requireFiche(userId);
        const upload = await this.uniqueName(formateur._id, this.validateUpload(file));
        await this.assertQuota(formateur._id, upload.size);

        let document: FormateurDocument;
        try {
            document = await this.withDrive(async (drive) => {
                let folderId = await this.folderFor(drive, formateur);
                let uploaded;
                try {
                    uploaded = await drive.uploadFile(upload.name, upload.mimeType, upload.buffer, folderId);
                } catch (error) {
                    // Dossier mémorisé chez un précédent propriétaire (bascule de
                    // compte) ou supprimé à la main : on le recrée chez celui-ci.
                    if (!isDriveNotFound(error) || !formateur.drive_folder_id) throw error;
                    folderId = await this.folderFor(drive, { ...formateur, drive_folder_id: null });
                    uploaded = await drive.uploadFile(upload.name, upload.mimeType, upload.buffer, folderId);
                }
                try {
                    return await this.documents.create({
                        formateur_id: formateur._id,
                        name: upload.name,
                        mime_type: upload.mimeType,
                        size: upload.size,
                        drive_file_id: uploaded.id,
                        drive_folder_id: folderId,
                        uploaded_by: 'formateur',
                        uploaded_by_user_id: null,
                    });
                } catch (error) {
                    // Le fichier est déjà sur le Drive : on le retire pour ne pas laisser
                    // un document absent des listes et impossible à supprimer.
                    await drive.deleteFile(uploaded.id).catch((cleanupError: unknown) => {
                        logger.warn(
                            { err: cleanupError, driveFileId: uploaded.id },
                            '[FormateurDocuments] Fichier orphelin non retiré du Drive',
                        );
                    });
                    throw error;
                }
            });
        } catch (error) {
            if (isHttpError(error)) throw error;
            logger.error({ err: error, formateurId: formateur._id }, '[FormateurDocuments] Dépôt impossible');
            throw this.unavailable();
        }

        await this.history.record({
            formateur_id: formateur._id,
            action: 'document_uploaded',
            note: `Document « ${upload.name} » déposé (${formatSize(upload.size)})`,
        });
        return toDto(document);
    }

    async downloadForUser(userId: number, documentId: string): Promise<FormateurDocumentDownload> {
        const formateur = await this.requireFiche(userId);
        const document = await this.requireOwnDocument(formateur, documentId);

        try {
            const file = await this.withDrive((drive) => drive.downloadFile(document.drive_file_id));
            return { buffer: file.buffer, mimeType: document.mime_type, name: document.name };
        } catch (error) {
            if (isDriveNotFound(error)) {
                throw httpError(
                    410,
                    'file_missing',
                    'Ce document n’est plus disponible dans le stockage. Prévenez le service pédagogique.',
                );
            }
            if (isHttpError(error)) throw error;
            logger.error({ err: error, documentId: document._id }, '[FormateurDocuments] Téléchargement impossible');
            throw this.unavailable();
        }
    }

    async deleteForUser(userId: number, documentId: string): Promise<void> {
        const formateur = await this.requireFiche(userId);
        const document = await this.requireOwnDocument(formateur, documentId);

        // Suppression logique d'abord : même si le Drive répond mal, le document
        // cesse d'être listé et téléchargeable, ce qui est le comportement promis.
        await this.documents.softDelete(document._id);
        try {
            await this.withDrive((drive) => drive.deleteFile(document.drive_file_id));
        } catch (error) {
            if (!isDriveNotFound(error)) {
                logger.warn(
                    { err: error, documentId: document._id, driveFileId: document.drive_file_id },
                    '[FormateurDocuments] Fichier non retiré du Drive, métadonnées supprimées',
                );
            }
        }

        await this.history.record({
            formateur_id: formateur._id,
            action: 'document_deleted',
            note: `Document « ${document.name} » supprimé`,
        });
    }

    /**
     * Exécute une opération Drive avec les jetons d'un propriétaire configuré.
     * Si son jeton Google est mort, le propriétaire suivant prend le relais
     * (liste ordonnée de `formateur_drive_config`). Toute autre panne donne un
     * message actionnable côté formateur.
     */
    private async withDrive<T>(operation: (drive: GoogleDriveService) => Promise<T>): Promise<T> {
        const owners = await this.driveConfig.resolveOwners();
        if (owners.length === 0) throw this.unavailable();

        let lastError: unknown;
        for (const owner of owners) {
            try {
                return await operation(this.driveFor(owner));
            } catch (error) {
                lastError = error;
                // Une panne qui n'est pas un jeton mort ne se règle pas en changeant
                // de compte : l'appelant décide du message (fichier absent → 410, etc.).
                if (!isDriveAuthError(error)) throw error;
                logger.warn(
                    { err: error, ownerUserId: owner.id },
                    '[FormateurDocuments] Jeton Google du propriétaire invalide, bascule sur le suivant',
                );
            }
        }

        logger.error({ err: lastError }, '[FormateurDocuments] Opération Drive impossible');
        throw this.unavailable();
    }

    private driveFor(owner: User): GoogleDriveService {
        return GoogleDriveService.fromTokens(
            { access_token: owner.oauthToken as string, refresh_token: owner.refreshToken ?? undefined },
            this.users.googleTokenPersister(owner.id),
        );
    }

    /** Conserve le dossier personnel du formateur sur sa fiche (deux appels Drive au premier dépôt seulement). */
    private async folderFor(drive: GoogleDriveService, formateur: Formateur): Promise<string> {
        if (formateur.drive_folder_id) return formateur.drive_folder_id;

        // Aucun dossier par défaut : le service pédagogique désigne le dossier
        // parent dans lequel sont créés les dossiers des formateurs. Sans lui,
        // mieux vaut refuser le dépôt que d'écrire à la racine du Drive.
        const config = await this.driveConfig.getConfig();
        const rootFolderId = config.rootFolderId;
        if (!rootFolderId) {
            throw httpError(
                503,
                'drive_unavailable',
                'Le dossier de stockage des documents formateurs n’est pas configuré. Prévenez le service pédagogique.',
                true,
            );
        }

        const personName = `${formateur.name} (${formateur.email})`
            .replace(/[\\/]+/g, '-')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, FOLDER_NAME_MAX);
        let folderId: string;
        try {
            folderId = await this.folderNamed(drive, personName || formateur.email, rootFolderId);
        } catch (error) {
            if (isDriveNotFound(error)) {
                throw httpError(
                    503,
                    'drive_unavailable',
                    'Le dossier de stockage des documents formateurs est introuvable. Prévenez le service pédagogique.',
                    true,
                );
            }
            throw error;
        }

        await this.formateurs.update(formateur._id, { drive_folder_id: folderId });
        return folderId;
    }

    private async folderNamed(drive: GoogleDriveService, name: string, parent?: string): Promise<string> {
        const existing = await drive.findFolder(name, parent);
        if (existing) return existing.id;
        const created = await drive.createFolder(name, parent);
        logger.info({ name, parent, folderId: created.id }, '[FormateurDocuments] Dossier créé sur le Drive');
        return created.id;
    }

    /**
     * Deux fichiers du même nom dans un même dossier Drive sont permis (Drive
     * les accepte), mais rendraient la liste du formateur ambiguë. On suffixe
     * donc le nouveau venu (`… (2).pdf`) plutôt que de refuser le dépôt.
     */
    private async uniqueName(formateurId: string, upload: ValidatedUpload): Promise<ValidatedUpload> {
        const active = await this.documents.findActiveByFormateur(formateurId);
        const taken = new Set(active.map((document) => document.name.toLowerCase()));
        if (!taken.has(upload.name.toLowerCase())) return upload;

        const dot = upload.name.lastIndexOf('.');
        const stem = upload.name.slice(0, dot);
        const extension = upload.name.slice(dot);
        for (let index = 2; index < 1000; index += 1) {
            const candidate = `${stem} (${index})${extension}`;
            if (!taken.has(candidate.toLowerCase())) return { ...upload, name: candidate };
        }
        return { ...upload, name: `${stem} (${Date.now()})${extension}` };
    }

    private async assertQuota(formateurId: string, incomingBytes: number): Promise<void> {
        const totals = await this.documents.activeTotals(formateurId);
        if (totals.count >= MAX_DOCUMENTS_PER_FORMATEUR) {
            throw httpError(
                409,
                'quota_exceeded',
                `Vous avez atteint la limite de ${MAX_DOCUMENTS_PER_FORMATEUR} documents. Supprimez un fichier pour en déposer un nouveau.`,
            );
        }
        if (totals.bytes + incomingBytes > MAX_DOCUMENT_BYTES_PER_FORMATEUR) {
            throw httpError(
                409,
                'quota_exceeded',
                'Votre espace de dépôt est plein. Supprimez un fichier pour en déposer un nouveau.',
            );
        }
    }

    /** Valide la taille, l'extension et le nom ; le type MIME découle de l'extension. */
    private validateUpload(file?: Express.Multer.File): ValidatedUpload {
        if (!file || !file.buffer || file.size <= 0) {
            throw httpError(400, 'validation', 'Aucun fichier reçu');
        }
        if (file.size > MAX_DOCUMENT_BYTES) {
            throw httpError(413, 'file_too_large', 'Le fichier ne peut pas dépasser 20 Mo');
        }

        const original = file.originalname.split(/[\\/]/).pop() ?? '';
        const dot = original.lastIndexOf('.');
        const extension = dot > 0 ? original.slice(dot + 1).toLowerCase() : '';
        const mimeType = MIME_BY_EXTENSION[extension];
        if (!mimeType) {
            throw httpError(
                415,
                'unsupported_type',
                `Format non accepté. Formats autorisés : ${DOCUMENT_EXTENSIONS.join(', ')}.`,
            );
        }

        const stem = sanitizeFileStem(original.slice(0, dot));
        const safeStem = (stem || 'document').slice(0, Math.max(1, NAME_MAX - extension.length - 1));
        return { name: `${safeStem}.${extension}`, mimeType, size: file.size, buffer: file.buffer };
    }

    private async requireOwnDocument(formateur: Formateur, documentId: string): Promise<FormateurDocument> {
        const document = await this.documents.findActiveById(documentId);
        // Un document d'une autre fiche est indiscernable d'un id inconnu.
        if (!document || document.formateur_id !== formateur._id) {
            throw httpError(404, 'not_found', 'Document introuvable');
        }
        return document;
    }

    private async requireFiche(userId: number): Promise<Formateur> {
        const formateur = await this.formateurs.findByUserId(userId);
        if (!formateur) {
            throw httpError(403, 'no_formateur', 'Aucune fiche formateur n’est rattachée à ce compte');
        }
        return formateur;
    }

    private unavailable(): Error {
        return httpError(
            503,
            'drive_unavailable',
            'Le dépôt de documents est momentanément indisponible. Prévenez le service pédagogique.',
            true,
        );
    }
}
