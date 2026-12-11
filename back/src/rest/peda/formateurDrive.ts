import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { sendError } from '../shared/sendError';
import { formateurDriveConfigService } from '../../services/FormateurDriveConfigService';

/**
 * Stockage des documents formateurs (`AUDIT_FORMATEUR.md` §3.7) : les fichiers
 * sont écrits dans le Drive d'un compte staff, jamais dans un compte externe,
 * et jamais partagés publiquement. Cette configuration désigne les comptes
 * autorisés, dans l'ordre de bascule. L'écran de paramétrage (L4) reste à
 * construire ; la route permet déjà de fixer le propriétaire en attendant.
 */
export async function getFormateurDrive(req: AuthRequest, res: Response): Promise<void> {
    try {
        res.json(await formateurDriveConfigService.describeConfig());
    } catch (error) {
        sendError(res, error, 'Formateur drive config read failed');
    }
}

export async function putFormateurDrive(req: AuthRequest, res: Response): Promise<void> {
    try {
        await formateurDriveConfigService.saveConfig(req.body, req.user.id);
        res.json(await formateurDriveConfigService.describeConfig());
    } catch (error) {
        sendError(res, error, 'Formateur drive config update failed');
    }
}
