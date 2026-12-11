import { randomUUID } from 'crypto';
import { getModels } from '../../db/mongo/tenant';
import { FormateurDocument } from '../../types/formateur.types';

export interface CreateFormateurDocumentInput {
    formateur_id: string;
    name: string;
    mime_type: string;
    size: number;
    drive_file_id: string;
    drive_folder_id: string;
    uploaded_by: 'formateur' | 'peda';
    uploaded_by_user_id: number | null;
}

export interface FormateurDocumentTotals {
    count: number;
    bytes: number;
}

/**
 * Métadonnées des documents formateurs. Le contenu n'est jamais stocké ici :
 * seuls le nom, le type, la taille et les identifiants Drive sont conservés,
 * pour lister sans interroger Drive et garder la trace des dépôts.
 */
export class FormateurDocumentRepository {
    /** Documents actifs (non supprimés) d'une fiche, du plus récent au plus ancien. */
    async findActiveByFormateur(formateurId: string): Promise<FormateurDocument[]> {
        return getModels()
            .FormateurDocument.find({ formateur_id: formateurId, deleted_at: null })
            .sort({ created_at: -1 })
            .lean() as unknown as Promise<FormateurDocument[]>;
    }

    async findActiveById(id: string): Promise<FormateurDocument | null> {
        return getModels()
            .FormateurDocument.findOne({ _id: id, deleted_at: null })
            .lean() as unknown as Promise<FormateurDocument | null>;
    }

    /** Compteurs du quota : nombre de documents et volume total actifs. */
    async activeTotals(formateurId: string): Promise<FormateurDocumentTotals> {
        const [row] = (await getModels()
            .FormateurDocument.aggregate([
                { $match: { formateur_id: formateurId, deleted_at: null } },
                { $group: { _id: null, count: { $sum: 1 }, bytes: { $sum: '$size' } } },
            ])
            .exec()) as Array<{ count: number; bytes: number }>;
        return { count: row?.count ?? 0, bytes: row?.bytes ?? 0 };
    }

    async create(input: CreateFormateurDocumentInput): Promise<FormateurDocument> {
        const doc = new (getModels().FormateurDocument)({
            _id: randomUUID(),
            ...input,
            created_at: new Date(),
            deleted_at: null,
        });
        await doc.save();
        return doc.toObject() as FormateurDocument;
    }

    /** Suppression logique : le document disparaît des listes et du téléchargement. */
    async softDelete(id: string): Promise<boolean> {
        const result = await getModels().FormateurDocument.updateOne(
            { _id: id, deleted_at: null },
            { $set: { deleted_at: new Date() } },
        );
        return (result.modifiedCount ?? 0) > 0;
    }

    /** Retire les métadonnées d'une fiche supprimée (le journal garde la trace). */
    async deleteByFormateur(formateurId: string): Promise<number> {
        const result = await getModels().FormateurDocument.deleteMany({ formateur_id: formateurId });
        return result.deletedCount ?? 0;
    }
}
