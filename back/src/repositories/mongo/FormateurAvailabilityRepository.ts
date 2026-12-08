import { randomUUID } from 'crypto';
import { getModels } from '../../db/mongo/tenant';
import { FormateurAvailability } from '../../types/formateur.types';

export interface CreateFormateurAvailabilityInput {
    formateur_id: string;
    from_date: string;
    to_date: string;
    reason: string | null;
    created_by: string;
}

/**
 * Indisponibilités d'un formateur. Les plages sont lues en entier (elles sont
 * peu nombreuses) et filtrées en mémoire quand seule une fenêtre importe.
 */
export class FormateurAvailabilityRepository {
    async findByFormateur(formateurId: string): Promise<FormateurAvailability[]> {
        return getModels()
            .FormateurAvailability.find({ formateur_id: formateurId })
            .sort({ from_date: 1 })
            .lean() as unknown as Promise<FormateurAvailability[]>;
    }

    /**
     * Toutes les indisponibilités dont la plage touche `date` ou la suit :
     * base du DTO de l'annuaire, qui informe le sélecteur de formateur.
     */
    async findAllFrom(fromDate: string): Promise<FormateurAvailability[]> {
        return getModels()
            .FormateurAvailability.find({ to_date: { $gte: fromDate } })
            .sort({ from_date: 1 })
            .lean() as unknown as Promise<FormateurAvailability[]>;
    }

    /** Plage couvrant `date` (bornes incluses), ou `null`. */
    async findCovering(formateurId: string, date: string): Promise<FormateurAvailability | null> {
        return getModels()
            .FormateurAvailability.findOne({
                formateur_id: formateurId,
                from_date: { $lte: date },
                to_date: { $gte: date },
            })
            .lean() as unknown as Promise<FormateurAvailability | null>;
    }

    async findById(id: string): Promise<FormateurAvailability | null> {
        return getModels()
            .FormateurAvailability.findOne({ _id: id })
            .lean() as unknown as Promise<FormateurAvailability | null>;
    }

    async create(input: CreateFormateurAvailabilityInput): Promise<FormateurAvailability> {
        const doc = new (getModels().FormateurAvailability)({
            _id: randomUUID(),
            ...input,
            created_at: new Date(),
        });
        await doc.save();
        return doc.toObject() as FormateurAvailability;
    }

    async delete(id: string): Promise<boolean> {
        return (await getModels().FormateurAvailability.deleteOne({ _id: id })).deletedCount > 0;
    }

    /** Retire les indisponibilités d'une fiche supprimée (elles n'ont plus de sens). */
    async deleteByFormateur(formateurId: string): Promise<number> {
        const result = await getModels().FormateurAvailability.deleteMany({ formateur_id: formateurId });
        return result.deletedCount ?? 0;
    }
}
