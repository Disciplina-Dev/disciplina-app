import { RhKpiRepository } from '../repositories/mongo/RhKpiRepository';
import { UserRepository } from '../repositories/mysql/UserRepository';
import { RH_KPI_COLUMNS, RhKpiColumn, RhKpiMetrics, emptyRhMetrics } from '../types/rhKpi.types';
import { GoogleCalendarService } from '../external/google/calendar.service';
import { logger } from '../external/logger';

/** Bucket calendaire d'une date : année + mois (1-12) + semaine ISO (1-53). */
export interface DateBucket {
    year: number;
    month: number;
    week: number;
}

/** Numéro de semaine ISO 8601 d'une date (1-53). */
function isoWeek(date: Date): number {
    const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
    // Jeudi de la semaine courante détermine l'année/semaine ISO.
    const day = (d.getUTCDay() + 6) % 7; // lundi=0
    d.setUTCDate(d.getUTCDate() - day + 3);
    const firstThursday = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    const firstDay = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDay + 3);
    return 1 + Math.round((d.getTime() - firstThursday.getTime()) / (7 * 86_400_000));
}

/** Découpe une date (locale serveur) en bucket année/mois/semaine. */
export function bucketOf(date: Date): DateBucket {
    return { year: date.getFullYear(), month: date.getMonth() + 1, week: isoWeek(date) };
}

// ── Structures de sortie agrégées ──────────────────────────────────────────
export interface RhKpiUserMetrics {
    userId: number;
    userName: string;
    /** Secteur (snapshot) auquel se rattachent ces compteurs ; '' = inconnu/global. */
    sector: string;
    metrics: RhKpiMetrics;
}
export interface RhKpiWeek {
    week: number;
    month: number;
    totals: RhKpiMetrics;
    users: RhKpiUserMetrics[];
}
export interface RhKpiReport {
    year: number;
    /** 'self' = uniquement le RH courant, 'all' = somme de tous les RH. */
    scope: 'self' | 'all';
    weeks: RhKpiWeek[];
}

function addInto(target: RhKpiMetrics, row: Record<RhKpiColumn, number>): void {
    for (const c of RH_KPI_COLUMNS) target[c] += Number(row[c]) || 0;
}

/**
 * Profondeur de recherche d'un rendez-vous antérieur du même invité.
 * Au-delà, le candidat est considéré comme nouveau : on ne remonte pas tout
 * l'historique Google, la règle « premier rendez-vous » vise les doublons proches
 * (reports, doubles réservations, 2ᵉ entretien).
 */
const KPI_EMAIL_LOOKBACK_MS = 2 * 365 * 86_400_000;

export class RhKpiService {
    private repo = new RhKpiRepository();
    private users = new UserRepository();

    /**
     * Vrai si `startIso` correspond au premier rendez-vous (par date de début) de cet
     * email d'invité — donc le seul à compter dans les KPI RH (placé, venu, pas venu,
     * reporté, décliné). Évite de compter deux fois un candidat qui a plusieurs
     * créneaux et de fausser la catégorie de présence.
     *
     * Sans email invité, aucun dédoublonnage n'est possible → toujours vrai.
     * La recherche porte sur l'agenda du propriétaire du créneau (là où vivent les
     * événements) **et sur ses calendriers Google liés** : sinon un rendez-vous posé
     * sur un calendrier secondaire échapperait au dédoublonnage.
     * Best-effort : si la recherche Google échoue, on ne bloque pas la saisie.
     */
    async isFirstMeetingForEmail(
        calendar: Pick<GoogleCalendarService, 'listEventsByAttendeeEmail'>,
        email: string | undefined,
        startIso: string,
        exclude?: { calendarId: string; eventId: string },
        calendarIds: string[] = ['primary'],
    ): Promise<boolean> {
        const attendee = email?.trim();
        const startMs = Date.parse(startIso);
        if (!attendee || Number.isNaN(startMs)) return true;
        const fromIso = new Date(startMs - KPI_EMAIL_LOOKBACK_MS).toISOString();
        const toIso = new Date(startMs).toISOString();
        const ids = calendarIds.includes('primary') ? calendarIds : ['primary', ...calendarIds];
        for (const calendarId of ids) {
            try {
                const earlier = await calendar.listEventsByAttendeeEmail(attendee, fromIso, toIso, calendarId);
                const hasEarlier = earlier.some(
                    (e) =>
                        Date.parse(e.start) < startMs &&
                        !(exclude && exclude.calendarId === calendarId && exclude.eventId === e.id),
                );
                if (hasEarlier) return false;
            } catch (error) {
                logger.warn({ err: error, calendarId }, 'KPI email dedupe lookup failed');
            }
        }
        return true;
    }

    /** Incrémente/décrémente des compteurs au bucket de `date`. Best-effort : ne jette jamais. */
    async bump(
        userId: number,
        sector: string | undefined,
        date: Date,
        deltas: Partial<Record<RhKpiColumn, number>>,
    ): Promise<void> {
        try {
            const { year, month, week } = bucketOf(date);
            await this.repo.bump(userId, sector ?? '', year, month, week, deltas);
        } catch (err) {
            logger.error({ err, userId, sector, deltas }, 'rh_kpi bump failed');
        }
    }

    async getAvailableYears(): Promise<number[]> {
        return this.repo.getAvailableYears();
    }

    /**
     * Rapport hebdomadaire d'une année. `scopeUserIds` undefined = tous les RH (somme),
     * sinon restreint à ces utilisateurs. Le front dérive mois/an par agrégation des semaines.
     */
    async getReport(year: number, scopeUserIds?: number[]): Promise<RhKpiReport> {
        const rows = await this.repo.findWeekly(year, scopeUserIds);
        // Noms d'affichage résolus depuis MySQL (les users n'ont pas migré).
        // Actifs uniquement : même sémantique que l'ancien INNER JOIN, les
        // buckets d'un user supprimé sortaient du rapport.
        const nameById = new Map<number, string>();
        if (rows.length > 0) {
            const ids = [...new Set(rows.map((r) => r.user_id))];
            for (const u of await this.users.findByIds(ids)) {
                nameById.set(u.id, `${u.first_name} ${u.last_name}`);
            }
        }
        const byWeek = new Map<number, RhKpiWeek>();
        for (const r of rows) {
            const userName = nameById.get(r.user_id);
            if (userName === undefined) continue;
            let wk = byWeek.get(r.week);
            if (!wk) {
                wk = { week: r.week, month: r.month, totals: emptyRhMetrics(), users: [] };
                byWeek.set(r.week, wk);
            }
            addInto(wk.totals, r);
            // Une entrée par (utilisateur × secteur) : le front agrège en général,
            // par secteur ou par RH/responsable selon le filtre choisi.
            wk.users.push({
                userId: r.user_id,
                userName,
                sector: r.sector ?? '',
                metrics: RH_KPI_COLUMNS.reduce((acc, c) => {
                    acc[c] = Number(r[c]) || 0;
                    return acc;
                }, emptyRhMetrics()),
            });
        }
        for (const wk of byWeek.values()) {
            wk.users.sort((a, b) => a.userName.localeCompare(b.userName));
        }
        return {
            year,
            scope: scopeUserIds ? 'self' : 'all',
            weeks: [...byWeek.values()].sort((a, b) => a.week - b.week),
        };
    }
}
