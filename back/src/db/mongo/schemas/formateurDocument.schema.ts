import mongoose, { Schema, model, Document } from 'mongoose';
import { FormateurDocument } from '../../../types/formateur.types';

/**
 * Documents déposés par un formateur (« Mes documents »). Le contenu reste
 * dans le Drive du compte Peda qui stocke les dépôts ; cette collection ne
 * porte que les métadonnées, ce qui permet de lister sans appeler Drive et
 * de garder l'auteur et la date du dépôt. `deleted_at` matérialise la
 * suppression logique (le fichier n'est plus listé ni servi).
 */
const formateurDocumentSchema = new Schema<FormateurDocument & Document>(
    {
        _id: { type: String },
        formateur_id: { type: String, required: true },
        name: { type: String, required: true },
        mime_type: { type: String, required: true },
        size: { type: Number, required: true },
        drive_file_id: { type: String, required: true },
        drive_folder_id: { type: String, required: true },
        uploaded_by: { type: String, required: true },
        uploaded_by_user_id: { type: Number, default: null },
        created_at: { type: Date, required: true },
        deleted_at: { type: Date, default: null },
    },
    { collection: 'formateur_documents' },
);

formateurDocumentSchema.index({ formateur_id: 1, created_at: -1 });
formateurDocumentSchema.index({ drive_file_id: 1 });

export const FormateurDocumentModel =
    mongoose.models.FormateurDocument ||
    model<FormateurDocument & Document>('FormateurDocument', formateurDocumentSchema);
