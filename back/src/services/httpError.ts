/**
 * Erreur métier portant un statut HTTP et un code stable (lu par le front).
 * Reste une `Error` simple (pas de classe custom, cf. CONVENTION.md).
 *
 * `expose` force `sendError` à transmettre le message même pour un statut 5xx :
 * réservé aux erreurs dont le texte est **écrit pour l'utilisateur** (une panne
 * externe à expliquer, pas un détail interne).
 */
export function httpError(status: number, code: string, message: string, expose = false): Error {
    return Object.assign(new Error(message), { status, code, expose });
}
