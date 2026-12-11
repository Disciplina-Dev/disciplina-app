import { FORMATEUR_DRIVE_CONFIG_ID } from '../../db/mongo/schemas/formateurDriveConfig.schema';
import { getModels } from '../../db/mongo/tenant';

export interface FormateurDriveConfig {
    /** Comptes staff candidats au stockage, dans l'ordre de préférence. */
    ownerUserIds: number[];
    /** Parent des dossiers personnels des formateurs ; `null` = non configuré (dépôts refusés). */
    rootFolderId: string | null;
}

function toConfig(doc: any): FormateurDriveConfig {
    return {
        ownerUserIds: Array.isArray(doc?.owner_user_ids) ? doc.owner_user_ids : [],
        rootFolderId: doc?.root_folder_id ?? null,
    };
}

/** Configuration unique par région du stockage des documents formateurs. */
export class FormateurDriveConfigRepository {
    async get(): Promise<FormateurDriveConfig> {
        const doc = await getModels().FormateurDriveConfig.findById(FORMATEUR_DRIVE_CONFIG_ID).lean();
        return toConfig(doc);
    }

    async save(config: FormateurDriveConfig, updatedBy: number | null = null): Promise<FormateurDriveConfig> {
        const doc = await getModels()
            .FormateurDriveConfig.findByIdAndUpdate(
                FORMATEUR_DRIVE_CONFIG_ID,
                {
                    _id: FORMATEUR_DRIVE_CONFIG_ID,
                    owner_user_ids: config.ownerUserIds,
                    root_folder_id: config.rootFolderId,
                    updated_by: updatedBy,
                    updated_at: new Date(),
                },
                { upsert: true, new: true, setDefaultsOnInsert: true },
            )
            .lean();
        return toConfig(doc);
    }
}
