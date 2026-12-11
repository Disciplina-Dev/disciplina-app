import { NextFunction, Response } from 'express';
import multer from 'multer';
import { logger } from '../../external/logger';
import { MAX_DOCUMENT_BYTES } from '../../services/FormateurDocumentService';
import { AuthRequest } from '../middleware/auth';

const MAX_LABEL = `${MAX_DOCUMENT_BYTES / (1024 * 1024)} Mo`;

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1 },
});

/**
 * Réception d'un fichier unique (champ `file`) pour « Mes documents ». Les
 * erreurs multer (taille, champ inattendu) sortent en 4xx avec un code stable,
 * pas en 500 générique : le formulaire doit pouvoir les expliquer.
 */
export function receiveDocumentFile(req: AuthRequest, res: Response, next: NextFunction): void {
    upload.single('file')(req, res, (error: unknown) => {
        if (!error) {
            next();
            return;
        }
        const code = (error as { code?: string }).code;
        if (code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({ error: `Le fichier ne peut pas dépasser ${MAX_LABEL}`, code: 'file_too_large' });
            return;
        }
        if (code === 'LIMIT_FILE_COUNT' || code === 'LIMIT_UNEXPECTED_FILE') {
            res.status(400).json({ error: 'Un seul fichier est attendu (champ « file »)', code: 'validation' });
            return;
        }
        logger.warn({ err: error }, 'Formateur document upload failed');
        res.status(400).json({ error: 'Fichier illisible', code: 'validation' });
    });
}
