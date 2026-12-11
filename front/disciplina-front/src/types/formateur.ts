/**
 * Référentiel des formateurs du Peda. Une fiche est partagée par toutes les
 * séances ; les séances antérieures à l'annuaire restent rattachées par e-mail.
 */
import type { SeanceMode, SeanceSite, SeanceValidationStatus } from './emargement'

export interface FormateurSessionStat {
  id: string
  nom: string
  degreeTitle: string | null
  seanceCount: number
  plannedMinutes: number
}

export interface FormateurStats {
  seanceCount: number
  /** Heures de cours planifiées (pause déjeuner exclue). */
  plannedMinutes: number
  sessionCount: number
  firstSeanceDate: string | null
  lastSeanceDate: string | null
  sessions: FormateurSessionStat[]
}

export interface FormateurAccount {
  /** Compte `users` lié, `null` tant que l'accès n'a pas été créé. */
  userId: number | null
}

export interface Formateur {
  id: string
  name: string
  email: string
  phone: string | null
  comment: string | null
  createdAt: string
  updatedAt: string
  account: FormateurAccount
  stats: FormateurStats
  /** Indisponibilités à venir (journées incluses). */
  unavailabilities: FormateurAvailability[]
}

export type FormateurChangeField = 'name' | 'email' | 'phone' | 'comment'

export interface FormateurChange {
  field: FormateurChangeField
  from: string | null
  to: string | null
}

export type FormateurHistoryAction =
  | 'formateur_created'
  | 'formateur_updated'
  | 'note'
  | 'formateur_deleted'
  | 'account_created'
  | 'account_password_reset'
  | 'account_deleted'
  | 'unavailability_created'
  | 'unavailability_deleted'
  | 'seance_forced'

export interface FormateurHistoryEntry {
  id: string
  at: string
  action: FormateurHistoryAction
  changes: FormateurChange[]
  note: string | null
  actorName: string | null
}

/**
 * Plage d'indisponibilité, journées **incluses** (`fromDate === toDate` pour
 * une journée). Déclarée par le formateur ou saisie par le Peda.
 */
export interface FormateurAvailability {
  id: string
  fromDate: string
  toDate: string
  reason: string | null
  createdBy: 'formateur' | 'peda'
  createdAt: string
}

/** Indisponibilités d'une fiche : renvoyées avec l'annuaire (`GET /api/formateurs`). */
export interface FormateurAvailabilityInput {
  fromDate: string
  /** Absent = même jour que `fromDate`. */
  toDate?: string | null
  reason?: string | null
}

export interface FormateurSeance {
  id: string
  date: string
  startTime: string
  endTime: string
  sessionId: string
  sessionNom: string
  degreeTitle: string | null
  module: string | null
  location: string | null
  site: SeanceSite
  mode: SeanceMode
  plannedMinutes: number
  validationStatus: SeanceValidationStatus
  /** Lien d'émargement recalculé par le backend à chaque lecture (jamais stocké). */
  emargementUrl: string
}

export interface FormateurDetail extends Formateur {
  seances: FormateurSeance[]
  history: FormateurHistoryEntry[]
}

export interface FormateurInput {
  name: string
  email: string
  phone: string | null
  comment: string | null
}

/**
 * Accueil de l'espace formateur (`GET /api/formateur/me`). La séance est celle
 * de l'annuaire, au même format que l'historique de la fiche Peda.
 */
export interface FormateurDashboard {
  formateur: { id: string; name: string; email: string }
  nextSeance: FormateurSeance | null
  upcomingSeanceCount: number
  pastSeanceCount: number
}

/** Calendrier de l'espace formateur (`GET /api/formateur/calendar?from&to`). */
export interface FormateurCalendar {
  fromDate: string
  toDate: string
  seances: FormateurSeance[]
  unavailabilities: FormateurAvailability[]
}

/** Document déposé dans « Mes documents » (métadonnées servies par le backend). */
export interface FormateurDocument {
  id: string
  name: string
  mimeType: string
  /** Taille en octets. */
  size: number
  uploadedBy: 'formateur' | 'peda'
  createdAt: string
}

export interface FormateurDocumentsQuota {
  count: number
  maxCount: number
  /** Volume total actif, en octets. */
  bytes: number
  maxBytes: number
  maxFileBytes: number
  allowedExtensions: string[]
}

/** Réponse de `GET /api/formateur/documents`. */
export interface FormateurDocuments {
  documents: FormateurDocument[]
  quota: FormateurDocumentsQuota
}
