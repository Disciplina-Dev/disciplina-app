import { useSectors } from '@/hooks/useSectors'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import DOMPurify from 'dompurify'
import { IconAlert, IconCalendar, IconCheck, IconChevronDown, IconChevronLeft, IconChevronRight, IconClose, IconCopy, IconEdit, IconLink, IconLoader, IconLock, IconMail, IconMapPin, IconPlus, IconRepeat, IconSearch, IconSettings, IconShare, IconTrash, IconUser, IconUserCheck, IconUserRemove, IconUsers, IconVideo } from '@/components/ui/icons'
import {
  fetchMyBookingSettings, updateMyBookingSettings, bookingPublicUrl,
  fetchDayBlocks, createDayBlock, releaseDayBlockGroup, deleteDayBlockGroup,
  type BookingSettings, type WorkingHours, type DayBlock, type DayBlockScope,
} from '@/api/booking'
import { useAuthStore } from '@/store/authStore'
import { apiFetch } from '@/api/httpClient'
import { cleanHtml } from '@/services/sanitizeHtml'
import { useRhMailTemplatesStore } from '@/store/mailTemplatesStore'
import { fetchSectorSettings, type SectorSetting } from '@/api/sectorSettings'
import { normalizeUserSecteurForRegion } from '@/constants/secteurs'
import { useRegionStore } from '@/store/regionStore'
import { useGoogleOAuthPopup } from '@/hooks/useGoogleOAuthPopup'
import { useNavigate } from 'react-router-dom'
import CandidateQuickCreateModal from '@/components/rh/CandidateQuickCreateModal'
import {
  fetchCalendarEvents, fetchCalendarUsers, createCalendarEvent, updateCalendarEvent, deleteCalendarEvent,
  setEventAttendance, reportCalendarEvent, fetchAvailableCalendars, addCalendarSource, removeCalendarSource,
  CalendarNotConnectedError, calendarHex, DEFAULT_CALENDAR_HEX,
  type CalendarEvent, type CalendarEventInput, type CalendarUser, type CalendarSource, type AvailableCalendar,
  type Attendance,
} from '@/api/calendar'
import SegmentedControl from '@/components/ui/SegmentedControl'
import ChipGroup from '@/components/ui/ChipGroup'
import MultiSelectField from '@/components/ui/MultiSelectField'

type View = 'month' | 'week'
/** Event enrichi de son propriétaire (pour vue multi-agendas). */
type OwnedEvent = CalendarEvent & { ownerId: number }

/** Gris des créneaux occupés par l'entretien d'un RH du même secteur (#1241). */
const OCCUPATION_HEX = '#6B7280'

/** Couleur des cases déterminée uniquement par le statut : rouge = pas venu, vert = venu,
 * violet = reporté, noir = décliné, bleu = défaut ; gris = créneau bloqué par un collègue. */
function displayHex(e: OwnedEvent): string {
  return e.isOccupation ? OCCUPATION_HEX : calendarHex(e.attendance)
}

/** Le calendrier accepte-t-il des créneaux ? (rôle Google `owner`/`writer`) */
function isWritableSource(source: CalendarSource): boolean {
  return source.accessRole === 'owner' || source.accessRole === 'writer'
}

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim']
const MONTHS = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
]
const HOUR_PX = 48
const HOURS = Array.from({ length: 24 }, (_, h) => h)

/** Nom candidat déduit du titre de l'entretien (retire un préfixe « Entretien »). */
function candidateNameFromSummary(summary: string): string {
  return (summary ?? '').replace(/^\s*entretien\s*[-:–—]?\s*/i, '').trim()
}

/** Nom complet de l'invité (« Prénom Nom »), vide si aucun des deux champs n'est renseigné. */
function attendeeFullName(e: { attendeeFirstName?: string; attendeeLastName?: string }): string {
  return [e.attendeeFirstName, e.attendeeLastName].filter(Boolean).join(' ')
}

/** Minuscule + accents retirés : « Zoé » et « zoe » se correspondent. */
function foldQuery(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/** Correspondance recherche : email, prénom, nom ou nom complet de l'invité.
 * Les créneaux sans nom (antérieurs à l'ajout des champs) restent trouvables par email. */
function matchesAttendeeQuery(e: CalendarEvent, query: string): boolean {
  const q = foldQuery(query)
  if (!q) return false
  const values = [e.attendeeEmail, e.attendeeFirstName, e.attendeeLastName, attendeeFullName(e)]
  return values.some((value) => foldQuery(value ?? '').includes(q))
}

/** Lundi = 0 … Dimanche = 6 */
function mondayIndex(d: Date): number {
  return (d.getDay() + 6) % 7
}

function startOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

function startOfWeek(d: Date): Date {
  const x = startOfDay(d)
  x.setDate(x.getDate() - mondayIndex(x))
  return x
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function buildMonthGrid(year: number, month: number): Date[] {
  const gridStart = startOfWeek(new Date(year, month, 1))
  return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i))
}

function buildWeek(anchor: Date): Date[] {
  const start = startOfWeek(anchor)
  return Array.from({ length: 7 }, (_, i) => addDays(start, i))
}

function eventDate(e: CalendarEvent): Date {
  return startOfDay(new Date(e.start))
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
}

function minutesSinceMidnight(iso: string): number {
  const d = new Date(iso)
  return d.getHours() * 60 + d.getMinutes()
}

/** Construit une string locale "YYYY-MM-DDTHH:mm" → ISO (respecte le fuseau du navigateur). */
function localToISO(date: string, time: string): string {
  return new Date(`${date}T${time}`).toISOString()
}

function toDateInput(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function toTimeInput(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** « Lundi 12 novembre 2026 » à partir d'une date locale `YYYY-MM-DD`. */
function formatBlockDay(day: string): string {
  const label = new Date(`${day}T12:00:00`).toLocaleDateString('fr-FR', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  })
  return label.charAt(0).toUpperCase() + label.slice(1)
}

/** « Du lundi 12 au vendredi 23 novembre 2026 · 12 jours », ou le jour seul. */
function formatBlockPeriod(from: string, to: string): string {
  if (from === to) return formatBlockDay(from)
  const days = Math.round((Date.parse(`${to}T12:00:00`) - Date.parse(`${from}T12:00:00`)) / 86_400_000) + 1
  const format = (day: string, withYear: boolean) =>
    new Date(`${day}T12:00:00`).toLocaleDateString('fr-FR', {
      weekday: 'long', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}),
    })
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  return `Du ${format(from, !sameYear)} au ${format(to, true)} · ${days} jour${days > 1 ? 's' : ''}`
}

/** Le jour est-il bloqué pour moi ? (blocage qui s'applique à moi, non dérogé) */
function blocksMe(blocks: DayBlock[]): boolean {
  return blocks.some((b) => b.appliesToMe && (b.scope === 'SELF' || !b.releasedForMe))
}

/** Libellé court de la portée d'un blocage (infobulles, liste des périodes). */
function blockScopeLabel(scope: DayBlockScope, targetLabels: string[], targetCount = targetLabels.length): string {
  if (scope === 'SELF') return 'Moi'
  if (scope === 'ALL') return 'Tout le monde'
  if (scope === 'SECTOR') return targetLabels.length > 0 ? `Secteur ${targetLabels.join(', ')}` : 'Mon secteur'
  if (targetLabels.length === 1) return targetLabels[0]
  return `${targetCount} personne${targetCount > 1 ? 's' : ''}`
}

/** Infobulle listant les blocages d'un jour (portée, motif, auteur). */
function blocksTitle(blocks: DayBlock[]): string {
  return blocks
    .map((b) => {
      const status = b.appliesToMe ? (b.releasedForMe ? ' (disponible pour moi)' : '') : ' (ne vous concerne pas)'
      return `${blockScopeLabel(b.scope, b.targetLabels, b.targetCount)} — ${b.reason}${status}${b.createdByName ? ` · ${b.createdByName}` : ''}`
    })
    .join('\n')
}

/** Layout des events d'un jour en colonnes pour gérer les chevauchements. */
interface PositionedEvent { event: OwnedEvent; col: number; cols: number }
function layoutDay(events: OwnedEvent[]): PositionedEvent[] {
  const sorted = [...events].sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
  const result: PositionedEvent[] = []
  let cluster: OwnedEvent[] = []
  let clusterEnd = 0

  const flush = () => {
    const colsEnd: number[] = []
    const placed = cluster.map((ev) => {
      const s = minutesSinceMidnight(ev.start)
      let col = colsEnd.findIndex((end) => end <= s)
      if (col === -1) { col = colsEnd.length; colsEnd.push(0) }
      colsEnd[col] = minutesSinceMidnight(ev.end)
      return { event: ev, col }
    })
    const cols = colsEnd.length
    placed.forEach((p) => result.push({ ...p, cols }))
    cluster = []
    clusterEnd = 0
  }

  for (const ev of sorted) {
    const s = minutesSinceMidnight(ev.start)
    if (cluster.length && s >= clusterEnd) flush()
    cluster.push(ev)
    clusterEnd = Math.max(clusterEnd, minutesSinceMidnight(ev.end))
  }
  flush()
  return result
}

export default function Calendrier() {
  const selfId = Number(useAuthStore((s) => s.user?.id))
  const { connectGoogle, isLoading: isConnecting } = useGoogleOAuthPopup()

  const today = useMemo(() => startOfDay(new Date()), [])
  const [view, setView] = useState<View>('week')
  const [cursor, setCursor] = useState(today)
  const [events, setEvents] = useState<OwnedEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [notConnected, setNotConnected] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Agendas de collègues inaccessibles (compte Google non lié / accès expiré) : avertissement non bloquant.
  const [unavailableIds, setUnavailableIds] = useState<number[]>([])
  // Bannière fermée manuellement pour cette liste d'agendas (clé = ids triés) ; réapparaît si nouveaux échecs.
  const [dismissedKey, setDismissedKey] = useState<string | null>(null)
  const unavailableKey = unavailableIds.slice().sort().join(',')
  const [detail, setDetail] = useState<OwnedEvent | null>(null)
  const [editing, setEditing] = useState<{ event?: CalendarEvent; ownerId?: number; start?: Date; end?: Date } | null>(null)
  const [showBooking, setShowBooking] = useState(false)
  // Blocage de dates de l'agenda (pour soi ou pour tout le monde).
  const [showBlocks, setShowBlocks] = useState(false)
  const [blocks, setBlocks] = useState<DayBlock[]>([])
  const [blocksVersion, setBlocksVersion] = useState(0)
  // Candidat à créer depuis un entretien marqué « arrivé » (pré-rempli puis redirige vers sa fiche).
  const [createFromEvent, setCreateFromEvent] = useState<CalendarEvent | null>(null)
  const navigate = useNavigate()

  // Recherche par invité (email, nom, prénom) : highlight + quick-select.
  const [attendeeQuery, setAttendeeQuery] = useState('')
  const [showMatches, setShowMatches] = useState(false)
  const searchRef = useRef<HTMLDivElement>(null)
  type SearchScope = 'week' | 'month' | 'year'
  const [searchScope, setSearchScope] = useState<SearchScope>('month')
  const [showScopeMenu, setShowScopeMenu] = useState(false)
  const [searchEvents, setSearchEvents] = useState<OwnedEvent[]>([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchFetched, setSearchFetched] = useState(false)

  // Multi-agendas : liste des RH/responsables + ceux affichés.
  const [users, setUsers] = useState<CalendarUser[]>([])
  const [visible, setVisible] = useState<Set<number>>(new Set())
  // Calendriers secondaires liés à MON compte Google (#1288), et ceux affichés.
  const [showCalendars, setShowCalendars] = useState(false)
  const [visibleSources, setVisibleSources] = useState<Set<string>>(new Set())
  // Calendriers déjà vus : un calendrier nouvellement lié s'affiche par défaut sans
  // réactiver ceux que l'utilisateur a décochés.
  const seenSources = useRef<Set<string>>(new Set())

  const loadUsers = useCallback(async (preserveSelection = false) => {
    try {
      const list = await fetchCalendarUsers()
      setUsers(list)
      // Par défaut : son propre agenda + ceux des collègues partageant ≥ 1 secteur (connectés).
      // Après l'ajout/retrait d'un calendrier lié, on conserve la sélection en cours.
      if (!preserveSelection) {
        const self = list.find((u) => u.isSelf)
        const selfSectors = new Set(self?.sectors ?? [])
        const sameSector = (u: CalendarUser) => (u.sectors ?? []).some((s) => selfSectors.has(s))
        setVisible(new Set(list.filter((u) => u.connected && (u.isSelf || sameSector(u))).map((u) => u.id)))
      }
      // Calendriers liés : tous affichés au premier chargement, puis on respecte les choix.
      const selfSources = list.find((u) => u.isSelf)?.sources ?? []
      const sourceIds = new Set(selfSources.map((s) => s.calendarId))
      setVisibleSources((prev) => {
        const next = new Set([...prev].filter((id) => sourceIds.has(id)))
        for (const id of sourceIds) {
          if (!seenSources.current.has(id)) {
            seenSources.current.add(id)
            next.add(id)
          }
        }
        return next
      })
    } catch {
      /* géré via état notConnected au chargement des events */
    }
  }, [])

  useEffect(() => { void loadUsers() }, [loadUsers])

  // Self non connecté à Google → on invite à connecter plutôt qu'afficher une grille vide.
  const selfDisconnected = users.some((u) => u.isSelf && !u.connected)

  const toggleUser = (id: number) =>
    setVisible((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const toggleGroup = (ids: number[]) =>
    setVisible((prev) => {
      const areAllSelected = ids.every((id) => prev.has(id))
      const next = new Set(prev)
      ids.forEach((id) => (areAllSelected ? next.delete(id) : next.add(id)))
      return next
    })

  const toggleSource = (calendarId: string) =>
    setVisibleSources((prev) => {
      const next = new Set(prev)
      if (next.has(calendarId)) next.delete(calendarId)
      else next.add(calendarId)
      return next
    })

  const selfSources = users.find((u) => u.isSelf)?.sources ?? []

  const range = useMemo(() => {
    if (view === 'month') {
      const grid = buildMonthGrid(cursor.getFullYear(), cursor.getMonth())
      const max = new Date(grid[grid.length - 1]); max.setHours(23, 59, 59, 999)
      return { cells: grid, min: grid[0], max }
    }
    const week = buildWeek(cursor)
    const max = new Date(week[6]); max.setHours(23, 59, 59, 999)
    return { cells: week, min: week[0], max }
  }, [view, cursor])

  const visibleKey = useMemo(() => [...visible].sort().join(','), [visible])

  /** Masque les créneaux des calendriers liés que l'utilisateur a décochés. */
  const keepSource = useCallback(
    (e: CalendarEvent) => !e.calendarId || e.calendarId === 'primary' || visibleSources.has(e.calendarId),
    [visibleSources],
  )

  const load = useCallback(async () => {
    const ids = visibleKey ? visibleKey.split(',').map(Number) : []
    setLoading(true); setError(null); setNotConnected(false)
    try {
      const failed: number[] = []
      const perUser = await Promise.all(
        ids.map(async (id) => {
          // Un agenda en échec (409 non connecté ou erreur Google) ne doit jamais bloquer les autres.
          try {
            const evs = await fetchCalendarEvents(range.min, range.max, id === selfId ? undefined : id)
            return evs.map((e) => ({ ...e, ownerId: id }))
          } catch (err) {
            if (err instanceof CalendarNotConnectedError && id === selfId) setNotConnected(true)
            else failed.push(id)
            return []
          }
        }),
      )
      // Cumule les échecs (un rechargement sans erreur ne masque pas la bannière : fermeture via la croix).
      setUnavailableIds((prev) => (failed.length ? Array.from(new Set([...prev, ...failed])) : prev))
      const merged = perUser.flat()
      // Un créneau occupé par un entretien du secteur est renvoyé par l'agenda de
      // chaque RH concerné : on ne le garde qu'une fois (id `occupation-<n>` stable).
      // S'il est déjà affiché comme événement normal via l'agenda de son propriétaire
      // (collègue coché), l'entrée grise « occupé » fait doublon : on garde le vrai.
      const shownEvents = new Set(
        merged.filter((e) => !e.isOccupation).map((e) => `${e.ownerId}:${e.id}`),
      )
      const seenOccupations = new Set<string>()
      setEvents(
        merged.filter((e) => {
          if (!e.isOccupation) return true
          if (
            e.sourceEventId && e.occupationOwnerId != null
            && shownEvents.has(`${e.occupationOwnerId}:${e.sourceEventId}`)
          ) return false
          if (seenOccupations.has(e.id)) return false
          seenOccupations.add(e.id)
          return true
        }),
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erreur inconnue')
    } finally {
      setLoading(false)
    }
  }, [range.min, range.max, visibleKey, selfId])

  useEffect(() => { void load() }, [load])

  // Blocages de dates sur la plage affichée (les miens + ceux « pour tout le monde »).
  const blocksFrom = toDateInput(range.min)
  const blocksTo = toDateInput(range.max)
  useEffect(() => {
    let cancelled = false
    fetchDayBlocks(blocksFrom, blocksTo)
      .then((list) => { if (!cancelled) setBlocks(list) })
      .catch(() => { if (!cancelled) setBlocks([]) })
    return () => { cancelled = true }
  }, [blocksFrom, blocksTo, blocksVersion])

  const blocksByDay = useMemo(() => {
    const map = new Map<string, DayBlock[]>()
    for (const b of blocks) {
      const list = map.get(b.day)
      if (list) list.push(b); else map.set(b.day, [b])
    }
    return map
  }, [blocks])

  // Événements affichés : on masque les calendriers liés décochés sans refaire
  // d'appel Google à chaque case cochée.
  const displayEvents = useMemo(() => events.filter(keepSource), [events, keepSource])

  const eventsByDay = useMemo(() => {
    const map = new Map<string, OwnedEvent[]>()
    for (const e of displayEvents) {
      const key = eventDate(e).toDateString()
      const list = map.get(key)
      if (list) list.push(e); else map.set(key, [e])
    }
    return map
  }, [displayEvents])

  const shift = (delta: number) =>
    setCursor((c) => (view === 'month' ? new Date(c.getFullYear(), c.getMonth() + delta, 1) : addDays(c, delta * 7)))
  const goToday = () => setCursor(today)

  // Fermeture du dropdown quick-select / menu portée au clic hors champ.
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
        setShowMatches(false)
        setShowScopeMenu(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const searchRange = useMemo(() => {
    if (searchScope === 'week') {
      const week = buildWeek(cursor)
      const max = new Date(week[6]); max.setHours(23, 59, 59, 999)
      return { min: week[0], max }
    }
    if (searchScope === 'month') {
      const start = new Date(cursor.getFullYear(), cursor.getMonth(), 1); start.setHours(0, 0, 0, 0)
      const end = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0); end.setHours(23, 59, 59, 999)
      return { min: start, max: end }
    }
    const start = new Date(cursor.getFullYear(), 0, 1); start.setHours(0, 0, 0, 0)
    const end = new Date(cursor.getFullYear(), 11, 31); end.setHours(23, 59, 59, 999)
    return { min: start, max: end }
  }, [cursor, searchScope])

  const normalizedQuery = attendeeQuery.trim().toLowerCase()

  // Recherche étendue : fetch sur la portée configurée (week/month/year) dès qu'une requête est saisie.
  useEffect(() => {
    if (!normalizedQuery) { setSearchEvents([]); setSearchLoading(false); setSearchFetched(false); return }
    const ids = visibleKey ? visibleKey.split(',').map(Number).filter(Boolean) : []
    if (ids.length === 0) { setSearchEvents([]); setSearchFetched(true); return }
    let cancelled = false
    setSearchLoading(true)
    setSearchFetched(false)
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const perUser = await Promise.all(
            ids.map(async (id) => {
              try {
                const evs = await fetchCalendarEvents(searchRange.min, searchRange.max, id === selfId ? undefined : id)
                return evs.map((e) => ({ ...e, ownerId: id }))
              } catch {
                return []
              }
            }),
          )
          if (!cancelled) { setSearchEvents(perUser.flat()); setSearchLoading(false); setSearchFetched(true) }
        } catch {
          if (!cancelled) { setSearchLoading(false); setSearchFetched(true) }
        }
      })()
    }, 250)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [normalizedQuery, searchRange.min, searchRange.max, visibleKey, selfId])

  const matchedEvents = useMemo(() => {
    if (!normalizedQuery) return []
    const source = searchFetched ? searchEvents : displayEvents
    return [...source]
      .filter((e) => matchesAttendeeQuery(e, normalizedQuery) && keepSource(e))
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
  }, [displayEvents, searchEvents, searchFetched, normalizedQuery, keepSource])
  // Highlight only entries currently visible in the calendar grid.
  const matchedIds = useMemo(() => {
    if (!normalizedQuery) return new Set<string>()
    // If search scope matches current view range (or superset), highlight via filtered source intersect.
    // Simpler: highlight ids that exist in matchedEvents (non-visible ids won't be rendered anyway).
    return new Set(matchedEvents.map((e) => e.id))
  }, [matchedEvents, normalizedQuery])
  const jumpToEvent = (ev: OwnedEvent) => {
    setCursor(startOfDay(new Date(ev.start)))
    setDetail(ev)
    setShowMatches(false)
  }

  const headerLabel = view === 'month'
    ? `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}`
    : (() => {
        const w = buildWeek(cursor)
        return `${w[0].getDate()} ${MONTHS[w[0].getMonth()].slice(0, 4)}. – ${w[6].getDate()} ${MONTHS[w[6].getMonth()].slice(0, 4)}. ${w[6].getFullYear()}`
      })()

  const openCreate = (start: Date) => {
    const end = new Date(start); end.setHours(start.getHours() + 1)
    setEditing({ start, end })
  }

  return (
    <div className="flex h-full flex-col p-6">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-extrabold tracking-tight text-[var(--ds-text)]">Calendrier</h1>
          <p className="text-[13px] font-medium capitalize text-[var(--ds-text-subtle)]">{headerLabel}</p>
        </div>
        <div className="flex items-center gap-2">
          {/* View toggle */}
          <SegmentedControl
            label="Affichage du calendrier"
            tone="purple"
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: 'month' as View, label: 'Mois' },
              { value: 'week' as View, label: 'Semaine' },
            ]}
          />
          <button onClick={goToday} className="rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface)] px-3 py-2 text-[13px] font-bold text-[var(--ds-text-muted)] transition-colors hover:bg-[var(--ds-surface-sunken)]">
            Aujourd'hui
          </button>
          <div className="flex items-center gap-1">
            <button onClick={() => shift(-1)} className="rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface)] p-2 text-[var(--ds-text-muted)] transition-colors hover:bg-[var(--ds-surface-sunken)]" aria-label="Précédent">
              <IconChevronLeft width={18} height={18} />
            </button>
            <button onClick={() => shift(1)} className="rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface)] p-2 text-[var(--ds-text-muted)] transition-colors hover:bg-[var(--ds-surface-sunken)]" aria-label="Suivant">
              <IconChevronRight width={18} height={18} />
            </button>
          </div>
          <button onClick={() => setShowBlocks(true)} className="flex items-center gap-1.5 rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface)] px-3 py-2 text-[13px] font-bold text-[var(--ds-text-muted)] transition-colors hover:bg-[var(--ds-surface-sunken)]">
            <IconLock width={16} height={16} /> Bloquer des dates
          </button>
          <button onClick={() => setShowBooking(true)} className="flex items-center gap-1.5 rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface)] px-3 py-2 text-[13px] font-bold text-[var(--ds-text-muted)] transition-colors hover:bg-[var(--ds-surface-sunken)]">
            <IconShare width={16} height={16} /> Partager mon agenda
          </button>
          <button onClick={() => openCreate(new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate(), 9, 0))} className="flex items-center gap-1.5 rounded-[10px] bg-purple px-3 py-2 text-[13px] font-bold text-white transition-colors hover:bg-purple-dark">
            <IconPlus width={16} height={16} /> Créneau
          </button>
        </div>
      </div>

      {(notConnected || selfDisconnected) ? (
        <ConnectPrompt onConnect={connectGoogle} isConnecting={isConnecting} onDone={loadUsers} />
      ) : error ? (
        <div className="flex items-center gap-2 rounded-xl bg-[var(--ds-danger-bg)] p-3 text-[13px] text-[var(--ds-danger)]">
          <IconAlert width={16} height={16} /> {error}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          {unavailableIds.length > 0 && dismissedKey !== unavailableKey && (
            <div className="flex items-center gap-2 rounded-xl bg-[var(--ds-warning-bg)] p-3 text-[13px] font-semibold text-[var(--ds-warning)]">
              <IconAlert width={16} height={16} className="flex-shrink-0" />
              <span className="flex-1">
                {(() => {
                  const names = unavailableIds
                    .map((id) => users.find((u) => u.id === id))
                    .filter(Boolean)
                    .map((u) => `${u!.firstName} ${u!.lastName}`.trim())
                  return names.length
                    ? `Agenda${names.length > 1 ? 's' : ''} indisponible${names.length > 1 ? 's' : ''} : ${names.join(', ')} — compte Google non connecté ou accès expiré.`
                    : 'Certains agendas sont indisponibles (compte Google non connecté ou accès expiré).'
                })()}
              </span>
              <button
                onClick={() => setDismissedKey(unavailableKey)}
                className="flex-shrink-0 rounded-lg p-1 text-[var(--ds-warning)] transition-colors hover:bg-warning/10"
                aria-label="Fermer l'avertissement"
              >
                <IconClose width={15} height={15} />
              </button>
            </div>
          )}
          {/* Recherche par invité : email, nom ou prénom */}
          <div ref={searchRef} className="relative w-full max-w-sm self-start">
            <div className="flex items-center gap-2 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2 py-2 focus-within:border-purple">
              <IconSearch width={16} height={16} className="flex-shrink-0 text-[var(--ds-text-subtle)]" />
              <input
                value={attendeeQuery}
                onChange={(e) => { setAttendeeQuery(e.target.value); setShowMatches(true) }}
                onFocus={() => { if (normalizedQuery) setShowMatches(true) }}
                placeholder="Rechercher par nom ou email invité…"
                className="w-full bg-transparent text-[13px] outline-none placeholder:text-[var(--ds-text-subtle)]"
                aria-label="Rechercher un invité par nom ou email"
              />
              {attendeeQuery && (
                <button
                  onClick={() => { setAttendeeQuery(''); setShowMatches(false) }}
                  className="rounded p-0.5 text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)]"
                  aria-label="Effacer la recherche"
                >
                  <IconClose width={14} height={14} />
                </button>
              )}
              {normalizedQuery && !searchLoading && matchedEvents.length > 0 && (
                <span className="flex-shrink-0 rounded-full bg-[var(--ds-warning-bg)] px-2 py-0.5 text-[11px] font-bold text-[var(--ds-warning)]">
                  {matchedEvents.length}
                </span>
              )}
              {searchLoading && normalizedQuery && (
                <IconLoader width={14} height={14} className="flex-shrink-0 animate-spin text-[var(--ds-text-subtle)]" />
              )}
              <div className="relative flex-shrink-0">
                <button
                  onClick={() => setShowScopeMenu((v) => !v)}
                  className="flex items-center gap-1 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] px-2 py-1 text-[11px] font-bold text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-sunken)]"
                  aria-label="Configurer la portée de recherche"
                  title="Portée de recherche"
                >
                  <IconSettings width={12} height={12} />
                  <span className="hidden sm:inline">{searchScope === 'week' ? 'Semaine' : searchScope === 'month' ? 'Mois' : 'Année'}</span>
                  <IconChevronDown width={12} height={12} className={`transition-transform ${showScopeMenu ? 'rotate-180' : ''}`} />
                </button>
                {showScopeMenu && (
                  <div className="absolute right-0 z-40 mt-2 w-44 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-1 shadow-lg">
                    <p className="px-2 py-1 text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">Portée</p>
                    {(['week', 'month', 'year'] as const).map((scope) => (
                      <button
                        key={scope}
                        onClick={() => { setSearchScope(scope); setShowScopeMenu(false); if (normalizedQuery) setShowMatches(true) }}
                        className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-[13px] font-semibold ${searchScope === scope ? 'bg-purple text-white' : 'text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-sunken)]'}`}
                      >
                        {scope === 'week' ? 'Semaine' : scope === 'month' ? 'Mois' : 'Année'}
                        {searchScope === scope && <IconCheck width={14} height={14} />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
            {showMatches && normalizedQuery && (
              <div className="absolute left-0 right-0 z-30 mt-2 max-h-72 overflow-y-auto rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] shadow-lg">
                {searchLoading ? (
                  <div className="flex items-center justify-center gap-2 px-4 py-6 text-[13px] text-[var(--ds-text-subtle)]">
                    <IconLoader width={16} height={16} className="animate-spin" /> Recherche…
                  </div>
                ) : matchedEvents.length === 0 ? (
                  <p className="px-4 py-3 text-[13px] text-[var(--ds-text-subtle)]">Aucun résultat sur {searchScope === 'week' ? 'la semaine' : searchScope === 'month' ? 'le mois' : "l'année"}</p>
                ) : (
                  matchedEvents.map((e) => {
                    const start = new Date(e.start)
                    const owner = users.find((u) => u.id === e.ownerId)
                    const ownerLabel = owner ? `${owner.firstName} ${owner.lastName}`.trim() : `Agenda #${e.ownerId}`
                    // Nom et/ou email de l'invité : les créneaux historiques n'ont qu'un email.
                    const attendeeLabel = [attendeeFullName(e) || undefined, e.attendeeEmail].filter(Boolean).join(' · ')
                    return (
                      <button
                        key={`${e.ownerId}-${e.calendarId ?? 'primary'}-${e.id}`}
                        onClick={() => jumpToEvent(e)}
                        className="flex w-full flex-col gap-0.5 border-b border-[var(--ds-border)] px-4 py-2.5 text-left last:border-0 hover:bg-[var(--ds-warning-bg)]"
                      >
                        <span className="truncate text-[13px] font-semibold text-[var(--ds-text)]">{e.summary}</span>
                        <span className="truncate text-[12px] text-[var(--ds-text-subtle)]">
                          {attendeeLabel}{attendeeLabel ? ' • ' : ''}{start.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })} {formatTime(e.start)} – {formatTime(e.end)}
                        </span>
                        <span className="text-[11px] text-[var(--ds-text-subtle)]">{ownerLabel}</span>
                      </button>
                    )
                  })
                )}
              </div>
            )}
          </div>
          <div className="flex min-h-0 flex-1 gap-4">
          <AgendasPanel
            users={users}
            visible={visible}
            onToggle={toggleUser}
            onToggleGroup={toggleGroup}
            sources={selfSources}
            visibleSources={visibleSources}
            onToggleSource={toggleSource}
            onManageCalendars={() => setShowCalendars(true)}
          />
          <div className="relative flex-1 overflow-hidden rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)]">
            {loading && (
              <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--ds-surface)] backdrop-blur-[1px]">
                <IconLoader width={26} height={26} className="animate-spin text-purple" />
              </div>
            )}
            {view === 'month'
              ? <MonthView cells={range.cells} cursorMonth={cursor.getMonth()} today={today} eventsByDay={eventsByDay} onEvent={setDetail} highlightedIds={matchedIds} blocksByDay={blocksByDay} />
              : <WeekView days={range.cells} today={today} eventsByDay={eventsByDay} onEvent={setDetail} onSlot={openCreate} highlightedIds={matchedIds} blocksByDay={blocksByDay} />}
          </div>
          </div>
        </div>
      )}

      {detail && (detail.isOccupation ? (
        <OccupationModal
          event={detail}
          events={events}
          ownerName={(() => { const u = users.find((u) => u.id === detail.occupationOwnerId); return u ? `${u.firstName} ${u.lastName}`.trim() : undefined })()}
          onClose={() => setDetail(null)}
          // La présence ne change pas l'identité du créneau occupé : on ne recopie
          // que le statut, et on recharge les agendas pour rafraîchir la vue.
          onAttendance={(e) => { setDetail((d) => (d ? { ...d, attendance: e.attendance } : d)); void load() }}
          onArrived={(e) => { setDetail(null); setCreateFromEvent(e) }}
        />
      ) : (
        <EventModal
          event={detail}
          isOwn={detail.ownerId === selfId}
          ownerName={(() => { const u = users.find((u) => u.id === detail.ownerId); return u ? `${u.firstName} ${u.lastName}`.trim() : undefined })()}
          linkedLabel={detail.calendarId && detail.calendarId !== 'primary'
            ? selfSources.find((s) => s.calendarId === detail.calendarId)?.label
            : undefined}
          onClose={() => setDetail(null)}
          onEdit={() => { setEditing({ event: detail, ownerId: detail.ownerId }); setDetail(null) }}
          onAttendance={(e) => { setDetail((d) => (d ? { ...d, ...e } : d)); void load() }}
          onArrived={(e) => { setDetail(null); setCreateFromEvent(e) }}
        />
      ))}
      {createFromEvent && (
        <CandidateQuickCreateModal
          prefill={{
            // Nom saisi sur le créneau s'il existe, sinon déduit du titre (créneaux historiques).
            fullName: attendeeFullName(createFromEvent) || candidateNameFromSummary(createFromEvent.summary),
            email: createFromEvent.attendeeEmail ?? '',
          }}
          onClose={() => setCreateFromEvent(null)}
          onSaved={() => { void load() }}
          onCreated={(id) => { setCreateFromEvent(null); navigate(`/rh/candidats/${id}`) }}
        />
      )}
      {editing && (
        <EventForm
          event={editing.event}
          ownerId={editing.ownerId}
          users={users}
          selfId={selfId}
          defaultStart={editing.start}
          defaultEnd={editing.end}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); void load() }}
        />
      )}
      {showBooking && <BookingSettingsModal onClose={() => setShowBooking(false)} />}
      {showCalendars && (
        <LinkedCalendarsModal
          onClose={() => setShowCalendars(false)}
          onChanged={() => { void loadUsers(true); void load() }}
        />
      )}
      {showBlocks && (
        <DayBlocksModal
          users={users}
          onClose={() => setShowBlocks(false)}
          onChanged={() => setBlocksVersion((v) => v + 1)}
        />
      )}
    </div>
  )
}

const ISO_DAYS: { key: string; label: string }[] = [
  { key: '1', label: 'Lundi' }, { key: '2', label: 'Mardi' }, { key: '3', label: 'Mercredi' },
  { key: '4', label: 'Jeudi' }, { key: '5', label: 'Vendredi' }, { key: '6', label: 'Samedi' }, { key: '7', label: 'Dimanche' },
]

function BookingSettingsModal({ onClose }: { onClose: () => void }) {
  const [settings, setSettings] = useState<BookingSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  // Calendriers liés modifiables : cible possible des rendez-vous réservés.
  const [sources, setSources] = useState<CalendarSource[]>([])
  const mailTemplates = useRhMailTemplatesStore((s) => s.templates)
  const loadMailTemplates = useRhMailTemplatesStore((s) => s.load)

  useEffect(() => { loadMailTemplates() }, [loadMailTemplates])

  useEffect(() => {
    Promise.all([fetchMyBookingSettings(), fetchCalendarUsers()])
      .then(([settings, list]) => {
        setSettings(settings)
        setSources((list.find((u) => u.isSelf)?.sources ?? []).filter(isWritableSource))
      })
      .catch((e) => setErr(e instanceof Error ? e.message : 'Erreur'))
      .finally(() => setLoading(false))
  }, [])

  const patch = (p: Partial<BookingSettings>) => setSettings((s) => (s ? { ...s, ...p } : s))

  const setWindow = (day: string, idx: number, pos: 0 | 1, value: string) => {
    if (!settings) return
    const wh: WorkingHours = { ...settings.workingHours }
    const list = [...(wh[day] ?? [])]
    const win = [...list[idx]] as [string, string]
    win[pos] = value
    list[idx] = win
    wh[day] = list
    patch({ workingHours: wh })
  }
  const addWindow = (day: string) => {
    if (!settings) return
    const wh: WorkingHours = { ...settings.workingHours }
    wh[day] = [...(wh[day] ?? []), ['09:00', '12:00']]
    patch({ workingHours: wh })
  }
  const removeWindow = (day: string, idx: number) => {
    if (!settings) return
    const wh: WorkingHours = { ...settings.workingHours }
    wh[day] = (wh[day] ?? []).filter((_, i) => i !== idx)
    if (wh[day].length === 0) delete wh[day]
    patch({ workingHours: wh })
  }

  const save = async () => {
    if (!settings) return
    setBusy(true); setErr(null)
    try {
      const updated = await updateMyBookingSettings({
        enabled: settings.enabled, title: settings.title, location: settings.location,
        durationMin: settings.durationMin, bufferMin: settings.bufferMin,
        minNoticeHours: settings.minNoticeHours, maxDaysAhead: settings.maxDaysAhead,
        timezone: settings.timezone, workingHours: settings.workingHours,
        confirmationSubject: settings.confirmationSubject, confirmationBody: settings.confirmationBody,
        propositionSubject: settings.propositionSubject, propositionBody: settings.propositionBody,
        postponeSubject: settings.postponeSubject, postponeBody: settings.postponeBody,
        calendarId: settings.calendarId,
      })
      setSettings(updated)
      onClose()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Erreur'); setBusy(false)
    }
  }

  // Lien copié : cible le calendrier configuré (`?cal=`), pour que le candidat
  // réserve directement au bon endroit même si le réglage change plus tard.
  const publicUrl = settings
    ? bookingPublicUrl(
        settings.slug,
        sources.find((source) => source.calendarId === settings.calendarId)?.shareKey,
      )
    : ''

  const copyLink = async () => {
    if (!settings) return
    await navigator.clipboard.writeText(publicUrl)
    setCopied(true); setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-[var(--ds-surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[17px] font-extrabold text-[var(--ds-text)]">Partager mon agenda</h2>
          <button onClick={onClose} className="rounded-lg p-1 text-[var(--ds-text-subtle)] hover:bg-[var(--ds-surface-sunken)]"><IconClose width={18} height={18} /></button>
        </div>

        {loading ? (
          <div className="flex justify-center py-10"><IconLoader width={24} height={24} className="animate-spin text-purple" /></div>
        ) : !settings ? (
          <p className="text-[13px] text-[var(--ds-danger)]">{err ?? 'Erreur de chargement'}</p>
        ) : (
          <div className="space-y-4">
            {/* Lien public */}
            <div className="rounded-xl bg-purple-light/40 p-3">
              <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-purple">Lien public</p>
              <div className="flex items-center gap-2">
                <input readOnly value={publicUrl}
                  className="flex-1 truncate rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] px-3 py-2 text-[12px] text-[var(--ds-text-muted)] outline-none" />
                <button onClick={copyLink} className="flex items-center gap-1.5 rounded-lg bg-purple px-3 py-2 text-[12px] font-bold text-white hover:bg-purple-dark">
                  {copied ? <IconCheck width={14} height={14} /> : <IconCopy width={14} height={14} />} {copied ? 'Copié' : 'Copier'}
                </button>
              </div>
              <label className="mt-2 flex items-center gap-2 text-[12px] font-semibold text-[var(--ds-text-muted)]">
                <input type="checkbox" checked={settings.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
                Réservation activée
              </label>
            </div>

            {/* Détails du RDV */}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Titre du rendez-vous" className="col-span-2">
                <input value={settings.title} onChange={(e) => patch({ title: e.target.value })} className={inputCls} />
              </Field>
              <Field label="Lieu (optionnel)" className="col-span-2">
                <LocationPicker value={settings.location ?? ''} onChange={(v) => patch({ location: v || null })} autoDefault />
              </Field>
              <Field label="Durée (min)">
                <input type="number" min={5} max={480} value={settings.durationMin} onChange={(e) => patch({ durationMin: Number(e.target.value) })} className={inputCls} />
              </Field>
              <Field label="Pause entre RDV (min)">
                <input type="number" min={0} max={240} value={settings.bufferMin} onChange={(e) => patch({ bufferMin: Number(e.target.value) })} className={inputCls} />
              </Field>
              <Field label="Préavis min (h)">
                <input type="number" min={0} max={720} value={settings.minNoticeHours} onChange={(e) => patch({ minNoticeHours: Number(e.target.value) })} className={inputCls} />
              </Field>
              <Field label="Horizon max (jours)">
                <input type="number" min={1} max={365} value={settings.maxDaysAhead} onChange={(e) => patch({ maxDaysAhead: Number(e.target.value) })} className={inputCls} />
              </Field>
              <Field label="Calendrier des réservations" className="col-span-2">
                <select
                  value={settings.calendarId ?? 'primary'}
                  onChange={(e) => patch({ calendarId: e.target.value === 'primary' ? null : e.target.value })}
                  className={inputCls}
                  aria-label="Calendrier des rendez-vous réservés"
                >
                  <option value="primary">Agenda principal</option>
                  {sources.map((source) => (
                    <option key={source.calendarId} value={source.calendarId}>{source.label}</option>
                  ))}
                </select>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ds-text-subtle)]">
                  Les rendez-vous pris via le lien public sont posés sur ce calendrier.
                  Les disponibilités tiennent compte de tous vos calendriers liés.
                </p>
              </Field>
            </div>

            {/* Mail de confirmation */}
            <div className="rounded-xl border border-[var(--ds-border)] p-3">
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">
                <IconMail width={13} height={13} /> IconMail de confirmation
              </p>
              <select
                value={
                  settings.confirmationBody
                    ? (mailTemplates.find((t) => t.body === settings.confirmationBody)?.id ?? '__custom')
                    : ''
                }
                onChange={(e) => {
                  const id = e.target.value
                  if (!id) { patch({ confirmationSubject: null, confirmationBody: null }); return }
                  const tpl = mailTemplates.find((t) => t.id === id)
                  if (tpl) patch({ confirmationSubject: tpl.subject, confirmationBody: tpl.body })
                }}
                className={inputCls}
              >
                <option value="">IconMail par défaut</option>
                {settings.confirmationBody && !mailTemplates.some((t) => t.body === settings.confirmationBody) && (
                  <option value="__custom">Modèle enregistré (introuvable)</option>
                )}
                {mailTemplates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ds-text-subtle)]">
                Modèles gérés dans « Modèles de mail ». Variables disponibles :{' '}
                <code>{'{{nom}}'}</code> <code>{'{{prenom}}'}</code> <code>{'{{telephone}}'}</code> <code>{'{{date}}'}</code> <code>{'{{jour}}'}</code>{' '}
                <code>{'{{date_longue}}'}</code> <code>{'{{date_courte}}'}</code> <code>{'{{heure}}'}</code>{' '}
                <code>{'{{lieu}}'}</code> <code>{'{{titre}}'}</code> <code>{'{{duree}}'}</code> <code>{'{{hote}}'}</code>.
              </p>
            </div>

            {/* Mail de proposition d'entretien */}
            <div className="rounded-xl border border-[var(--ds-border)] p-3">
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">
                <IconMail width={13} height={13} /> IconMail de proposition d'entretien
              </p>
              <select
                value={
                  settings.propositionBody
                    ? (mailTemplates.find((t) => t.body === settings.propositionBody)?.id ?? '__custom')
                    : ''
                }
                onChange={(e) => {
                  const id = e.target.value
                  if (!id) { patch({ propositionSubject: null, propositionBody: null }); return }
                  const tpl = mailTemplates.find((t) => t.id === id)
                  if (tpl) patch({ propositionSubject: tpl.subject, propositionBody: tpl.body })
                }}
                className={inputCls}
              >
                <option value="">IconMail par défaut</option>
                {settings.propositionBody && !mailTemplates.some((t) => t.body === settings.propositionBody) && (
                  <option value="__custom">Modèle enregistré (introuvable)</option>
                )}
                {mailTemplates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ds-text-subtle)]">
                Envoyé au candidat via « Proposer un entretien ». Variable :{' '}
                <code>{'{{lien}}'}</code> (lien de réservation). Sans cette variable, le lien est ajouté en bas.
              </p>
            </div>

            {/* Mail de report d'entretien */}
            <div className="rounded-xl border border-[var(--ds-border)] p-3">
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">
                <IconMail width={13} height={13} /> Mail de report d'entretien
              </p>
              <select
                value={
                  settings.postponeBody
                    ? (mailTemplates.find((t) => t.body === settings.postponeBody)?.id ?? '__custom')
                    : ''
                }
                onChange={(e) => {
                  const id = e.target.value
                  if (!id) { patch({ postponeSubject: null, postponeBody: null }); return }
                  const tpl = mailTemplates.find((t) => t.id === id)
                  if (tpl) patch({ postponeSubject: tpl.subject, postponeBody: tpl.body })
                }}
                className={inputCls}
              >
                <option value="">Mail par défaut</option>
                {settings.postponeBody && !mailTemplates.some((t) => t.body === settings.postponeBody) && (
                  <option value="__custom">Modèle enregistré (introuvable)</option>
                )}
                {mailTemplates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ds-text-subtle)]">
                Envoyé au candidat quand un entretien est marqué « Reporté ». Variables :{' '}
                <code>{'{{nom}}'}</code> <code>{'{{date}}'}</code> <code>{'{{jour}}'}</code>{' '}
                <code>{'{{date_longue}}'}</code> <code>{'{{date_courte}}'}</code> <code>{'{{heure}}'}</code>{' '}
                <code>{'{{lieu}}'}</code> <code>{'{{titre}}'}</code> <code>{'{{duree}}'}</code> <code>{'{{hote}}'}</code>.
                Les variables de date restent vides quand aucune nouvelle date n'est encore fixée.
              </p>
            </div>

            {/* Plages horaires */}
            <div>
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">Disponibilités hebdomadaires</p>
              <div className="space-y-1.5">
                {ISO_DAYS.map(({ key, label }) => {
                  const windows = settings.workingHours[key] ?? []
                  return (
                    <div key={key} className="flex items-start gap-2">
                      <span className="w-20 flex-shrink-0 pt-1.5 text-[12px] font-bold text-[var(--ds-text-muted)]">{label}</span>
                      <div className="flex flex-1 flex-wrap items-center gap-1.5">
                        {windows.length === 0 && <span className="py-1 text-[12px] text-[var(--ds-text-subtle)]">Indisponible</span>}
                        {windows.map((w, i) => (
                          <div key={i} className="flex items-center gap-1 rounded-lg border border-[var(--ds-border)] px-1.5 py-1">
                            <input type="time" value={w[0]} onChange={(e) => setWindow(key, i, 0, e.target.value)} className="text-[12px] outline-none" />
                            <span className="text-[var(--ds-text-subtle)]">–</span>
                            <input type="time" value={w[1]} onChange={(e) => setWindow(key, i, 1, e.target.value)} className="text-[12px] outline-none" />
                            <button onClick={() => removeWindow(key, i)} className="text-[var(--ds-text-subtle)] hover:text-[var(--ds-danger)]"><IconClose width={13} height={13} /></button>
                          </div>
                        ))}
                        <button onClick={() => addWindow(key)} className="rounded-lg p-1 text-purple hover:bg-purple-light"><IconPlus width={15} height={15} /></button>
                      </div>
                    </div>
                  )
                })}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-[var(--ds-text-subtle)]">
                Les dates bloquées via « Bloquer des dates » ne sont jamais proposées, même si le jour est ouvert ci-dessus.
              </p>
            </div>

            {err && <p className="text-[12px] text-[var(--ds-danger)]">{err}</p>}
            <div className="flex items-center gap-2 pt-1">
              <button onClick={onClose} className="ml-auto rounded-lg px-3 py-2 text-[13px] font-bold text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)]">Annuler</button>
              <button onClick={save} disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-purple px-4 py-2 text-[13px] font-bold text-white hover:bg-purple-dark disabled:opacity-60">
                {busy && <IconLoader width={15} height={15} className="animate-spin" />} Enregistrer
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

const inputCls = 'w-full rounded-lg border border-[var(--ds-border)] px-3 py-2 text-[13px] outline-none focus:border-purple'

/** Une période bloquée : les jours d'une même saisie, vus comme une seule entrée. */
interface BlockGroup {
  key: string
  from: string
  to: string
  days: number
  releasedDays: number
  scope: DayBlockScope
  reason: string
  targetLabels: string[]
  targetCount: number
  appliesToMe: boolean
  createdByName: string | null
}

/** Regroupe les jours bloqués par période (`groupKey`) : « Congés du 12 au 23 » = 1 entrée. */
function groupDayBlocks(blocks: DayBlock[]): BlockGroup[] {
  const map = new Map<string, BlockGroup>()
  for (const b of blocks) {
    const group = map.get(b.groupKey)
    if (!group) {
      map.set(b.groupKey, {
        key: b.groupKey,
        from: b.day,
        to: b.day,
        days: 1,
        releasedDays: b.releasedForMe ? 1 : 0,
        scope: b.scope,
        reason: b.reason,
        targetLabels: b.targetLabels,
        targetCount: b.targetCount,
        appliesToMe: b.appliesToMe,
        createdByName: b.createdByName,
      })
      continue
    }
    if (b.day < group.from) group.from = b.day
    if (b.day > group.to) group.to = b.day
    group.days += 1
    if (b.releasedForMe) group.releasedDays += 1
  }
  return [...map.values()].sort((a, b) => a.from.localeCompare(b.from) || a.key.localeCompare(b.key))
}

/**
 * Blocage de dates : la période n'est plus proposée sur la page de réservation,
 * quelles que soient les disponibilités hebdomadaires.
 * - « Moi » : seul mon agenda partagé est bloqué.
 * - « Mon secteur » : tous les RH de mes secteurs.
 * - « Tout le monde » : tous les RH.
 * - « + » : sélection manuelle de personnes.
 * Un blocage collectif peut être annulé « pour moi » (dérogation personnelle,
 * re-bloquable) ou « pour tout le monde ».
 */
function DayBlocksModal({ onClose, onChanged, users }: {
  onClose: () => void
  onChanged: () => void
  users: CalendarUser[]
}) {
  const [blocks, setBlocks] = useState<DayBlock[] | null>(null)
  const [from, setFrom] = useState(() => toDateInput(new Date()))
  const [to, setTo] = useState(() => toDateInput(new Date()))
  const [scope, setScope] = useState<DayBlockScope>('SELF')
  // Blocage sectoriel : sous-ensemble de mes secteurs (vide = tous les miens).
  const [sectors, setSectors] = useState<string[]>([])
  // Blocage nominatif : personnes cochées manuellement.
  const [peopleIds, setPeopleIds] = useState<number[]>([])
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // Blocage collectif dont on est en train de choisir la portée d'annulation.
  const [releasing, setReleasing] = useState<string | null>(null)

  const mySectors = users.find((u) => u.isSelf)?.sectors ?? []
  const selectableUsers = users.filter((u) => !u.isSelf)
  const userLabel = (id: string) => {
    const user = users.find((u) => u.id === Number(id))
    return user ? `${user.firstName} ${user.lastName}` : id
  }

  useEffect(() => {
    fetchDayBlocks()
      .then(setBlocks)
      .catch((e) => { setErr(e instanceof Error ? e.message : 'Erreur'); setBlocks([]) })
  }, [])

  const apply = (list: DayBlock[]) => { setBlocks(list); onChanged() }

  const run = async (fn: () => Promise<DayBlock[]>) => {
    setBusy(true); setErr(null)
    try { apply(await fn()); setReleasing(null) }
    catch (e) { setErr(e instanceof Error ? e.message : 'Erreur') }
    finally { setBusy(false) }
  }

  const submit = async () => {
    if (!reason.trim()) { setErr('Motif requis'); return }
    if (to < from) { setErr('La date de fin doit suivre la date de début'); return }
    if (scope === 'USERS' && peopleIds.length === 0) { setErr('Choisissez au moins une personne'); return }
    setBusy(true); setErr(null)
    try {
      apply(await createDayBlock({
        from,
        to,
        scope,
        reason: reason.trim(),
        ...(scope === 'SECTOR' ? { sectors: sectors.length > 0 ? sectors : mySectors } : {}),
        ...(scope === 'USERS' ? { userIds: peopleIds } : {}),
      }))
      setReason('')
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setBusy(false)
    }
  }

  const groups = groupDayBlocks(blocks ?? [])
  const smallBtn = 'rounded-lg border border-[var(--ds-border)] px-2.5 py-1.5 text-[12px] font-bold text-[var(--ds-text-muted)] transition-colors hover:bg-[var(--ds-surface-sunken)] disabled:opacity-60'

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-[var(--ds-surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-[17px] font-extrabold text-[var(--ds-text)]">
            <IconLock width={18} height={18} className="text-purple" /> Bloquer des dates
          </h2>
          <button onClick={onClose} className="rounded-lg p-1 text-[var(--ds-text-subtle)] hover:bg-[var(--ds-surface-sunken)]" aria-label="Fermer">
            <IconClose width={18} height={18} />
          </button>
        </div>

        <div className="space-y-4">
          {/* Nouveau blocage */}
          <div className="rounded-xl border border-[var(--ds-border)] p-3">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Du">
                <input
                  type="date"
                  value={from}
                  max={to}
                  onChange={(e) => setFrom(e.target.value)}
                  className={inputCls}
                />
              </Field>
              <Field label="Au">
                <input
                  type="date"
                  value={to}
                  min={from}
                  onChange={(e) => setTo(e.target.value)}
                  className={inputCls}
                />
              </Field>
            </div>
            <div className="mt-3">
              <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">Pour qui</p>
              <SegmentedControl
                label="Portée du blocage"
                tone="purple"
                size="sm"
                value={scope}
                onChange={(value) => {
                  setScope(value)
                  if (value !== 'USERS') setPeopleIds([])
                }}
                options={[
                  { value: 'SELF' as DayBlockScope, label: 'Moi' },
                  ...(mySectors.length > 0 ? [{ value: 'SECTOR' as DayBlockScope, label: 'Mon secteur' }] : []),
                  { value: 'ALL' as DayBlockScope, label: 'Tout le monde' },
                  { value: 'USERS' as DayBlockScope, label: <>+<span className="sr-only"> Choisir des personnes</span></> },
                ]}
              />
              {/* Plusieurs secteurs : on choisit lesquels (vide = tous les miens). */}
              {scope === 'SECTOR' && mySectors.length > 1 && (
                <div className="mt-2">
                  <ChipGroup
                    label="Secteurs bloqués"
                    allLabel="Tous mes secteurs"
                    tone="purple"
                    selected={sectors}
                    onSelectAll={() => setSectors([])}
                    onToggle={(sector) => setSectors((prev) => (prev.includes(sector) ? prev.filter((s) => s !== sector) : [...prev, sector]))}
                    options={mySectors.map((sector) => ({ value: sector, label: sector }))}
                  />
                </div>
              )}
              {/* Sélection manuelle : mêmes personnes que la liste des agendas. */}
              {scope === 'USERS' && (
                <div className="mt-2">
                  {selectableUsers.length === 0 ? (
                    <p className="text-[12px] text-[var(--ds-text-subtle)]">Aucune personne à sélectionner pour le moment.</p>
                  ) : (
                    <MultiSelectField
                      id="block-people"
                      label="Personnes"
                      options={selectableUsers.map((u) => String(u.id))}
                      value={peopleIds.map(String)}
                      onChange={(values) => setPeopleIds(values.map(Number))}
                      placeholder="Choisir des personnes…"
                      getOptionLabel={userLabel}
                    />
                  )}
                </div>
              )}
            </div>
            <Field label="Motif" className="mt-3">
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={255}
                placeholder="Congés, séminaire, jour férié…"
                className={inputCls}
              />
            </Field>
            <p className="mt-2 text-[11px] leading-relaxed text-[var(--ds-text-subtle)]">
              « Moi » ne bloque que votre agenda partagé ; « Mon secteur » et « Tout le monde » s'appliquent à
              plusieurs RH. Une date bloquée n'est jamais proposée sur la page de réservation, quelles que soient
              les disponibilités hebdomadaires.
            </p>
            {err && <p className="mt-2 text-[12px] text-[var(--ds-danger)]">{err}</p>}
            <div className="mt-3 flex justify-end">
              <button
                onClick={submit}
                disabled={busy || !reason.trim()}
                className="flex items-center gap-1.5 rounded-lg bg-purple px-4 py-2 text-[13px] font-bold text-white transition-colors hover:bg-purple-dark disabled:opacity-60"
              >
                {busy ? <IconLoader width={15} height={15} className="animate-spin" /> : <IconLock width={15} height={15} />}
                {from === to ? 'Bloquer ce jour' : 'Bloquer la période'}
              </button>
            </div>
          </div>

          {/* Blocages existants, regroupés par période */}
          <div>
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">Dates bloquées</p>
            {blocks === null ? (
              <div className="flex justify-center py-6"><IconLoader width={22} height={22} className="animate-spin text-purple" /></div>
            ) : groups.length === 0 ? (
              <p className="py-2 text-[12px] text-[var(--ds-text-subtle)]">Aucune date bloquée.</p>
            ) : (
              <ul className="space-y-1.5">
                {groups.map((group) => {
                  const collective = group.scope !== 'SELF'
                  const released = group.releasedDays === group.days
                  const partiallyReleased = group.releasedDays > 0 && !released
                  // Blocage perso sur la période : « pour moi » n'aurait rien à rouvrir.
                  const blockedForMe = (blocks ?? []).some(
                    (x) => x.scope === 'SELF' && x.day >= group.from && x.day <= group.to,
                  )
                  const badge = blockScopeLabel(group.scope, group.targetLabels, group.targetCount)
                  return (
                    <li key={group.key} className="rounded-xl border border-[var(--ds-border)] px-3 py-2">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-bold text-[var(--ds-text)]">{formatBlockPeriod(group.from, group.to)}</p>
                          <p className="truncate text-[12px] text-[var(--ds-text-muted)]">{group.reason}</p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] text-[var(--ds-text-subtle)]">
                            <span className={`rounded px-1.5 py-0.5 font-bold ${group.scope === 'ALL' ? 'bg-[var(--ds-warning-bg)] text-[var(--ds-warning)]' : 'bg-purple-light text-purple'}`}>
                              {badge}
                            </span>
                            {released && (
                              <span className="rounded bg-[var(--ds-success-bg)] px-1.5 py-0.5 font-bold text-[var(--ds-success)]">Disponible pour moi</span>
                            )}
                            {partiallyReleased && (
                              <span className="rounded bg-[var(--ds-success-bg)] px-1.5 py-0.5 font-bold text-[var(--ds-success)]">
                                Disponible {group.releasedDays}/{group.days} jours
                              </span>
                            )}
                            {group.createdByName && <span>· {group.createdByName}</span>}
                          </p>
                        </div>
                        <div className="flex-shrink-0">
                          {collective ? (
                            released ? (
                              <button onClick={() => run(() => releaseDayBlockGroup(group.key))} disabled={busy} className={smallBtn}>
                                Me re-bloquer
                              </button>
                            ) : (
                              <button onClick={() => setReleasing(releasing === group.key ? null : group.key)} className={smallBtn}>
                                Annuler…
                              </button>
                            )
                          ) : (
                            <button onClick={() => run(() => deleteDayBlockGroup(group.key))} disabled={busy} className={smallBtn}>
                              Débloquer
                            </button>
                          )}
                        </div>
                      </div>
                      {collective && !released && releasing === group.key && (
                        <div className="mt-2 flex flex-wrap items-center justify-end gap-1.5 border-t border-[var(--ds-border)] pt-2">
                          <span className="mr-auto text-[11px] font-semibold text-[var(--ds-text-subtle)]">Rendre disponible :</span>
                          {!blockedForMe && group.appliesToMe && (
                            <button onClick={() => run(() => releaseDayBlockGroup(group.key))} disabled={busy} className={smallBtn}>
                              pour moi
                            </button>
                          )}
                          <button onClick={() => run(() => deleteDayBlockGroup(group.key))} disabled={busy} className={`${smallBtn} border-[var(--ds-danger)]/40 text-[var(--ds-danger)]`}>
                            pour tout le monde
                          </button>
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

const CUSTOM_LOCATION = '__custom'

/**
 * Sélecteur de lieu : dropdown des lieux par secteur (sector_settings) + saisie libre (« Autre… »).
 * `autoDefault` pré-sélectionne le lieu du secteur de l'utilisateur (fallback Nord-Est) si la valeur est vide.
 */
function LocationPicker({ value, onChange, autoDefault }: {
  value: string; onChange: (v: string) => void; autoDefault?: boolean
}) {
  const [options, setOptions] = useState<SectorSetting[]>([])
  const [loaded, setLoaded] = useState(false)
  const [custom, setCustom] = useState(false)
  const selfSectors = useAuthStore((s) => s.user?.sectors)
  const { userSectors } = useSectors()

  useEffect(() => {
    let cancelled = false
    fetchSectorSettings()
      .then((all) => {
        if (cancelled) return
        const withLocation = all.filter((s) => s.location.trim())
        setOptions(withLocation)
        setLoaded(true)
        // Défaut : lieu du secteur de l'utilisateur, sinon premier secteur du tenant ; rien si non configuré.
        if (autoDefault && !value.trim()) {
          const validSectors = userSectors
          const sector = selfSectors?.find((s) => validSectors.includes(s)) ?? validSectors[0]
          const match = withLocation.find((s) => s.sector === sector)
          if (match) onChange(match.location)
        }
      })
      .catch(() => setLoaded(true)) // best-effort : saisie libre reste possible
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Valeur existante hors liste (ancien lieu libre) → mode « Autre » automatiquement.
  const isKnown = options.some((s) => s.location === value)
  const showCustom = custom || (loaded && value.trim() !== '' && !isKnown)
  const selectValue = showCustom ? CUSTOM_LOCATION : (isKnown ? value : '')

  const pick = (v: string) => {
    if (v === CUSTOM_LOCATION) { setCustom(true); onChange(''); return }
    setCustom(false)
    onChange(v)
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 rounded-lg border border-[var(--ds-border)] px-3 focus-within:border-purple">
        <IconMapPin width={15} height={15} className="flex-shrink-0 text-[var(--ds-text-subtle)]" />
        <select value={selectValue} onChange={(e) => pick(e.target.value)} className="w-full bg-transparent py-2 text-[13px] outline-none">
          <option value="">Aucun lieu</option>
          {options.map((s) => (
            <option key={s.sector} value={s.location}>{s.sector} — {s.location}</option>
          ))}
          <option value={CUSTOM_LOCATION}>Autre…</option>
        </select>
      </div>
      {showCustom && (
        <input
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Lieu personnalisé (visio, adresse…)"
          className={inputCls}
        />
      )}
    </div>
  )
}

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={`flex flex-col gap-1 ${className ?? ''}`}>
      <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">{label}</span>
      {children}
    </label>
  )
}

function MonthView({ cells, cursorMonth, today, eventsByDay, onEvent, highlightedIds, blocksByDay }: {
  cells: Date[]; cursorMonth: number; today: Date
  eventsByDay: Map<string, OwnedEvent[]>; onEvent: (e: OwnedEvent) => void; highlightedIds?: Set<string>
  blocksByDay?: Map<string, DayBlock[]>
}) {
  return (
    <>
      <div className="grid grid-cols-7 border-b border-[var(--ds-border)]">
        {WEEKDAYS.map((d) => (
          <div key={d} className="py-2.5 text-center text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">{d}</div>
        ))}
      </div>
      <div className="grid h-[calc(100%-41px)] grid-cols-7 grid-rows-6">
        {cells.map((day) => {
          const inMonth = day.getMonth() === cursorMonth
          const isToday = sameDay(day, today)
          const dayEvents = eventsByDay.get(day.toDateString()) ?? []
          const dayBlocks = blocksByDay?.get(toDateInput(day)) ?? []
          const isBlocked = blocksMe(dayBlocks)
          return (
            <div
              key={day.toISOString()}
              title={dayBlocks.length ? blocksTitle(dayBlocks) : undefined}
              className={`flex flex-col gap-1 overflow-hidden border-b border-r border-[var(--ds-border)] p-1.5 ${isBlocked ? 'bg-[var(--ds-danger-bg)]/40' : inMonth ? 'bg-[var(--ds-surface)]' : 'bg-[var(--ds-surface-sunken)]'}`}
            >
              <div className="mb-0.5 flex items-center gap-1">
                <span className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full text-[12px] font-bold ${isToday ? 'bg-purple text-white' : inMonth ? 'text-[var(--ds-text-muted)]' : 'text-[var(--ds-text-subtle)]'}`}>
                  {day.getDate()}
                </span>
                {isBlocked && (
                  <span className="flex items-center gap-0.5 rounded px-1 py-0.5 text-[9px] font-bold uppercase tracking-wide text-[var(--ds-danger)]">
                    <IconLock width={9} height={9} /> Bloqué
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-1 overflow-hidden">
                {dayEvents.slice(0, 3).map((e) => {
                  const hex = displayHex(e)
                  const isHighlighted = highlightedIds?.has(e.id) ?? false
                  return (
                    <button key={e.id} onClick={() => onEvent(e)} title={e.summary}
                      className={`flex items-center gap-1 truncate rounded-md px-1.5 py-1 text-left text-[11px] font-semibold transition-opacity hover:opacity-80 ${isHighlighted ? 'ring-2 ring-amber-400 ring-offset-1 shadow-sm' : ''}`}
                      style={{ backgroundColor: isHighlighted ? `${hex}33` : `${hex}22`, color: hex, ...(isHighlighted ? { boxShadow: '0 0 0 1px #f59e0b' } : {}) }}>
                      <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ backgroundColor: hex }} />
                      {!e.allDay && <span className="font-bold opacity-70">{formatTime(e.start)}</span>}
                      <span className="truncate">{e.summary}</span>
                    </button>
                  )
                })}
                {dayEvents.length > 3 && <span className="px-1.5 text-[10px] font-bold text-[var(--ds-text-subtle)]">+{dayEvents.length - 3} autres</span>}
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

function WeekView({ days, today, eventsByDay, onEvent, onSlot, highlightedIds, blocksByDay }: {
  days: Date[]; today: Date; eventsByDay: Map<string, OwnedEvent[]>
  onEvent: (e: OwnedEvent) => void; onSlot: (start: Date) => void; highlightedIds?: Set<string>
  blocksByDay?: Map<string, DayBlock[]>
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = 7.5 * HOUR_PX }, [])

  return (
    <div className="flex h-full flex-col">
      {/* Day headers */}
      <div className="grid border-b border-[var(--ds-border)]" style={{ gridTemplateColumns: `56px repeat(7, 1fr)` }}>
        <div />
        {days.map((d) => {
          const isToday = sameDay(d, today)
          const dayBlocks = blocksByDay?.get(toDateInput(d)) ?? []
          const isBlocked = blocksMe(dayBlocks)
          return (
            <div
              key={d.toISOString()}
              title={dayBlocks.length ? blocksTitle(dayBlocks) : undefined}
              className={`border-l border-[var(--ds-border)] py-2 text-center ${isBlocked ? 'bg-[var(--ds-danger-bg)]/40' : ''}`}
            >
              <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">{WEEKDAYS[mondayIndex(d)]}</div>
              <div className={`mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-bold ${isToday ? 'bg-purple text-white' : 'text-[var(--ds-text-muted)]'}`}>{d.getDate()}</div>
              {isBlocked && (
                <div className="mt-0.5 flex items-center justify-center gap-0.5 text-[9px] font-bold uppercase tracking-wide text-[var(--ds-danger)]">
                  <IconLock width={9} height={9} /> Bloqué
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Time grid */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        <div className="grid" style={{ gridTemplateColumns: `56px repeat(7, 1fr)` }}>
          {/* Hour labels */}
          <div className="relative" style={{ height: HOURS.length * HOUR_PX }}>
            {HOURS.map((h) => (
              <div key={h} className="absolute -translate-y-1/2 pr-2 text-right text-[10px] font-semibold text-[var(--ds-text-subtle)]" style={{ top: h * HOUR_PX, right: 0 }}>
                {h > 0 ? `${String(h).padStart(2, '0')}:00` : ''}
              </div>
            ))}
          </div>

          {/* Day columns */}
          {days.map((day) => {
            const dayEvents = (eventsByDay.get(day.toDateString()) ?? []).filter((e) => !e.allDay)
            const positioned = layoutDay(dayEvents)
            const dayBlocked = blocksMe(blocksByDay?.get(toDateInput(day)) ?? [])
            return (
              <div key={day.toISOString()} className={`relative border-l border-[var(--ds-border)] ${dayBlocked ? 'bg-[var(--ds-danger-bg)]/25' : ''}`} style={{ height: HOURS.length * HOUR_PX }}>
                {/* Hour lines + click-to-create */}
                {HOURS.map((h) => (
                  <div key={h} onClick={() => onSlot(new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, 0))}
                    className="cursor-pointer border-b border-[var(--ds-border)] hover:bg-purple-light/40" style={{ height: HOUR_PX }} />
                ))}
                {/* Events */}
                {positioned.map(({ event, col, cols }) => {
                  const top = (minutesSinceMidnight(event.start) / 60) * HOUR_PX
                  const height = Math.max(18, ((minutesSinceMidnight(event.end) - minutesSinceMidnight(event.start)) / 60) * HOUR_PX - 2)
                  const hex = displayHex(event)
                  const width = `calc(${100 / cols}% - 4px)`
                  const left = `calc(${(100 / cols) * col}% + 2px)`
                  const isHighlighted = highlightedIds?.has(event.id) ?? false
                  return (
                    <button key={event.id} onClick={(e) => { e.stopPropagation(); onEvent(event) }}
                      title={event.isOccupation ? `Occupé${event.occupationOwnerName ? ` — ${event.occupationOwnerName}` : ''}` : undefined}
                      className={`absolute overflow-hidden rounded-md px-1.5 py-1 text-left transition-opacity hover:opacity-90 ${isHighlighted ? 'z-10 ring-2 ring-amber-400 ring-offset-0 shadow-md' : ''}`}
                      style={{ top, height, width, left, backgroundColor: isHighlighted ? `${hex}40` : `${hex}26`, borderLeft: `3px solid ${hex}`, ...(isHighlighted ? { boxShadow: '0 0 0 1px #f59e0b, 0 2px 6px rgba(0,0,0,0.12)' } : {}) }}>
                      <div className="flex items-center gap-1 truncate text-[11px] font-bold" style={{ color: hex }}>
                        {event.isOccupation && <IconLock width={10} height={10} className="flex-shrink-0" />}
                        <span className="truncate">{event.summary}</span>
                      </div>
                      {height > 30 && <div className="truncate text-[10px] font-medium text-[var(--ds-text-subtle)]">{formatTime(event.start)} – {formatTime(event.end)}</div>}
                    </button>
                  )
                })}
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

function AgendaRow({ user, visible, onToggle }: {
  user: CalendarUser; visible: Set<number>; onToggle: (id: number) => void
}) {
  const hex = calendarHex(undefined)
  const checked = visible.has(user.id)
  return (
    <button
      onClick={() => user.connected && onToggle(user.id)}
      disabled={!user.connected}
      title={user.connected ? '' : 'Google Calendar non connecté'}
      className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${user.connected ? 'hover:bg-[var(--ds-surface-sunken)]' : 'cursor-not-allowed opacity-50'}`}
    >
      <span
        className="flex h-4 w-4 flex-shrink-0 items-center justify-center rounded border-2"
        style={{ borderColor: hex, backgroundColor: checked ? hex : 'transparent' }}
      >
        {checked && <span className="h-1.5 w-1.5 rounded-sm bg-[var(--ds-surface)]" />}
      </span>
      <span className="flex min-w-0 items-center gap-1">
        <span className="truncate text-[13px] font-semibold text-[var(--ds-text-muted)]">
          {`${user.firstName} ${user.lastName}`.trim()}{user.isSelf && <span className="ml-1 text-[11px] font-medium text-[var(--ds-text-subtle)]">(moi)</span>}
        </span>
        {user.sectors.length > 1 && (
          <IconUsers className="h-3 w-3 flex-shrink-0 text-[var(--ds-text-subtle)]" aria-label={`Agenda partagé entre ${user.sectors.join(', ')}`}>
            <title>{`Agenda partagé entre ${user.sectors.join(', ')}`}</title>
          </IconUsers>
        )}
      </span>
    </button>
  )
}

/** Calendrier Google secondaire lié (lecture seule), sous l'agenda de son propriétaire. */
function SourceRow({ source, checked, onToggle }: {
  source: CalendarSource; checked: boolean; onToggle: () => void
}) {
  const hex = source.color || calendarHex(undefined)
  return (
    <button
      onClick={onToggle}
      title={`Calendrier Google lié « ${source.label} »${isWritableSource(source) ? '' : ' — lecture seule'}`}
      className="ml-5 flex items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-[var(--ds-surface-sunken)]"
    >
      <span
        className="flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded border-2"
        style={{ borderColor: hex, backgroundColor: checked ? hex : 'transparent' }}
      >
        {checked && <span className="h-1 w-1 rounded-sm bg-[var(--ds-surface)]" />}
      </span>
      <span className="truncate text-[12px] font-semibold text-[var(--ds-text-muted)]">{source.label}</span>
      {!isWritableSource(source) && (
        <IconLock width={11} height={11} className="flex-shrink-0 text-[var(--ds-text-subtle)]" aria-label="Lecture seule" />
      )}
    </button>
  )
}

function GroupCheckbox({ connectedIds, visible, onToggleGroup }: {
  connectedIds: number[]; visible: Set<number>; onToggleGroup: (ids: number[]) => void
}) {
  const isAllSelected = connectedIds.length > 0 && connectedIds.every((id) => visible.has(id))
  const isSomeSelected = !isAllSelected && connectedIds.some((id) => visible.has(id))
  return (
    <button
      onClick={(e) => { e.stopPropagation(); onToggleGroup(connectedIds) }}
      disabled={connectedIds.length === 0}
      className={`flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded border-2 transition-colors ${connectedIds.length === 0 ? 'cursor-not-allowed border-[var(--ds-border)]' : 'border-[var(--ds-border-strong)]'} ${isAllSelected || isSomeSelected ? 'border-purple bg-purple' : ''}`}
    >
      {isAllSelected && <span className="h-1.5 w-1.5 rounded-sm bg-[var(--ds-surface)]" />}
      {isSomeSelected && <span className="h-0.5 w-2 rounded-sm bg-[var(--ds-surface)]" />}
    </button>
  )
}

function AgendaGroup({ label, users, visible, onToggle, onToggleGroup, sources, visibleSources, onToggleSource, defaultCollapsed }: {
  label: string; users: CalendarUser[]; visible: Set<number>
  onToggle: (id: number) => void; onToggleGroup: (ids: number[]) => void
  sources: CalendarSource[]; visibleSources: Set<string>; onToggleSource: (calendarId: string) => void
  defaultCollapsed: boolean
}) {
  const [isCollapsed, setIsCollapsed] = useState(defaultCollapsed)
  const ordered = [...users].sort((a, b) => (a.isSelf === b.isSelf ? a.firstName.localeCompare(b.firstName) : a.isSelf ? -1 : 1))
  if (ordered.length === 0) return null
  const connectedIds = ordered.filter((u) => u.connected).map((u) => u.id)
  return (
    <div className="mb-2">
      <div className="mb-1 flex items-center gap-1.5 px-1">
        <GroupCheckbox connectedIds={connectedIds} visible={visible} onToggleGroup={onToggleGroup} />
        <button
          onClick={() => setIsCollapsed((prev) => !prev)}
          className="flex flex-1 items-center justify-between gap-1 text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)]"
        >
          <span className="truncate text-[10px] font-bold uppercase tracking-wider">{label} ({ordered.length})</span>
          <IconChevronDown className={`h-3.5 w-3.5 flex-shrink-0 transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
        </button>
      </div>
      {!isCollapsed && (
        <div className="flex flex-col gap-0.5">
          {ordered.map((u) => (
            <div key={u.id}>
              <AgendaRow user={u} visible={visible} onToggle={onToggle} />
              {/* Calendriers secondaires : ils n'existent que pour soi. */}
              {u.isSelf && sources.map((source) => (
                <SourceRow
                  key={source.calendarId}
                  source={source}
                  checked={visibleSources.has(source.calendarId)}
                  onToggle={() => onToggleSource(source.calendarId)}
                />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function AgendasPanel({ users, visible, onToggle, onToggleGroup, sources, visibleSources, onToggleSource, onManageCalendars }: {
  users: CalendarUser[]; visible: Set<number>; onToggle: (id: number) => void; onToggleGroup: (ids: number[]) => void
  sources: CalendarSource[]; visibleSources: Set<string>; onToggleSource: (calendarId: string) => void
  onManageCalendars: () => void
}) {
  const region = useRegionStore((s) => s.region)
  const { userSectors: sectors } = useSectors()
  const withoutSector = users.filter((u) => u.sectors.length === 0)
  const selfConnected = users.find((u) => u.isSelf)?.connected ?? false
  return (
    <aside className="w-56 flex-shrink-0 overflow-y-auto rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-3">
      {sectors.map((sector) => (
        <AgendaGroup
          key={sector}
          label={sector}
          users={users.filter((u) => u.sectors.some((s) => normalizeUserSecteurForRegion(s, region) === sector))}
          visible={visible}
          onToggle={onToggle}
          onToggleGroup={onToggleGroup}
          sources={sources}
          visibleSources={visibleSources}
          onToggleSource={onToggleSource}
          defaultCollapsed={false}
        />
      ))}
      <AgendaGroup
        label="Sans secteur"
        users={withoutSector}
        visible={visible}
        onToggle={onToggle}
        onToggleGroup={onToggleGroup}
        sources={sources}
        visibleSources={visibleSources}
        onToggleSource={onToggleSource}
        defaultCollapsed={false}
      />
      {selfConnected && (
        <button
          onClick={onManageCalendars}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-[var(--ds-border)] px-2 py-1.5 text-[12px] font-bold text-[var(--ds-text-subtle)] transition-colors hover:border-purple hover:text-purple"
        >
          <IconPlus width={12} height={12} /> Ajouter un calendrier
        </button>
      )}
      {users.length === 0 && <p className="px-1 text-[12px] text-[var(--ds-text-subtle)]">Aucun agenda</p>}
    </aside>
  )
}

/**
 * « Ajouter un calendrier » (#1288) : liste les calendriers du compte Google
 * connecté — secondaires possédés, ou partagés avec le compte / l'une de ses
 * adresses alias (ex. boîte générique « recrutement@ ») — et permet de les
 * lier ou de les délier. Les calendriers liés sont affichés en lecture seule.
 */
function LinkedCalendarsModal({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [available, setAvailable] = useState<AvailableCalendar[] | null>(null)
  const [linked, setLinked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [notConnected, setNotConnected] = useState(false)
  const { connectGoogle, isLoading: isConnecting } = useGoogleOAuthPopup()

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchAvailableCalendars(), fetchCalendarUsers()])
      .then(([calendars, list]) => {
        if (cancelled) return
        setAvailable(calendars)
        const self = list.find((u) => u.isSelf)
        setLinked(new Set((self?.sources ?? []).map((s) => s.calendarId)))
      })
      .catch((e) => {
        if (cancelled) return
        if (e instanceof CalendarNotConnectedError) setNotConnected(true)
        else setErr(e instanceof Error ? e.message : 'Erreur')
        setAvailable([])
      })
    return () => { cancelled = true }
  }, [])

  const toggle = async (calendar: AvailableCalendar) => {
    setBusy(calendar.id); setErr(null)
    try {
      if (linked.has(calendar.id)) {
        await removeCalendarSource(calendar.id)
        setLinked((prev) => { const next = new Set(prev); next.delete(calendar.id); return next })
      } else {
        await addCalendarSource(calendar.id)
        setLinked((prev) => new Set(prev).add(calendar.id))
      }
      onChanged()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setBusy(null)
    }
  }

  // Le calendrier principal est toujours affiché ; un `freeBusyReader` ne donne pas
  // accès aux événements, donc rien à afficher.
  const selectable = (available ?? []).filter((c) => !c.primary && c.accessRole !== 'freeBusyReader')
  // Liens devenus invisibles côté Google (accès retiré, calendrier supprimé) :
  // on les garde listés pour pouvoir les retirer.
  const availableIds = new Set((available ?? []).map((c) => c.id))
  const missing = [...linked]
    .filter((id) => !availableIds.has(id))
    .map((id): AvailableCalendar => ({ id, summary: id, color: null, accessRole: 'reader', primary: false }))

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl bg-[var(--ds-surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-start justify-between gap-3">
          <h2 className="text-[17px] font-extrabold text-[var(--ds-text)]">Ajouter un calendrier</h2>
          <button onClick={onClose} className="rounded-lg p-1 text-[var(--ds-text-subtle)] hover:bg-[var(--ds-surface-sunken)]" aria-label="Fermer">
            <IconClose width={16} height={16} />
          </button>
        </div>
        <p className="mb-4 text-[12px] leading-relaxed text-[var(--ds-text-subtle)]">
          Les autres calendriers de votre compte Google s’affichent ici, y compris ceux partagés avec une adresse
          alias (boîte générique de recrutement, par exemple). Ils restent en <strong>lecture seule</strong> :
          les créneaux s’y modifient dans Google Calendar.
        </p>
        {notConnected ? (
          <div className="flex flex-col items-start gap-3 rounded-xl bg-[var(--ds-surface-sunken)] p-3">
            <p className="text-[13px] text-[var(--ds-text-muted)]">Connectez votre compte Google pour lister vos calendriers.</p>
            <button
              onClick={() => void connectGoogle()}
              disabled={isConnecting}
              className="rounded-lg bg-purple px-3 py-2 text-[13px] font-bold text-white hover:bg-purple-dark disabled:opacity-60"
            >
              {isConnecting ? 'Connexion…' : 'Connecter Google'}
            </button>
          </div>
        ) : available === null ? (
          <div className="flex items-center justify-center gap-2 px-2 py-8 text-[13px] text-[var(--ds-text-subtle)]">
            <IconLoader width={16} height={16} className="animate-spin" /> Chargement…
          </div>
        ) : selectable.length === 0 && missing.length === 0 ? (
          <p className="rounded-xl bg-[var(--ds-surface-sunken)] px-3 py-3 text-[13px] text-[var(--ds-text-subtle)]">
            Aucun autre calendrier disponible sur ce compte Google.
          </p>
        ) : (
          <div className="max-h-80 space-y-1 overflow-y-auto">
            {[...selectable, ...missing].map((calendar) => {
              const isLinked = linked.has(calendar.id)
              return (
                <div key={calendar.id} className="flex items-center gap-3 rounded-xl border border-[var(--ds-border)] px-3 py-2.5">
                  <span
                    className="h-3 w-3 flex-shrink-0 rounded-sm"
                    style={{ backgroundColor: calendar.color || DEFAULT_CALENDAR_HEX }}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-semibold text-[var(--ds-text)]">{calendar.summary}</p>
                    <p className="truncate text-[11px] text-[var(--ds-text-subtle)]">{calendar.id}</p>
                  </div>
                  <button
                    onClick={() => void toggle(calendar)}
                    disabled={busy !== null}
                    className={`flex flex-shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-bold transition-colors disabled:opacity-60 ${isLinked ? 'border border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-sunken)]' : 'bg-purple text-white hover:bg-purple-dark'}`}
                  >
                    {busy === calendar.id && <IconLoader width={13} height={13} className="animate-spin" />}
                    {isLinked ? 'Retirer' : 'Ajouter'}
                  </button>
                </div>
              )
            })}
          </div>
        )}
        {err && <p className="mt-3 text-[12px] text-[var(--ds-danger)]">{err}</p>}
        <div className="mt-5 flex justify-end">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-[13px] font-bold text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)]">Fermer</button>
        </div>
      </div>
    </div>
  )
}

function ConnectPrompt({ onConnect, isConnecting, onDone }: { onConnect: () => Promise<void>; isConnecting: boolean; onDone: () => void }) {
  const [err, setErr] = useState<string | null>(null)
  const handle = async () => {
    setErr(null)
    try { await onConnect(); onDone() } catch (e: any) { setErr(e?.message || 'Erreur de connexion') }
  }
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)]">
      <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-purple-light text-purple"><IconCalendar width={28} height={28} /></div>
      <div className="text-center">
        <p className="text-[15px] font-bold text-[var(--ds-text)]">Google Calendar non connecté</p>
        <p className="text-[13px] text-[var(--ds-text-subtle)]">Connectez votre compte Google pour afficher votre agenda.</p>
      </div>
      <button onClick={handle} disabled={isConnecting} className="flex items-center gap-2 rounded-xl bg-purple px-4 py-2.5 text-[14px] font-bold text-white transition-all hover:bg-purple-dark disabled:opacity-70">
        {isConnecting ? <IconLoader width={18} height={18} className="animate-spin" /> : <IconCalendar width={18} height={18} />}
        {isConnecting ? 'Connexion...' : 'Connecter Google'}
      </button>
      {err && <p className="text-[12px] text-[var(--ds-danger)]">{err}</p>}
    </div>
  )
}

/**
 * Fiche informative d'un créneau occupé qui n'a pas d'événement Google
 * exploitable (entretien réservé côté candidat, agenda du collègue illisible).
 */
function OccupationInfoModal({ event, onClose }: { event: OwnedEvent; onClose: () => void }) {
  const start = new Date(event.start)
  const dateLabel = start.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  const timeLabel = `${formatTime(event.start)} – ${formatTime(event.end)}`
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-[var(--ds-surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start gap-3">
          <IconLock width={17} height={17} className="mt-1 flex-shrink-0 text-[var(--ds-text-subtle)]" />
          <div className="flex-1">
            <h2 className="text-[17px] font-extrabold leading-snug text-[var(--ds-text)]">{event.summary}</h2>
            <p className="text-[12px] text-[var(--ds-text-subtle)]">
              Créneau occupé : les RH de votre secteur sont bloqués sur ce créneau.
            </p>
          </div>
        </div>
        <div className="space-y-2 text-[13px] text-[var(--ds-text-muted)]">
          {event.occupationOwnerName && (
            <p className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-bold" style={{ backgroundColor: `${OCCUPATION_HEX}22`, color: OCCUPATION_HEX }}>
              <IconUser width={12} height={12} /> {event.occupationOwnerName}
            </p>
          )}
          <p className="font-semibold capitalize text-[var(--ds-text)]">{dateLabel}</p>
          <p>{timeLabel}</p>
        </div>
        <div className="mt-5 flex justify-end">
          <button onClick={onClose} className="rounded-lg px-3 py-2 text-[13px] font-bold text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)]">Fermer</button>
        </div>
      </div>
    </div>
  )
}

/** Attente de la résolution de l'événement d'origine d'un créneau occupé. */
function OccupationLoadingModal({ onClose }: { onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="flex items-center gap-2 rounded-2xl bg-[var(--ds-surface)] px-5 py-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <IconLoader width={18} height={18} className="animate-spin text-purple" />
        <span className="text-[13px] font-semibold text-[var(--ds-text-muted)]">Chargement du créneau…</span>
      </div>
    </div>
  )
}

/**
 * Créneau occupé par l'entretien d'un RH du même secteur (#1241). Le créneau
 * lui-même n'est pas modifiable, mais la présence (venu / pas venu / reporté /
 * décliné) reste ouverte à tout RH du secteur : on agit sur l'événement Google
 * d'origine, porté par l'agenda du propriétaire. Celui-ci est retrouvé dans les
 * agendas déjà chargés, sinon récupéré à la demande. Sans événement Google
 * (entretien réservé côté candidat), on garde la fiche informative.
 */
function OccupationModal({ event, events, ownerName, onClose, onAttendance, onArrived }: {
  event: OwnedEvent; events: OwnedEvent[]; ownerName?: string
  onClose: () => void; onAttendance: (e: CalendarEvent) => void; onArrived: (e: CalendarEvent) => void
}) {
  const ownerId = event.occupationOwnerId
  const known = useMemo(
    () => (event.sourceEventId && ownerId != null
      ? events.find((e) => e.id === event.sourceEventId && e.ownerId === ownerId)
      : undefined),
    [events, event.sourceEventId, ownerId],
  )
  const [fetched, setFetched] = useState<CalendarEvent | null>(null)
  // Dernier événement mis à jour par une action (présence, report) : la modale
  // reflète le statut sans attendre le rechargement des agendas.
  const [updated, setUpdated] = useState<CalendarEvent | null>(null)
  const [loading, setLoading] = useState(() => !known && Boolean(event.sourceEventId) && ownerId != null)

  useEffect(() => {
    if (known || !event.sourceEventId || ownerId == null) return
    let cancelled = false
    // Marge autour du créneau : l'API événements attend une plage, pas un instant.
    const from = new Date(new Date(event.start).getTime() - 60_000)
    const to = new Date(new Date(event.end).getTime() + 60_000)
    fetchCalendarEvents(from, to, ownerId)
      .then((list) => { if (!cancelled) setFetched(list.find((e) => e.id === event.sourceEventId) ?? null) })
      .catch(() => { /* repli sur la fiche informative */ })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [known, event.sourceEventId, event.start, event.end, ownerId])

  const target = updated ?? known ?? fetched
  // Le propriétaire vient de l'occupation ; les événements récupérés n'en portent pas.
  const targetOwnerId = ownerId ?? (target as OwnedEvent | undefined)?.ownerId
  if (!target || targetOwnerId == null) {
    if (loading) return <OccupationLoadingModal onClose={onClose} />
    return <OccupationInfoModal event={event} onClose={onClose} />
  }
  return (
    <EventModal
      event={{ ...target, ownerId: targetOwnerId, isInterview: Boolean(target.isInterview || event.isInterview) }}
      isOwn={false}
      isOccupation
      occupationOwnerName={event.occupationOwnerName}
      ownerName={ownerName}
      onClose={onClose}
      onAttendance={(e) => { setUpdated(e); onAttendance(e) }}
      onArrived={onArrived}
    />
  )
}

function EventModal({ event, isOwn, ownerName, isOccupation = false, occupationOwnerName, linkedLabel, onClose, onEdit, onAttendance, onArrived }: {
  event: OwnedEvent; isOwn: boolean; ownerName?: string
  isOccupation?: boolean; occupationOwnerName?: string
  /** Libellé du calendrier lié d'origine (affiché à titre indicatif). */
  linkedLabel?: string
  onClose: () => void; onEdit?: () => void; onAttendance: (e: CalendarEvent) => void
  onArrived: (e: CalendarEvent) => void
}) {
  const start = new Date(event.start)
  const dateLabel = start.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  const timeLabel = event.allDay ? 'Toute la journée' : `${formatTime(event.start)} – ${formatTime(event.end)}`
  const hex = calendarHex(event.attendance)
  // Calendrier d'origine du créneau : les écritures doivent viser le même (les ids
  // Google sont propres à un calendrier). Une occupation pointe vers son événement source.
  const actionCalendarId = event.isOccupation ? event.sourceCalendarId : event.calendarId

  const [savingAtt, setSavingAtt] = useState<Attendance | null>(null)
  const [attErr, setAttErr] = useState<string | null>(null)
  // Distingue « À reprogrammer » (date à définir) de « Déplacer et marquer reporté » dans les spinners.
  const [savingPending, setSavingPending] = useState(false)
  const isPast = new Date(event.end).getTime() < Date.now()
  // « Reporté » d'un entretien : on demande d'abord la nouvelle date/heure, puis on déplace le créneau.
  const [rescheduling, setRescheduling] = useState(false)
  const [newDate, setNewDate] = useState(() => toDateInput(new Date(event.start)))
  const [newStart, setNewStart] = useState(() => toTimeInput(new Date(event.start)))
  const [newEnd, setNewEnd] = useState(() => toTimeInput(new Date(event.end)))

  const mark = async (status: Attendance): Promise<boolean> => {
    setSavingAtt(status); setAttErr(null)
    try {
      const updated = await setEventAttendance(event.id, status, event.ownerId, actionCalendarId)
      onAttendance(updated)
      // « Arrivé » (entretien uniquement) → création du candidat pré-rempli puis redirection vers sa fiche.
      if (status === 'arrived' && event.isInterview) onArrived(updated)
      return true
    } catch (e) {
      setAttErr(e instanceof Error ? e.message : 'Erreur')
      return false
    } finally {
      setSavingAtt(null)
    }
  }

  const confirmReport = async () => {
    setAttErr(null)
    if (!newDate || !newStart || !newEnd) { setAttErr('Date et heures requises'); return }
    const start = localToISO(newDate, newStart)
    const end = localToISO(newDate, newEnd)
    if (new Date(end) <= new Date(start)) { setAttErr('La fin doit suivre le début'); return }
    setSavingAtt('postponed')
    try {
      const updated = await reportCalendarEvent(event.id, start, end, event.ownerId, actionCalendarId)
      onAttendance(updated)
      setRescheduling(false)
    } catch (e) {
      setAttErr(e instanceof Error ? e.message : 'Erreur')
    } finally {
      setSavingAtt(null)
    }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-[var(--ds-surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-start gap-3">
          <div className="mt-1.5 h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: hex }} />
          <h2 className="flex-1 text-[17px] font-extrabold leading-snug text-[var(--ds-text)]">{event.summary}</h2>
          {!isOccupation && onEdit && (
            <button onClick={onEdit} className="rounded-lg p-1.5 text-[var(--ds-text-subtle)] hover:bg-[var(--ds-surface-sunken)] hover:text-purple" title="Modifier"><IconEdit width={16} height={16} /></button>
          )}
        </div>
        {linkedLabel && (
          <p className="mb-3 flex items-start gap-2 rounded-lg bg-[var(--ds-surface-sunken)] px-3 py-2 text-[12px] text-[var(--ds-text-subtle)]">
            <IconCalendar width={14} height={14} className="mt-0.5 flex-shrink-0" />
            <span>Calendrier : {linkedLabel}</span>
          </p>
        )}
        {isOccupation && (
          <p className="mb-3 flex items-start gap-2 rounded-lg bg-[var(--ds-surface-sunken)] px-3 py-2 text-[12px] text-[var(--ds-text-subtle)]">
            <IconLock width={14} height={14} className="mt-0.5 flex-shrink-0" />
            <span>Créneau occupé par l'entretien d'un collègue de votre secteur : la présence reste modifiable, le créneau lui-même ne l'est pas.</span>
          </p>
        )}
        <div className="space-y-2 text-[13px] text-[var(--ds-text-muted)]">
          {!isOwn && (occupationOwnerName || ownerName) && (
            <p className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px] font-bold" style={{ backgroundColor: `${hex}22`, color: hex }}>
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: hex }} /> {occupationOwnerName || ownerName}
            </p>
          )}
          <p className="font-semibold capitalize text-[var(--ds-text)]">{dateLabel}</p>
          <p>{timeLabel}</p>
          {event.location && <p className="flex items-center gap-2"><IconMapPin width={14} height={14} className="text-[var(--ds-text-subtle)]" /> {event.location}</p>}
          {(event.attendeeEmail || attendeeFullName(event)) && (
            <p className="flex items-center gap-2">
              <IconMail width={14} height={14} className="text-[var(--ds-text-subtle)]" />
              {[attendeeFullName(event) || undefined, event.attendeeEmail].filter(Boolean).join(' · ')}
            </p>
          )}
          {event.description && (
            <div className="pt-1 text-[var(--ds-text-subtle)] [&_a]:font-semibold [&_a]:text-purple [&_a]:underline [&_a:hover]:text-purple-dark"
              dangerouslySetInnerHTML={{ __html: cleanHtml(event.description) }} />
          )}
        </div>

        {/* Présence : venu / pas venu / reporté / décliné, disponible sur tout créneau (entretien ou non), impacte les KPI. */}
        <div className="mt-4 rounded-xl bg-[var(--ds-surface-sunken)] p-3">
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-[var(--ds-text-subtle)]">Présence</p>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => mark('arrived')} disabled={savingAtt !== null}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-bold transition-colors disabled:opacity-60 ${event.attendance === 'arrived' ? 'border-success bg-[var(--ds-success-bg)] text-[var(--ds-success)]' : 'border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface)]'}`}>
              {savingAtt === 'arrived' ? <IconLoader width={14} height={14} className="animate-spin" /> : <IconUserCheck width={14} height={14} />} Venu
            </button>
            <button onClick={() => mark('noshow')} disabled={savingAtt !== null}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-bold transition-colors disabled:opacity-60 ${event.attendance === 'noshow' ? 'border-danger bg-[var(--ds-danger-bg)] text-[var(--ds-danger)]' : 'border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface)]'}`}>
              {savingAtt === 'noshow' ? <IconLoader width={14} height={14} className="animate-spin" /> : <IconUserRemove width={14} height={14} />} Pas venu
            </button>
            <button
              onClick={() => (event.isInterview ? setRescheduling((v) => !v) : mark('postponed'))}
              disabled={savingAtt !== null}
              style={event.attendance === 'postponed' ? { borderColor: '#60207E', backgroundColor: '#60207E14', color: '#60207E' } : undefined}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-bold transition-colors disabled:opacity-60 ${event.attendance !== 'postponed' ? 'border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface)]' : ''}`}>
              {savingAtt === 'postponed' ? <IconLoader width={14} height={14} className="animate-spin" /> : <IconRepeat width={14} height={14} />} Reporté
            </button>
            <button onClick={() => mark('declined')} disabled={savingAtt !== null}
              style={event.attendance === 'declined' ? { borderColor: '#111827', backgroundColor: '#11182714', color: '#111827' } : undefined}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[13px] font-bold transition-colors disabled:opacity-60 ${event.attendance !== 'declined' ? 'border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface)]' : ''}`}>
              {savingAtt === 'declined' ? <IconLoader width={14} height={14} className="animate-spin" /> : <IconClose width={14} height={14} />} Décliné
            </button>
          </div>
          {/* Report d'un entretien : le créneau est réellement déplacé à la nouvelle date/heure choisie. */}
          {rescheduling && event.isInterview && (
            <div className="mt-3 rounded-lg border border-[var(--ds-border)] bg-[var(--ds-surface)] p-3">
              <p className="mb-2 text-[12px] font-semibold text-[var(--ds-text-muted)]">Nouvelle date et heure de l’entretien</p>
              <div className="flex gap-2">
                <input type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} disabled={savingAtt !== null}
                  className="flex-1 rounded-lg border border-[var(--ds-border)] px-3 py-2 text-[13px] outline-none focus:border-purple" />
                <input type="time" value={newStart} onChange={(e) => setNewStart(e.target.value)} disabled={savingAtt !== null}
                  className="rounded-lg border border-[var(--ds-border)] px-2 py-2 text-[13px] outline-none focus:border-purple" />
                <input type="time" value={newEnd} onChange={(e) => setNewEnd(e.target.value)} disabled={savingAtt !== null}
                  className="rounded-lg border border-[var(--ds-border)] px-2 py-2 text-[13px] outline-none focus:border-purple" />
              </div>
              <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
                {/* Date pas encore fixée : on marque reporté sans déplacer le créneau (à reprogrammer plus tard). */}
                <button onClick={async () => {
                  setSavingPending(true)
                  if (await mark('postponed')) setRescheduling(false)
                  setSavingPending(false)
                }} disabled={savingAtt !== null}
                  className="mr-auto flex items-center gap-1.5 rounded-lg border border-[var(--ds-border)] px-3 py-1.5 text-[12px] font-bold text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-sunken)] disabled:opacity-60">
                  {savingPending && <IconLoader width={13} height={13} className="animate-spin" />} À reprogrammer
                </button>
                <button onClick={() => setRescheduling(false)} disabled={savingAtt !== null}
                  className="rounded-lg px-3 py-1.5 text-[12px] font-bold text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)] disabled:opacity-60">Annuler</button>
                <button onClick={confirmReport} disabled={savingAtt !== null}
                  className="flex items-center gap-1.5 rounded-lg bg-purple px-3 py-1.5 text-[12px] font-bold text-white hover:bg-purple-dark disabled:opacity-60">
                  {!savingPending && savingAtt === 'postponed' && <IconLoader width={13} height={13} className="animate-spin" />} Déplacer et marquer reporté
                </button>
              </div>
              <p className="mt-2 text-[11px] text-[var(--ds-text-subtle)]">Nouvelle date pas encore fixée ? Choisissez « À reprogrammer » : le créneau reste reporté en attendant.</p>
            </div>
          )}
          {event.isInterview && event.attendance === 'noshow' && (
            <p className="mt-2 text-[12px] text-[var(--ds-text-subtle)]">Un mail de proposition de rendez-vous a été envoyé.</p>
          )}
          {event.isInterview && event.attendance === 'postponed' && event.attendeeEmail && (
            <p className="mt-2 text-[12px] text-[var(--ds-text-subtle)]">Un mail de report a été envoyé au candidat.</p>
          )}
          {!isPast && event.attendance == null && (
            <p className="mt-2 text-[12px] text-[var(--ds-text-subtle)]">Le rendez-vous n'a pas encore eu lieu.</p>
          )}
          {attErr && <p className="mt-2 text-[12px] text-[var(--ds-danger)]">{attErr}</p>}
        </div>

        <div className="mt-5 flex items-center gap-2">
          {(event.meetingLink || event.hangoutLink) && (
            <a href={event.meetingLink || event.hangoutLink} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-lg bg-purple px-3 py-2 text-[13px] font-bold text-white hover:bg-purple-dark"><IconVideo width={15} height={15} /> Rejoindre</a>
          )}
          {event.htmlLink && (
            <a href={event.htmlLink} target="_blank" rel="noreferrer" className="rounded-lg border border-[var(--ds-border)] px-3 py-2 text-[13px] font-bold text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-sunken)]">Ouvrir dans Google</a>
          )}
          <button onClick={onClose} className="ml-auto rounded-lg px-3 py-2 text-[13px] font-bold text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)]">Fermer</button>
        </div>
      </div>
    </div>
  )
}

function EventForm({ event, ownerId, users, selfId, defaultStart, defaultEnd, onClose, onSaved }: {
  event?: CalendarEvent; ownerId?: number
  users: CalendarUser[]; selfId: number
  defaultStart?: Date; defaultEnd?: Date
  onClose: () => void; onSaved: () => void
}) {
  const isEdit = Boolean(event)
  // Propriétaire du calendrier cible : figé en édition (le créneau existe déjà chez lui),
  // choisissable à la création parmi les RH/responsables connectés. Défaut : soi-même.
  const [targetId, setTargetId] = useState<number>(ownerId ?? selfId)
  // La liste ne contient que des RH/responsables (+ soi) : tous connectés sont assignables.
  const assignableUsers = useMemo(() => users.filter((u) => u.connected), [users])
  const ownerName = useMemo(() => {
    const u = users.find((x) => x.id === (ownerId ?? targetId))
    return u ? `${u.firstName} ${u.lastName}`.trim() : undefined
  }, [users, ownerId, targetId])
  // Calendriers liés du propriétaire de l'agenda : seuls `owner`/`writer` peuvent
  // recevoir un créneau (les autres restent en affichage seul).
  const ownerSources = useMemo(
    () => (users.find((u) => u.id === (ownerId ?? targetId))?.sources ?? []).filter(isWritableSource),
    [users, ownerId, targetId],
  )
  // Calendrier cible du créneau (principal par défaut). Figé en édition : le
  // créneau existe déjà dans son calendrier.
  const [calendarId, setCalendarId] = useState<string>(event?.calendarId ?? 'primary')
  // Calendrier cible du lien de réservation envoyé par « Proposer un entretien »
  // ('' = calendrier par défaut des réglages de réservation).
  const [proposeCalendarId, setProposeCalendarId] = useState<string>('')
  // Signature RH (image Drive) à apposer au mail de proposition, comme la confirmation.
  const signatureImage = useRhMailTemplatesStore((s) => s.signatureImage)
  const loadMailTemplates = useRhMailTemplatesStore((s) => s.load)
  useEffect(() => { loadMailTemplates() }, [loadMailTemplates])
  const initStart = event ? new Date(event.start) : (defaultStart ?? new Date())
  const initEnd = event ? new Date(event.end) : (defaultEnd ?? new Date(initStart.getTime() + 3600000))

  const [summary, setSummary] = useState(event?.summary ?? '')
  const [date, setDate] = useState(toDateInput(initStart))
  const [startTime, setStartTime] = useState(toTimeInput(initStart))
  const [endTime, setEndTime] = useState(toTimeInput(initEnd))
  const [location, setLocation] = useState(event?.location ?? '')
  const [attendeeEmail, setAttendeeEmail] = useState(event?.attendeeEmail ?? '')
  // Nom / prénom de l'invité : optionnels, servent à la recherche par nom dans le calendrier.
  const [attendeeFirstName, setAttendeeFirstName] = useState(event?.attendeeFirstName ?? '')
  const [attendeeLastName, setAttendeeLastName] = useState(event?.attendeeLastName ?? '')
  const [meetingLink, setMeetingLink] = useState(event?.meetingLink ?? '')
  const [description, setDescription] = useState(event?.description ?? '')
  // Type de créneau : pilote le flag "entretien" (compté KPI RH).
  const [slotType, setSlotType] = useState<'entretien' | 'autre'>(event?.isInterview ? 'entretien' : 'autre')
  const isInterview = slotType === 'entretien'
  // Proposer un entretien : au lieu de poser un créneau, on envoie au candidat
  // le lien de réservation (emploi du temps + créneaux libres) par mail.
  const [propose, setPropose] = useState(false)
  const [proposeNote, setProposeNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  const pickType = (t: 'entretien' | 'autre') => {
    setSlotType(t)
    if (t === 'entretien' && !summary.trim()) setSummary('Entretien')
  }

  const sendProposition = async () => {
    setErr(null)
    const email = attendeeEmail.trim()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setErr('Renseignez l\'email du candidat ci-dessus'); return }
    setBusy(true)
    try {
      const settings = await fetchMyBookingSettings()
      if (!settings.enabled) {
        setErr('Activez d\'abord votre page de réservation (bouton Partager).'); setBusy(false); return
      }
      const proposalSource = ownerSources.find((source) => source.calendarId === proposeCalendarId)
      const url = bookingPublicUrl(settings.slug, proposalSource?.shareKey)
      const linkHtml = `<a href="${url}">${url}</a>`
      const note = proposeNote.trim()
        ? `<p>${DOMPurify.sanitize(proposeNote.trim()).replace(/\n/g, '<br/>')}</p>`
        : ''

      // Modèle configuré dans les paramètres ({{lien}}), sinon mail par défaut.
      let subject: string
      let html: string
      if (settings.propositionBody && settings.propositionBody.trim()) {
        subject = settings.propositionSubject || 'Proposition de rendez-vous — Disciplina'
        const tpl = settings.propositionBody
        html = tpl.includes('{{lien}}')
          ? tpl.replace(/\{\{lien\}\}/g, linkHtml)
          : `${tpl}<p>${linkHtml}</p>`
        if (note) html += note
      } else {
        subject = settings.propositionSubject || 'Proposition de rendez-vous — Disciplina'
        html =
          `<p>Bonjour,</p>` +
          `<p>Nous vous proposons de choisir un créneau d'entretien à votre convenance :</p>` +
          `<p>${linkHtml}</p>` +
          note +
          `<p>À très vite,<br/>L'équipe Disciplina</p>`
      }

      if (signatureImage) {
        html += `<br/><img src="${signatureImage}" alt="signature" style="width:100%;max-width:480px;height:auto"/>`
      }

      const res = await apiFetch('/api/email/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: email, subject, body: html }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Échec de l\'envoi')
      setSent(true)
      setTimeout(onSaved, 800)
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Erreur'); setBusy(false)
    }
  }

  const submit = async () => {
    if (propose) { await sendProposition(); return }
    setErr(null)
    if (!summary.trim()) { setErr('Titre requis'); return }
    const link = meetingLink.trim()
    if (link && !/^https?:\/\//i.test(link)) { setErr('Lien invalide (http/https requis)'); return }
    const email = attendeeEmail.trim()
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { setErr('Email invité invalide'); return }
    if (isInterview && !email) { setErr('Email invité requis pour un entretien'); return }
    const input: CalendarEventInput = {
      summary: summary.trim(),
      start: localToISO(date, startTime),
      end: localToISO(date, endTime),
      location: location.trim() || undefined,
      attendeeEmail: email || undefined,
      attendeeFirstName: attendeeFirstName.trim() || undefined,
      attendeeLastName: attendeeLastName.trim() || undefined,
      meetingLink: link || undefined,
      description: description.trim() || undefined,
      isInterview,
    }
    if (new Date(input.end) <= new Date(input.start)) { setErr('Fin doit suivre le début'); return }
    setBusy(true)
    try {
      // ownerId omis (undefined) quand c'est son propre agenda → route par défaut sur soi.
      const owner = (isEdit ? ownerId : targetId)
      const ownerArg = owner != null && owner !== selfId ? owner : undefined
      const targetCalendar = isEdit ? (event?.calendarId ?? 'primary') : calendarId
      if (isEdit && event) await updateCalendarEvent(event.id, input, ownerArg, targetCalendar)
      else await createCalendarEvent(input, ownerArg, targetCalendar)
      onSaved()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Erreur'); setBusy(false)
    }
  }

  const remove = async () => {
    if (!event || !confirm('Supprimer ce créneau ?')) return
    setBusy(true); setErr(null)
    try {
      await deleteCalendarEvent(
        event.id,
        ownerId != null && ownerId !== selfId ? ownerId : undefined,
        event.calendarId ?? 'primary',
      )
      onSaved()
    }
    catch (e) { setErr(e instanceof Error ? e.message : 'Erreur'); setBusy(false) }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-[var(--ds-surface)] p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[17px] font-extrabold text-[var(--ds-text)]">{isEdit ? 'Modifier le créneau' : 'Nouveau créneau'}</h2>
          <button onClick={onClose} className="rounded-lg p-1 text-[var(--ds-text-subtle)] hover:bg-[var(--ds-surface-sunken)]"><IconClose width={18} height={18} /></button>
        </div>

        <div className="space-y-3">
          <input autoFocus value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Titre"
            className="w-full rounded-lg border border-[var(--ds-border)] px-3 py-2 text-[14px] font-semibold outline-none focus:border-purple" />

          {/* Agenda cible : choix du RH à la création, figé en édition. */}
          {!isEdit ? (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--ds-border)] px-3 focus-within:border-purple">
              <IconUser width={15} height={15} className="flex-shrink-0 text-[var(--ds-text-subtle)]" />
              <select
                value={targetId}
                onChange={(e) => { setTargetId(Number(e.target.value)); setCalendarId('primary') }}
                className="w-full bg-transparent py-2 text-[13px] outline-none"
              >
                {assignableUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {`${u.firstName} ${u.lastName}`.trim()}{u.isSelf ? ' (moi)' : ''}
                  </option>
                ))}
              </select>
            </div>
          ) : ownerId != null && ownerId !== selfId && ownerName ? (
            <div className="flex items-center gap-2 rounded-lg bg-purple-light px-3 py-2 text-[12px] font-semibold text-purple">
              <IconUser width={14} height={14} /> Agenda de {ownerName}
            </div>
          ) : null}

          {/* Calendrier cible : principal ou calendrier Google lié du propriétaire. */}
          {ownerSources.length > 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--ds-border)] px-3 focus-within:border-purple">
              <IconCalendar width={15} height={15} className="flex-shrink-0 text-[var(--ds-text-subtle)]" />
              {isEdit ? (
                <span className="w-full py-2 text-[13px] text-[var(--ds-text-muted)]">
                  {ownerSources.find((source) => source.calendarId === (event?.calendarId ?? 'primary'))?.label
                    ?? (event?.calendarId && event.calendarId !== 'primary' ? 'Calendrier lié' : 'Agenda principal')}
                </span>
              ) : (
                <select
                  value={calendarId}
                  onChange={(e) => setCalendarId(e.target.value)}
                  className="w-full bg-transparent py-2 text-[13px] outline-none"
                  aria-label="Calendrier du créneau"
                >
                  <option value="primary">Agenda principal</option>
                  {ownerSources.map((source) => (
                    <option key={source.calendarId} value={source.calendarId}>{source.label}</option>
                  ))}
                </select>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="flex-1 rounded-lg border border-[var(--ds-border)] px-3 py-2 text-[13px] outline-none focus:border-purple" />
            <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} className="rounded-lg border border-[var(--ds-border)] px-2 py-2 text-[13px] outline-none focus:border-purple" />
            <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} className="rounded-lg border border-[var(--ds-border)] px-2 py-2 text-[13px] outline-none focus:border-purple" />
          </div>

          <LocationPicker value={location} onChange={setLocation} autoDefault={!isEdit} />

          {/* Nom / prénom de l'invité : optionnels, utilisés par la recherche du calendrier. */}
          <div className="flex gap-2">
            <input type="text" value={attendeeFirstName} onChange={(e) => setAttendeeFirstName(e.target.value)} placeholder="Prénom de l'invité (optionnel)"
              className="w-1/2 rounded-lg border border-[var(--ds-border)] px-3 py-2 text-[13px] outline-none focus:border-purple" />
            <input type="text" value={attendeeLastName} onChange={(e) => setAttendeeLastName(e.target.value)} placeholder="Nom de l'invité (optionnel)"
              className="w-1/2 rounded-lg border border-[var(--ds-border)] px-3 py-2 text-[13px] outline-none focus:border-purple" />
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-[var(--ds-border)] px-3 focus-within:border-purple">
            <IconMail width={15} height={15} className="flex-shrink-0 text-[var(--ds-text-subtle)]" />
            <input type="email" value={attendeeEmail} onChange={(e) => setAttendeeEmail(e.target.value)}
              aria-required={isInterview}
              placeholder={isInterview
                ? "Email de l'invité (requis pour un entretien)"
                : "Email de l'invité (envoie une confirmation)"}
              className="w-full bg-transparent py-2 text-[13px] outline-none" />
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-[var(--ds-border)] px-3 focus-within:border-purple">
            <IconLink width={15} height={15} className="flex-shrink-0 text-[var(--ds-text-subtle)]" />
            <input type="url" value={meetingLink} onChange={(e) => setMeetingLink(e.target.value)} placeholder="Lien du rendez-vous (visio, optionnel)"
              className="w-full bg-transparent py-2 text-[13px] outline-none" />
          </div>

          <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Description (optionnel)" rows={2}
            className="w-full resize-none rounded-lg border border-[var(--ds-border)] px-3 py-2 text-[13px] outline-none focus:border-purple" />

          <div className="pt-1">
            <p className="mb-1.5 text-[12px] font-semibold text-[var(--ds-text-subtle)]">Type de créneau</p>
            <div className="flex gap-2">
              {([['entretien', 'Entretien'], ['autre', 'Autre']] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={slotType === key}
                  onClick={() => pickType(key)}
                  className={`flex-1 rounded-full border px-3 py-2 text-[13px] font-semibold transition-colors ${
                    slotType === key
                      ? 'border-purple bg-purple/10 text-purple'
                      : 'border-[var(--ds-border)] text-[var(--ds-text-subtle)] hover:border-purple'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {isInterview && (
              <p className="mt-1 text-[11px] text-[var(--ds-text-subtle)]">Compté dans les KPI RH.</p>
            )}
          </div>

          {/* Proposer un entretien : envoie le lien de réservation par mail au candidat. */}
          {!isEdit && (
          <div className="rounded-lg border border-[var(--ds-border)] p-3">
            <label className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ds-text-muted)]">
              <input type="checkbox" checked={propose} onChange={(e) => setPropose(e.target.checked)} className="accent-purple" />
              Proposer un entretien (envoyer le lien de réservation)
            </label>
            {propose && (
              <div className="mt-3 space-y-2">
                <p className="text-[12px] text-[var(--ds-text-subtle)]">
                  Le lien de votre emploi du temps sera envoyé à l'email de l'invité saisi ci-dessus.
                </p>
                <textarea value={proposeNote} onChange={(e) => setProposeNote(e.target.value)} placeholder="Message personnalisé (optionnel)" rows={2}
                  className="w-full resize-none rounded-lg border border-[var(--ds-border)] px-3 py-2 text-[13px] outline-none focus:border-purple" />
                {ownerSources.length > 0 && (
                  <div className="flex items-center gap-2 rounded-lg border border-[var(--ds-border)] px-3 focus-within:border-purple">
                    <IconCalendar width={15} height={15} className="flex-shrink-0 text-[var(--ds-text-subtle)]" />
                    <select
                      value={proposeCalendarId}
                      onChange={(e) => setProposeCalendarId(e.target.value)}
                      className="w-full bg-transparent py-2 text-[13px] outline-none"
                      aria-label="Calendrier du rendez-vous réservé"
                    >
                      <option value="">Calendrier par défaut</option>
                      {ownerSources.map((source) => (
                        <option key={source.calendarId} value={source.calendarId}>{source.label}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>
          )}

          {err && <p className="text-[12px] text-[var(--ds-danger)]">{err}</p>}
          {sent && <p className="text-[12px] font-semibold text-[var(--ds-success)]">Proposition envoyée ✓</p>}
        </div>

        <div className="mt-5 flex items-center gap-2">
          {isEdit && (
            <button onClick={remove} disabled={busy} className="flex items-center gap-1.5 rounded-lg border border-danger/30 bg-[var(--ds-danger-bg)] px-3 py-2 text-[13px] font-bold text-[var(--ds-danger)] hover:bg-danger/10 disabled:opacity-60">
              <IconTrash width={15} height={15} /> Supprimer
            </button>
          )}
          <button onClick={onClose} className="ml-auto rounded-lg px-3 py-2 text-[13px] font-bold text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)]">Annuler</button>
          <button onClick={submit} disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-purple px-4 py-2 text-[13px] font-bold text-white hover:bg-purple-dark disabled:opacity-60">
            {busy && <IconLoader width={15} height={15} className="animate-spin" />} {propose ? 'Envoyer la proposition' : isEdit ? 'Enregistrer' : 'Créer'}
          </button>
        </div>
      </div>
    </div>
  )
}
