import { JobRole, User } from '../types/user.types';
import {
    FormateurDriveConfig,
    FormateurDriveConfigRepository,
} from '../repositories/mongo/FormateurDriveConfigRepository';
import { UserService } from './UserService';
import { httpError } from './httpError';

/** Rôles staff autorisés à héberger les documents des formateurs. */
const OWNER_ROLES: JobRole[] = [JobRole.PEDA, JobRole.AD, JobRole.GESTION];

export interface FormateurDriveOwnerDto {
    id: number;
    /** `null` si le compte configuré n'existe plus (compte supprimé). */
    name: string | null;
    role: JobRole | null;
    googleConnected: boolean;
}

export interface FormateurDriveConfigDto {
    /** Comptes staff candidats au stockage, dans l'ordre de préférence. */
    ownerUserIds: number[];
    /** Parent des dossiers personnels des formateurs ; `null` = non configuré (dépôts refusés). */
    rootFolderId: string | null;
    /** État des propriétaires configurés, dans l'ordre. */
    owners: FormateurDriveOwnerDto[];
    /** Comptes éligibles au stockage (Peda, AD, Gestion), pour l'écran de paramétrage. */
    availableOwners: FormateurDriveOwnerDto[];
}

/**
 * Résolution du compte Peda qui stocke les documents des formateurs. Le Drive
 * d'un compte Google externe n'est pas admis dans le projet GCP : les dépôts
 * passent donc par le Drive d'un membre du staff, et jamais par un lien de
 * partage (le téléchargement est proxifié par le backend).
 *
 * La configuration (`formateur_drive_config`, une par région) porte une liste
 * **ordonnée** de propriétaires : le premier dont le Google est connecté
 * stocke, les suivants prennent le relais si son jeton est révoqué. Sans
 * configuration, le premier compte Peda connecté fait office de propriétaire :
 * les documents fonctionnent dès le premier dépôt, et l'écran de paramétrage
 * (`AUDIT_FORMATEUR.md` §3.8) pourra figer ce choix.
 */
export class FormateurDriveConfigService {
    private repo = new FormateurDriveConfigRepository();
    private users = new UserService();

    async getConfig(): Promise<FormateurDriveConfig> {
        return this.repo.get();
    }

    /** Configuration + état des propriétaires, pour l'écran de paramétrage (L4). */
    async describeConfig(): Promise<FormateurDriveConfigDto> {
        const [config, staff] = await Promise.all([this.repo.get(), this.users.findAll()]);
        const availableOwners: FormateurDriveOwnerDto[] = staff
            .filter((user) => OWNER_ROLES.includes(user.role))
            .map((user) => ({
                id: user.id,
                name: `${user.firstName} ${user.lastName}`.trim(),
                role: user.role,
                googleConnected: !!user.oauthToken,
            }));
        const byId = new Map(availableOwners.map((owner) => [owner.id, owner]));
        const owners = config.ownerUserIds.map(
            (id) => byId.get(id) ?? { id, name: null, role: null, googleConnected: false },
        );
        return {
            ownerUserIds: config.ownerUserIds,
            rootFolderId: config.rootFolderId,
            owners,
            availableOwners,
        };
    }

    /** Enregistre la liste des propriétaires et le dossier racine (écran Peda, §3.8). */
    async saveConfig(input: unknown, updatedBy: number | null = null): Promise<FormateurDriveConfig> {
        const data = (input ?? {}) as Record<string, unknown>;
        const rawIds = Array.isArray(data.ownerUserIds) ? data.ownerUserIds : [];

        const ownerUserIds: number[] = [];
        for (const value of rawIds) {
            const id = Number(value);
            if (!Number.isInteger(id) || id <= 0) {
                throw httpError(400, 'validation', 'Propriétaire de stockage invalide');
            }
            const user = await this.users.findById(id);
            if (!user || !OWNER_ROLES.includes(user.role)) {
                throw httpError(
                    400,
                    'validation',
                    'Propriétaire de stockage inconnu ou rôle non autorisé (Peda, AD, Gestion)',
                );
            }
            if (!ownerUserIds.includes(id)) ownerUserIds.push(id);
        }

        const rootFolderId = typeof data.rootFolderId === 'string' ? data.rootFolderId.trim() : '';
        return this.repo.save({ ownerUserIds, rootFolderId: rootFolderId || null }, updatedBy);
    }

    /**
     * Propriétaires candidats, dans l'ordre : configurés puis repli sur le
     * premier compte staff connecté. Les comptes sans jeton Google sont
     * écartés, et les comptes rafraîchissables passent devant (un access token
     * seul est presque toujours expiré).
     */
    async resolveOwners(): Promise<User[]> {
        const config = await this.repo.get();
        const owners: User[] = [];
        for (const id of config.ownerUserIds) {
            const user = await this.users.findById(id);
            if (user?.oauthToken && OWNER_ROLES.includes(user.role)) owners.push(user);
        }

        if (owners.length === 0) {
            const fallback = await this.users.findFirstGoogleConnectedUser(OWNER_ROLES);
            if (fallback?.oauthToken) owners.push(fallback);
        }

        return owners.sort((a, b) => Number(!!b.refreshToken) - Number(!!a.refreshToken));
    }
}

export const formateurDriveConfigService = new FormateurDriveConfigService();
