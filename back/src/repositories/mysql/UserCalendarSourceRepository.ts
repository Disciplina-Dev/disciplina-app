import { randomBytes } from 'crypto';
import { query } from '../../db/mysql/connection';

/**
 * Calendrier Google secondaire qu'un utilisateur a explicitement lié à son
 * agenda interne (#1288). Le calendrier principal (`primary`) n'est jamais
 * stocké : il est toujours affiché.
 */
export interface UserCalendarSource {
    userId: number;
    /** Id Google Calendar (`…@group.calendar.google.com`, adresse du compte…). */
    calendarId: string;
    /** Libellé Google au moment de la liaison (l'API ne le renvoie pas à chaque lecture). */
    label: string;
    /** Couleur de fond Google (`#rrggbb`), affichée dans le panneau des agendas. */
    color: string | null;
    /** Rôle Google : seul `owner`/`writer` permet de poser un créneau. */
    accessRole: string;
    /** Clé opaque utilisée dans les liens de réservation (`?cal=…`). */
    shareKey: string;
}

interface UserCalendarSourceRow {
    user_id: number;
    calendar_id: string;
    label: string;
    color: string | null;
    access_role: string;
    share_key: string;
}

function toSource(row: UserCalendarSourceRow): UserCalendarSource {
    return {
        userId: row.user_id,
        calendarId: row.calendar_id,
        label: row.label,
        color: row.color,
        accessRole: row.access_role,
        shareKey: row.share_key,
    };
}

/** Clé opaque (12 hex) : jamais l'id Google dans une URL envoyée à un candidat. */
export function newCalendarShareKey(): string {
    return randomBytes(6).toString('hex');
}

const COLUMNS = 'user_id, calendar_id, label, color, access_role, share_key';

export class UserCalendarSourceRepository {
    async findByUserId(userId: number): Promise<UserCalendarSource[]> {
        const rows = await query<UserCalendarSourceRow[]>(
            `SELECT ${COLUMNS} FROM user_calendar_sources WHERE user_id = ? ORDER BY created_at, calendar_id`,
            [userId],
        );
        return rows.map(toSource);
    }

    /**
     * Idempotent : relier deux fois le même calendrier rafraîchit son libellé,
     * sa couleur et son rôle d'accès. La clé de partage reste stable (des liens
     * de réservation ont pu être envoyés avec).
     */
    async upsert(source: UserCalendarSource): Promise<void> {
        await query(
            `INSERT INTO user_calendar_sources (${COLUMNS})
             VALUES (?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE label = VALUES(label), color = VALUES(color), access_role = VALUES(access_role)`,
            [source.userId, source.calendarId, source.label, source.color, source.accessRole, source.shareKey],
        );
    }

    /** Calendrier lié d'un utilisateur à partir de la clé opaque d'un lien de réservation. */
    async findByShareKey(userId: number, shareKey: string): Promise<UserCalendarSource | null> {
        const rows = await query<UserCalendarSourceRow[]>(
            `SELECT ${COLUMNS} FROM user_calendar_sources WHERE user_id = ? AND share_key = ?`,
            [userId, shareKey],
        );
        return rows.length ? toSource(rows[0]) : null;
    }

    async remove(userId: number, calendarId: string): Promise<void> {
        await query('DELETE FROM user_calendar_sources WHERE user_id = ? AND calendar_id = ?', [userId, calendarId]);
    }
}
