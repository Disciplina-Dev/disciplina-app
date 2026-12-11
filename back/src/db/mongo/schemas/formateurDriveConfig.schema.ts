import mongoose, { Schema, model, Document } from 'mongoose';

/**
 * Configuration du stockage des documents formateurs, document unique par
 * région. `owner_user_ids` est une liste **ordonnée** de comptes staff dont le
 * Google est connecté : le premier disponible stocke les dépôts, les suivants
 * prennent le relais si son jeton est révoqué (départ, mot de passe changé).
 * `root_folder_id` est le dossier parent dans lequel sont créés les dossiers
 * des formateurs. Il n'y a **aucun dossier par défaut** : tant qu'il n'est pas
 * configuré, les dépôts sont refusés (503) plutôt que d'écrire à la racine du
 * Drive du propriétaire.
 */
export const FORMATEUR_DRIVE_CONFIG_ID = 'formateur_drive';

export interface FormateurDriveConfigDoc {
    _id: string;
    owner_user_ids: number[];
    root_folder_id: string | null;
    updated_by: number | null;
    updated_at: Date;
}

const formateurDriveConfigSchema = new Schema<FormateurDriveConfigDoc & Document>(
    {
        _id: { type: String, required: true },
        owner_user_ids: { type: [Number], default: [] },
        root_folder_id: { type: String, default: null },
        updated_by: { type: Number, default: null },
        updated_at: { type: Date, default: Date.now },
    },
    { collection: 'formateur_drive_config' },
);

export const FormateurDriveConfigModel =
    mongoose.models.FormateurDriveConfig ||
    model<FormateurDriveConfigDoc & Document>('FormateurDriveConfig', formateurDriveConfigSchema);
