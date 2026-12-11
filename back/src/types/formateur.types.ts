/**
 * Référentiel des formateurs du Peda.
 *
 * Les séances gardent un snapshot `formateur_name` / `formateur_email` (la
 * feuille reste lisible si l'annuaire change) et pointent vers l'annuaire par
 * `formateur_id` quand la séance a été créée ou modifiée après l'ouverture de
 * cette section. Les séances plus anciennes restent rattachées par e-mail.
 */
export interface Formateur {
    _id: string;
    /** Nom affiché, tel que saisi par le Peda. */
    name: string;
    /** E-mail normalisé (minuscules, sans espaces) : clé de rattachement des séances. */
    email: string;
    phone: string | null;
    /** Commentaire libre du Peda (consignes, disponibilités…). */
    comment: string | null;
    /**
     * Compte `users` donnant accès à l'espace formateur (`JobRole.FORMATEUR`).
     * `null` = fiche sans accès : le formateur n'existe que comme contact.
     * Unicité vérifiée côté service (pas d'index unique : Mongo n'accepte qu'un
     * seul `null` par index unique non sparse).
     */
    user_id: number | null;
    /**
     * Dossier Drive personnel du formateur (`<Nom> (<email>)`), créé sous le
     * dossier parent configuré par le Peda et mémorisé au premier dépôt pour
     * éviter des appels Drive à chaque envoi. `null` = dossier pas encore résolu.
     */
    drive_folder_id: string | null;
    created_by: number | null;
    created_at: Date | string;
    updated_at: Date | string;
}

/**
 * Document déposé par un formateur (« Mes documents »). Les métadonnées vivent
 * en base, le contenu dans le Drive du compte Peda qui stocke les dépôts :
 * aucun lien de partage n'est créé, la seule porte est le téléchargement
 * proxifié par le backend. La suppression est logique (`deleted_at`) et le
 * fichier est retiré du Drive au mieux.
 */
export interface FormateurDocument {
    _id: string;
    formateur_id: string;
    /** Nom d'origine assaini, utilisé pour l'affichage et le téléchargement. */
    name: string;
    /** Type MIME déduit de l'extension, jamais celui annoncé par le client. */
    mime_type: string;
    /** Taille en octets, telle qu'acceptée au dépôt. */
    size: number;
    drive_file_id: string;
    /** Dossier Drive qui contient le fichier (cache de la fiche ou dossier résolu). */
    drive_folder_id: string;
    /** `formateur` (dépôt depuis l'espace) ou `peda` (dépôt pour son compte). */
    uploaded_by: 'formateur' | 'peda';
    uploaded_by_user_id: number | null;
    created_at: Date | string;
    /** Suppression logique : le document n'est plus listé ni téléchargeable. */
    deleted_at: Date | string | null;
}

/**
 * Plage d'indisponibilité déclarée par un formateur : journées **incluses**
 * (`from_date` = `to_date` pour une seule journée), au format `YYYY-MM-DD`.
 * Les plages peuvent se chevaucher, la lecture les fusionne à l'affichage.
 */
export interface FormateurAvailability {
    _id: string;
    formateur_id: string;
    /** Premier jour indisponible, inclus. */
    from_date: string;
    /** Dernier jour indisponible, inclus. */
    to_date: string;
    /** Motif libre (≤ 200 caractères), facultatif. */
    reason: string | null;
    /** `formateur` (déclaration depuis l'espace) ou `users.id` (saisie par le Peda). */
    created_by: string;
    created_at: Date | string;
}

/** Champs tracés dans le journal d'une fiche formateur. */
export const FORMATEUR_CHANGE_FIELDS = ['name', 'email', 'phone', 'comment'] as const;
export type FormateurChangeField = (typeof FORMATEUR_CHANGE_FIELDS)[number];

export interface FormateurChange {
    field: FormateurChangeField;
    from: string | null;
    to: string | null;
}

export const FORMATEUR_HISTORY_ACTIONS = [
    'formateur_created',
    'formateur_updated',
    'note',
    'formateur_deleted',
    'account_created',
    'account_password_reset',
    'account_deleted',
    'unavailability_created',
    'unavailability_deleted',
    'seance_forced',
    'document_uploaded',
    'document_deleted',
] as const;
export type FormateurHistoryAction = (typeof FORMATEUR_HISTORY_ACTIONS)[number];

/**
 * Journal append-only : création, modifications de champs et notes libres du
 * Peda. Une note n'est jamais modifiée ni supprimée.
 */
export interface FormateurHistoryEntry {
    _id: string;
    formateur_id: string;
    action: FormateurHistoryAction;
    /** Diff des champs modifiés (`formateur_updated`), vide sinon. */
    changes: FormateurChange[];
    note: string | null;
    actor_id: number | null;
    actor_name: string | null;
    at: Date | string;
}
