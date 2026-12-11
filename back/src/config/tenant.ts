import { getRegion } from '../db/tenant';
import { env } from './env';
import type { Region } from '../types/tenant';

/**
 * Fuseau horaire IANA par tenant — source de vérité unique. Les fuseaux étaient
 * écrits en dur dans le code (`Indian/Reunion` côté backend, `Europe/Paris` par
 * défaut YouSign), ce qui décalait de 2-3 h tous les horaires du tenant
 * annemasse. Voir AUDIT_MULTITENANT.md (lot 1).
 */
export const TENANT_TIMEZONE: Record<Region, string> = {
    reunion: 'Indian/Reunion',
    annemasse: 'Europe/Paris',
};

/** Fuseau IANA du tenant courant, résolu via l'ALS de `db/tenant`. */
export function tenantTimezone(region: Region = getRegion()): string {
    return TENANT_TIMEZONE[region];
}

/**
 * Boîte d'envoi des mails « système » du tenant.
 *
 * Un seul process backend sert les deux tenants : `SYSTEM_MAIL_SENDER` ne peut
 * pas être suffixée par base comme une variable lue dans `users`. On expose donc
 * une surcharge explicite `SYSTEM_MAIL_SENDER_ANNEMASSE`, avec repli sur la
 * boîte historique (Réunion). Sans elle, un mail Annemasse partait de la boîte
 * Réunion — les RH Annemasse recevaient une communication à l'identité de
 * l'autre site (cf. #1297).
 */
export function tenantSystemMailSender(region: Region = getRegion()): string {
    if (region === 'annemasse' && env.SYSTEM_MAIL_SENDER_ANNEMASSE) {
        return env.SYSTEM_MAIL_SENDER_ANNEMASSE;
    }
    return env.SYSTEM_MAIL_SENDER;
}
