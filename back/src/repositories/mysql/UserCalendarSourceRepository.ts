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
}

interface UserCalendarSourceRow {
    user_id: number;
    calendar_id: string;
    label: string;
    color: string | null;
}

function toSource(row: UserCalendarSourceRow): UserCalendarSource {
    return {
        userId: row.user_id,
        calendarId: row.calendar_id,
        label: row.label,
        color: row.color,
    };
}

export class UserCalendarSourceRepository {
    async findByUserId(userId: number): Promise<UserCalendarSource[]> {
        const rows = await query<UserCalendarSourceRow[]>(
            'SELECT user_id, calendar_id, label, color FROM user_calendar_sources WHERE user_id = ? ORDER BY created_at, calendar_id',
            [userId],
        );
        return rows.map(toSource);
    }

    /** Idempotent : relier deux fois le même calendrier rafraîchit son libellé/couleur. */
    async upsert(source: UserCalendarSource): Promise<void> {
        await query(
            `INSERT INTO user_calendar_sources (user_id, calendar_id, label, color)
             VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE label = VALUES(label), color = VALUES(color)`,
            [source.userId, source.calendarId, source.label, source.color],
        );
    }

    async remove(userId: number, calendarId: string): Promise<void> {
        await query('DELETE FROM user_calendar_sources WHERE user_id = ? AND calendar_id = ?', [userId, calendarId]);
    }
}
