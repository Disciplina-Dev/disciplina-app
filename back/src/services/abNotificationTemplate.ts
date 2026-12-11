import { getRegion } from '../db/tenant';
import { tenantDocuments } from '../config/tenantDocuments';
import { escapeHtml } from './html';
import type { Region } from '../types/tenant';

export interface NewAbNotificationEmailInput {
    /** Nom de l'entreprise portée par l'AB. */
    companyName: string;
    /** Nombre de postes créés par l'AB (offres de matching). */
    offerCount: number;
    /** Id de l'AB, cible du bouton « Voir les candidats ». */
    analysisId: string;
    /** URL de base du front (le même host sert les deux tenants). */
    frontendBaseUrl: string;
    /** Nom du destinataire, s'il est connu. */
    recipientName?: string;
    /** Tenant courant ; résolu via l'ALS par défaut. */
    region?: Region;
}

export interface NewAbNotificationEmail {
    subject: string;
    html: string;
    text: string;
}

function positionsLabel(offerCount: number): string {
    return `${offerCount} poste${offerCount > 1 ? 's' : ''}`;
}

/**
 * Mail « Nouvelle Analyse du Besoin » envoyé aux RH du secteur de l'AB.
 *
 * L'identité visuelle (couleur de marque, signature) est celle du tenant
 * courant : sans cela, un RH Annemasse recevait le bleu et la signature
 * Réunion — le mail semblait venir de l'autre site (cf. #1297).
 */
export function buildNewAbNotificationEmail(input: NewAbNotificationEmailInput): NewAbNotificationEmail {
    const region = input.region ?? getRegion();
    const { brandColor, legal } = tenantDocuments(region);
    const companyName = escapeHtml(input.companyName);
    const recipientName = escapeHtml(input.recipientName?.trim() ?? '');
    const positions = positionsLabel(input.offerCount);
    const matchingUrl = `${input.frontendBaseUrl.replace(/\/$/, '')}/rh/matching?needsAnalysis=${encodeURIComponent(
        input.analysisId,
    )}`;
    const greeting = recipientName ? `Bonjour ${recipientName},` : 'Bonjour,';
    const signature = `L'équipe ${legal.companyName}`;

    return {
        subject: `Nouvelle Analyse du Besoin — ${input.companyName}`,
        html: `
                        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
                            <p>${greeting}</p>
                            <p>Une nouvelle Analyse du Besoin en recrutement a été initiée par l'équipe commerciale.</p>
                            <p><strong>${companyName}</strong> — ${positions} à pourvoir</p>
                            <p style="margin-top: 20px;">
                                <a href="${matchingUrl}"
                                   style="display: inline-block; background: ${brandColor}; color: #fff; padding: 10px 20px; border-radius: 8px; text-decoration: none; font-weight: 600;">
                                    Voir les candidats
                                </a>
                            </p>
                            <br />
                            <p style="margin-bottom: 0;">Cordialement,</p>
                            <p style="margin-top: 4px; font-weight: bold; color: ${brandColor};">${signature}</p>
                        </div>
                    `,
        text: `${greeting}\n\nUne nouvelle Analyse du Besoin en recrutement a été initiée par l'équipe commerciale.\n\n${input.companyName} — ${positions} à pourvoir\n\nAccéder au matching : ${matchingUrl}\n\nCordialement,\n${signature}`,
    };
}
