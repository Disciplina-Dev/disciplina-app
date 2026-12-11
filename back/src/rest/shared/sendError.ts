import type { Response } from 'express';
import { logger } from '../../external/logger';

/**
 * Réponse d'erreur commune aux contrôleurs REST : une erreur métier (`status`
 * posé par `services/httpError`) sort avec son code. Au-delà de 500, le message
 * n'est transmis que si l'erreur est marquée `expose` (texte rédigé pour
 * l'utilisateur) ; sinon il part au journal et le client reçoit un 500 générique
 * — jamais de détail interne.
 */
export function sendError(res: Response, error: unknown, context: string): void {
    const err = error as Error & { status?: number; code?: string; expose?: boolean };
    if (typeof err.status === 'number' && (err.status < 500 || err.expose)) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
    }
    logger.error({ err: error }, context);
    res.status(typeof err.status === 'number' ? err.status : 500).json({
        error: 'Une erreur interne est survenue',
        code: err.code ?? 'internal',
    });
}
