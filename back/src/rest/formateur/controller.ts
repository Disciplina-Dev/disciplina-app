import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { FormateurService } from '../../services/FormateurService';
import { FormateurDocumentService } from '../../services/FormateurDocumentService';
import { sendError } from '../shared/sendError';

const service = new FormateurService();
const documents = new FormateurDocumentService();

/**
 * Espace formateur. Toutes les lectures sont résolues par `req.user.id` — le
 * compte de connexion —, jamais par un identifiant d'URL : un formateur ne peut
 * donc pas consulter les données d'un autre, même en forgeant l'appel.
 */
export async function me(req: AuthRequest, res: Response): Promise<void> {
    try {
        res.json(await service.dashboardForUser(req.user.id));
    } catch (error) {
        sendError(res, error, 'Formateur dashboard failed');
    }
}

/** Séances et indisponibilités de la fenêtre demandée (`?from=…&to=…`). */
export async function calendar(req: AuthRequest, res: Response): Promise<void> {
    try {
        res.json(await service.calendarForUser(req.user.id, req.query.from, req.query.to));
    } catch (error) {
        sendError(res, error, 'Formateur calendar failed');
    }
}

export async function listAvailability(req: AuthRequest, res: Response): Promise<void> {
    try {
        res.json({ unavailabilities: await service.unavailabilitiesForUser(req.user.id) });
    } catch (error) {
        sendError(res, error, 'Formateur availability list failed');
    }
}

export async function createAvailability(req: AuthRequest, res: Response): Promise<void> {
    try {
        res.status(201).json({ unavailability: await service.createUnavailabilityForUser(req.user.id, req.body) });
    } catch (error) {
        sendError(res, error, 'Formateur availability creation failed');
    }
}

export async function deleteAvailability(req: AuthRequest, res: Response): Promise<void> {
    try {
        await service.deleteUnavailabilityForUser(req.user.id, String(req.params.id));
        res.status(204).end();
    } catch (error) {
        sendError(res, error, 'Formateur availability deletion failed');
    }
}

// ── Mes documents ────────────────────────────────────────────────────────

export async function listDocuments(req: AuthRequest, res: Response): Promise<void> {
    try {
        res.json(await documents.listForUser(req.user.id));
    } catch (error) {
        sendError(res, error, 'Formateur document list failed');
    }
}

export async function uploadDocument(req: AuthRequest, res: Response): Promise<void> {
    try {
        const file = (req as AuthRequest & { file?: Express.Multer.File }).file;
        res.status(201).json({ document: await documents.uploadForUser(req.user.id, file) });
    } catch (error) {
        sendError(res, error, 'Formateur document upload failed');
    }
}

/**
 * Téléchargement proxifié : le fichier ne sort que par cette route, jamais par
 * un lien Drive partagé. Il est servi en pièce jointe, type MIME figé au dépôt
 * et `nosniff`, pour qu'un contenu inattendu ne s'exécute pas dans le navigateur.
 */
export async function downloadDocument(req: AuthRequest, res: Response): Promise<void> {
    try {
        const file = await documents.downloadForUser(req.user.id, String(req.params.id));
        res.setHeader('Content-Type', file.mimeType);
        res.setHeader('Content-Disposition', attachmentHeader(file.name));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');
        res.send(file.buffer);
    } catch (error) {
        sendError(res, error, 'Formateur document download failed');
    }
}

export async function deleteDocument(req: AuthRequest, res: Response): Promise<void> {
    try {
        await documents.deleteForUser(req.user.id, String(req.params.id));
        res.status(204).end();
    } catch (error) {
        sendError(res, error, 'Formateur document deletion failed');
    }
}

/** Nom de fichier en pièce jointe, avec repli ASCII + `filename*` UTF-8. */
function attachmentHeader(name: string): string {
    const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '');
    return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
