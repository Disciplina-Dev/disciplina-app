import mongoose, { Schema, model, Document } from 'mongoose';
import { FormateurAvailability } from '../../../types/formateur.types';

/**
 * Indisponibilités déclarées par un formateur (journées entières, bornes
 * incluses). Aucun index unique : deux plages peuvent se chevaucher, la
 * lecture les fusionne. `created_by` vaut `formateur` quand la déclaration
 * vient de l'espace, sinon l'identifiant `users.id` du Peda qui l'a saisie.
 */
const formateurAvailabilitySchema = new Schema<FormateurAvailability & Document>(
    {
        _id: { type: String },
        formateur_id: { type: String, required: true },
        from_date: { type: String, required: true },
        to_date: { type: String, required: true },
        reason: { type: String, default: null },
        created_by: { type: String, required: true },
        created_at: { type: Date, required: true },
    },
    { collection: 'formateur_availability' },
);

formateurAvailabilitySchema.index({ formateur_id: 1, from_date: -1 });
formateurAvailabilitySchema.index({ formateur_id: 1, to_date: 1 });

export const FormateurAvailabilityModel =
    mongoose.models.FormateurAvailability ||
    model<FormateurAvailability & Document>('FormateurAvailability', formateurAvailabilitySchema);
