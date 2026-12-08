/**
 * Grille de calendrier mensuel, partagée par les vues Peda et formateur.
 *
 * La semaine commence le lundi et les clés de jour sont des `YYYY-MM-DD` en
 * heure **locale** : une date de séance est une journée civile, jamais un
 * instant UTC (un formateur itinérant la verrait glisser d'un jour).
 */

export const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']

export const MONTHS = [
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
  'Juin',
  'Juillet',
  'Août',
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
]

export function startOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

/** Lundi = 0 … Dimanche = 6 */
export function mondayIndex(d: Date): number {
  return (d.getDay() + 6) % 7
}

export function startOfWeek(d: Date): Date {
  const x = startOfDay(d)
  x.setDate(x.getDate() - mondayIndex(x))
  return x
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

export function addMonths(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth() + n, 1)
}

/** Clé `YYYY-MM-DD` d'une date, dans le fuseau local. */
export function ymd(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

/** Grille du mois : 6 semaines de 7 jours, du lundi au dimanche. */
export function buildMonthGrid(year: number, month: number): Date[] {
  const gridStart = startOfWeek(new Date(year, month, 1))
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
}
