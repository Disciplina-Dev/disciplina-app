import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import { FormateurService } from '../../services/FormateurService';
import { sendError } from '../shared/sendError';

const service = new FormateurService();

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
