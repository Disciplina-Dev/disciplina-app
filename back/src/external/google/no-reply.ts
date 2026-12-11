import { getRegion } from '../../db/tenant';
import { tenantDocuments } from '../../config/tenantDocuments';
import type { Region } from '../../types/tenant';
import { SendEmailOptions } from './types';

/** Adresse « ne pas répondre » par tenant (une par domaine de messagerie). */
export const NO_REPLY_ADDRESS = 'noreply@disciplina.re';
export const NO_REPLY_ADDRESS_ANNEMASSE = 'noreply@disciplina-annemasse.fr';

/** Pied de mail historique du tenant Réunion (conservé pour les appelants existants). */
export const NO_REPLY_FOOTER_TEXT = `\n\n---\nCeci est un message envoyé automatiquement par ${tenantDocuments('reunion').legal.companyName}. Merci de ne pas répondre à cet e-mail.`;
export const NO_REPLY_FOOTER_HTML = `<p style="font-size:12px;color:#6b7280;margin-top:24px;border-top:1px solid #e5e7eb;padding-top:12px;">Ceci est un message envoyé automatiquement par ${tenantDocuments('reunion').legal.companyName}. Merci de ne pas répondre à cet e-mail.</p>`;

/** Adresse « ne pas répondre » du tenant courant. */
export function noReplyAddress(region: Region = getRegion()): string {
    return region === 'annemasse' ? NO_REPLY_ADDRESS_ANNEMASSE : NO_REPLY_ADDRESS;
}

/**
 * Pied de mail et `Reply-To` du tenant courant : sans ça, un message Annemasse
 * renvoyait les réponses vers la boîte `@disciplina.re` (cf. #1297).
 */
export function withNoReply(options: SendEmailOptions, region: Region = getRegion()): SendEmailOptions {
    const companyName = tenantDocuments(region).legal.companyName;
    const footerText = `\n\n---\nCeci est un message envoyé automatiquement par ${companyName}. Merci de ne pas répondre à cet e-mail.`;
    const footerHtml = `<p style="font-size:12px;color:#6b7280;margin-top:24px;border-top:1px solid #e5e7eb;padding-top:12px;">Ceci est un message envoyé automatiquement par ${companyName}. Merci de ne pas répondre à cet e-mail.</p>`;
    return {
        ...options,
        replyTo: noReplyAddress(region),
        html: options.html.includes(footerHtml) ? options.html : `${options.html}${footerHtml}`,
        text: options.text.includes(footerText) ? options.text : `${options.text}${footerText}`,
    };
}
