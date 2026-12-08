import { env } from '../config/env';
import { buildSeanceToken, SeanceTokenKind } from './emargementTokens';

interface SeanceLinkSource {
    _id: string;
    token_secret: string;
}

export interface SeanceLinks {
    formateurUrl: string;
    qrUrl: string;
}

/**
 * URLs de capacité d'une séance, dérivées **à la lecture** : aucun jeton brut
 * n'est stocké. Un renvoi d'invitation qui tourne `token_secret` ne laisse donc
 * jamais de lien mort dans l'espace formateur.
 */
function capabilityUrl(seance: SeanceLinkSource, kind: SeanceTokenKind, path: string): string {
    const base = env.FRONTEND_BASE_URL.replace(/\/$/, '');
    return `${base}/${path}/${encodeURIComponent(buildSeanceToken(seance, kind))}`;
}

/** Lien d'émargement du formateur (gestion de la feuille et signature). */
export function seanceFormateurUrl(seance: SeanceLinkSource): string {
    return capabilityUrl(seance, 'formateur', 'emargement/formateur');
}

/** Lien du QR code alternant (confirmation de présence). */
export function seanceQrUrl(seance: SeanceLinkSource): string {
    return capabilityUrl(seance, 'qr', 'emargement/sign');
}

export function seanceLinks(seance: SeanceLinkSource): SeanceLinks {
    return {
        formateurUrl: seanceFormateurUrl(seance),
        qrUrl: seanceQrUrl(seance),
    };
}
