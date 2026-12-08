import { useEffect, useState } from 'react'
import {
  IconCalendar,
  IconChevronLeft,
  IconChevronRight,
  IconClock,
  IconForbidden,
  IconPlus,
  IconTrash,
  IconTraining,
} from '@/components/ui/icons'
import Badge from '@/components/ui/Badge'
import Button from '@/components/ui/Button'
import Card, { CardHeader } from '@/components/ui/Card'
import EmargementLink from '@/components/formateur/EmargementLink'
import EmptyState from '@/components/ui/EmptyState'
import InputField from '@/components/ui/InputField'
import PageHeader from '@/components/ui/PageHeader'
import { LoadingPanel } from '@/components/ui/Spinner'
import {
  createFormateurUnavailability,
  deleteFormateurUnavailability,
  fetchFormateurCalendar,
  fetchFormateurUnavailabilities,
} from '@/api/formateurApp'
import type { FormateurAvailability, FormateurCalendar, FormateurSeance } from '@/types/formateur'
import { formatSeanceDate, seanceProgram } from '@/utils/emargement'
import {
  MONTHS,
  WEEKDAYS,
  addDays,
  addMonths,
  buildMonthGrid,
  startOfWeek,
  ymd,
} from '@/utils/calendar'

/**
 * Planning du formateur : mois courant, séances et indisponibilités.
 *
 * La grille est locale (pas de Google Agenda : un intervenant n'a pas
 * forcément de compte autorisé) et mobile-first — un formateur consulte son
 * planning depuis son téléphone. Le blocage réel est côté serveur ; déclarer
 * une indisponibilité ici empêche l'affectation d'une séance ce jour-là.
 */
export default function CalendrierFormateur() {
  const [viewDate, setViewDate] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1))
  const [calendar, setCalendar] = useState<FormateurCalendar | null>(null)
  const [unavailabilities, setUnavailabilities] = useState<FormateurAvailability[]>([])
  const [selectedDay, setSelectedDay] = useState(() => ymd(new Date()))
  const [reason, setReason] = useState('')
  /** Fin de plage facultative : vide = uniquement `selectedDay`. */
  const [endDay, setEndDay] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  /** Clé de la dernière requête aboutie : `loading` s'en déduit, sans setState dans l'effet. */
  const [loadedKey, setLoadedKey] = useState<string | null>(null)

  const viewYear = viewDate.getFullYear()
  const viewMonth = viewDate.getMonth()
  const requestKey = `${viewYear}-${viewMonth}-${refreshKey}`
  const loading = loadedKey !== requestKey

  useEffect(() => {
    let alive = true
    // Fenêtre chargée : la grille complète du mois (débordement des semaines inclus).
    const gridStart = startOfWeek(new Date(viewYear, viewMonth, 1))
    const gridEnd = addDays(gridStart, 41)
    Promise.all([fetchFormateurCalendar(ymd(gridStart), ymd(gridEnd)), fetchFormateurUnavailabilities()]).then(
      ([data, ranges]) => {
        if (!alive) return
        setCalendar(data)
        setUnavailabilities(ranges)
        setError(null)
        setLoadedKey(requestKey)
      },
      (err: unknown) => {
        if (!alive) return
        setError(err instanceof Error ? err.message : 'Chargement du planning impossible')
        setLoadedKey(requestKey)
      },
    )
    return () => {
      alive = false
    }
  }, [viewYear, viewMonth, refreshKey, requestKey])

  const seancesByDay = new Map<string, FormateurSeance[]>()
  for (const seance of calendar?.seances ?? []) {
    const list = seancesByDay.get(seance.date)
    if (list) list.push(seance)
    else seancesByDay.set(seance.date, [seance])
  }

  const coveringRange = unavailabilities.find(
    (entry) => entry.fromDate <= selectedDay && entry.toDate >= selectedDay,
  )
  const selectedSeances = seancesByDay.get(selectedDay) ?? []
  const todayKey = ymd(new Date())

  const upcoming = unavailabilities
    .filter((entry) => entry.toDate >= todayKey)
    .sort((a, b) => a.fromDate.localeCompare(b.fromDate))

  function goToMonth(delta: number) {
    setViewDate((date) => addMonths(date, delta))
  }

  function goToToday() {
    const now = new Date()
    setViewDate(new Date(now.getFullYear(), now.getMonth(), 1))
    setSelectedDay(ymd(now))
  }

  async function markUnavailable() {
    if (!selectedDay) return
    setSaving(true)
    setError(null)
    try {
      await createFormateurUnavailability({
        fromDate: selectedDay,
        toDate: endDay || null,
        reason: reason.trim() || null,
      })
      setReason('')
      setEndDay('')
      setRefreshKey((key) => key + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Déclaration impossible')
    } finally {
      setSaving(false)
    }
  }

  async function removeUnavailable(entry: FormateurAvailability) {
    setSaving(true)
    setError(null)
    try {
      await deleteFormateurUnavailability(entry.id)
      setRefreshKey((key) => key + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Retrait impossible')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1000px] px-4 py-6 sm:px-6">
      <PageHeader
        eyebrow="Espace formateur"
        title="Mon planning"
        description="Vos séances et vos indisponibilités. Un jour déclaré indisponible ne peut plus recevoir de séance : le service pédagogique doit vous contacter pour le rouvrir."
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => goToMonth(-1)}
            aria-label="Mois précédent"
            className="rounded-full border border-[var(--ds-border)] p-2 text-[var(--ds-text-muted)] transition-colors hover:bg-[var(--ds-surface-sunken)]"
          >
            <IconChevronLeft width={16} height={16} />
          </button>
          <h2 className="min-w-[150px] text-center text-base font-bold capitalize text-[var(--ds-text)] sm:min-w-[180px] sm:text-lg">
            {MONTHS[viewMonth]} {viewYear}
          </h2>
          <button
            type="button"
            onClick={() => goToMonth(1)}
            aria-label="Mois suivant"
            className="rounded-full border border-[var(--ds-border)] p-2 text-[var(--ds-text-muted)] transition-colors hover:bg-[var(--ds-surface-sunken)]"
          >
            <IconChevronRight width={16} height={16} />
          </button>
          <Button variant="ghost" size="sm" onClick={goToToday}>
            Aujourd’hui
          </Button>
        </div>
        <p className="flex items-center gap-3 text-[12px] text-[var(--ds-text-subtle)]">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--ds-accent)]" /> Séance
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-[var(--ds-danger)]" /> Indisponible
          </span>
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="mb-4 rounded-[var(--radius-md)] bg-[var(--ds-danger-bg)] px-4 py-3 text-[13px] text-[var(--ds-danger)]"
        >
          {error}
        </p>
      )}

      {loading && !calendar ? (
        <LoadingPanel message="Chargement de votre planning…" />
      ) : (
        <div
          aria-busy={loading}
          className={[
            'overflow-hidden rounded-2xl border border-[var(--ds-border)] bg-[var(--ds-surface)] shadow-sm',
            loading ? 'opacity-60 transition-opacity' : '',
          ].join(' ')}
        >
          <div className="grid grid-cols-7 border-b border-[var(--ds-border)]">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="px-1 py-2 text-center text-[10px] font-bold uppercase tracking-wide text-[var(--ds-text-subtle)] sm:px-2 sm:py-2.5 sm:text-[12px]"
              >
                {day}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {buildMonthGrid(viewYear, viewMonth).map((day) => {
              const key = ymd(day)
              const inMonth = day.getMonth() === viewMonth
              const daySeances = seancesByDay.get(key) ?? []
              const unavailable = unavailabilities.some(
                (entry) => entry.fromDate <= key && entry.toDate >= key,
              )
              const selected = key === selectedDay
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setSelectedDay(key)
                    setEndDay('')
                  }}
                  aria-pressed={selected}
                  aria-label={`${day.toLocaleDateString('fr-FR')}${daySeances.length ? `, ${daySeances.length} séance(s)` : ''}${unavailable ? ', indisponible' : ''}`}
                  className={[
                    'flex min-h-[68px] flex-col items-stretch gap-0.5 border-b border-r border-[var(--ds-border)] p-1 text-left transition-colors sm:min-h-[96px] sm:p-1.5',
                    unavailable ? 'bg-[var(--ds-danger-bg)]' : inMonth ? 'bg-[var(--ds-surface)]' : 'bg-[var(--ds-surface-sunken)]/60',
                    selected ? 'ring-2 ring-inset ring-[var(--ds-accent)]' : 'hover:bg-[var(--ds-surface-sunken)]',
                  ].join(' ')}
                >
                  <span className="flex items-center justify-between">
                    {unavailable ? (
                      <IconForbidden width={12} height={12} className="text-[var(--ds-danger)]" />
                    ) : (
                      <span />
                    )}
                    <span
                      className={[
                        'flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold sm:h-6 sm:w-6 sm:text-[12px]',
                        key === todayKey
                          ? 'bg-[var(--ds-accent)] text-white'
                          : inMonth
                            ? 'text-[var(--ds-text-muted)]'
                            : 'text-[var(--ds-text-subtle)]',
                      ].join(' ')}
                    >
                      {day.getDate()}
                    </span>
                  </span>
                  {unavailable && (
                    <span className="hidden truncate text-[10px] font-bold uppercase tracking-wide text-[var(--ds-danger)] sm:block">
                      Indisponible
                    </span>
                  )}
                  {daySeances.slice(0, 2).map((seance) => (
                    <span
                      key={seance.id}
                      className="flex min-w-0 items-center gap-1 truncate rounded bg-[var(--ds-accent-soft)] px-1 py-0.5 text-[10px] font-semibold text-[var(--ds-accent)]"
                    >
                      <IconClock width={10} height={10} className="shrink-0" />
                      <span className="truncate">{seance.startTime}</span>
                    </span>
                  ))}
                  {daySeances.length > 2 && (
                    <span className="px-1 text-[10px] text-[var(--ds-text-subtle)]">
                      +{daySeances.length - 2}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader
            title={<span className="capitalize">{formatSeanceDate(selectedDay)}</span>}
            description={
              selectedSeances.length
                ? `${selectedSeances.length} séance${selectedSeances.length > 1 ? 's' : ''} ce jour`
                : 'Aucune séance ce jour'
            }
            actions={
              coveringRange ? (
                <Badge tone="danger">Indisponible</Badge>
              ) : (
                <Badge tone="success">Disponible</Badge>
              )
            }
          />

          {selectedSeances.length === 0 ? (
            <p className="rounded-[var(--radius-md)] border border-dashed border-[var(--ds-border-strong)] px-4 py-6 text-center text-[13px] text-[var(--ds-text-subtle)]">
              Aucune intervention planifiée à cette date.
            </p>
          ) : (
            <ul className="space-y-2">
              {selectedSeances.map((seance) => (
                <li
                  key={seance.id}
                  className="rounded-[var(--radius-md)] border border-[var(--ds-border)] px-3.5 py-2.5"
                >
                  <p className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ds-text)]">
                    <IconClock width={14} height={14} className="shrink-0 text-[var(--ds-text-subtle)]" />
                    {seance.startTime} – {seance.endTime}
                  </p>
                  <p className="mt-1 flex items-start gap-2 text-[12px] text-[var(--ds-text-muted)]">
                    <IconTraining width={13} height={13} className="mt-0.5 shrink-0" />
                    <span>
                      <span className="font-semibold text-[var(--ds-text)]">{seance.sessionNom}</span>
                      {seanceProgram(seance) ? ` · ${seanceProgram(seance)}` : ''}
                    </span>
                  </p>
                  <EmargementLink url={seance.emargementUrl} className="mt-2" label="Émargement" />
                  {coveringRange && (
                    <p className="mt-2 text-[11px] text-[var(--ds-danger)]">
                      Attention : ce jour est déclaré indisponible alors qu’une séance y est planifiée.
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}

          <div className="mt-5 border-t border-[var(--ds-border)] pt-4">
            {coveringRange ? (
              <div className="space-y-3">
                <p className="text-[13px] text-[var(--ds-text-muted)]">
                  {coveringRange.fromDate === coveringRange.toDate
                    ? 'Vous êtes déclaré indisponible ce jour.'
                    : `Vous êtes indisponible du ${formatSeanceDate(coveringRange.fromDate)} au ${formatSeanceDate(coveringRange.toDate)}.`}
                  {coveringRange.reason && (
                    <span className="mt-1 block text-[12px] text-[var(--ds-text-subtle)]">
                      Motif : {coveringRange.reason}
                    </span>
                  )}
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<IconTrash width={15} height={15} />}
                  isLoading={saving}
                  onClick={() => removeUnavailable(coveringRange)}
                >
                  {coveringRange.fromDate === coveringRange.toDate
                    ? 'Retirer l’indisponibilité'
                    : 'Retirer toute la période'}
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="flex items-start gap-2 text-[13px] text-[var(--ds-text-muted)]">
                  <IconForbidden width={15} height={15} className="mt-0.5 shrink-0 text-[var(--ds-danger)]" />
                  Déclarez ce jour indisponible : aucune séance ne pourra vous y être affectée.
                </p>
                <div className="space-y-2">
                  <p className="text-[13px] text-[var(--ds-text-muted)]">
                    Du <span className="font-semibold capitalize text-[var(--ds-text)]">{formatSeanceDate(selectedDay)}</span>
                  </p>
                  <InputField
                    id="indisponibilite-fin"
                    label="Jusqu’au (facultatif)"
                    type="date"
                    value={endDay}
                    min={selectedDay}
                    onChange={(event) => setEndDay(event.target.value)}
                    hint="Vide = une seule journée. Choisissez une date pour couvrir une période."
                  />
                </div>
                <InputField
                  id="indisponibilite-motif"
                  label="Motif (facultatif)"
                  value={reason}
                  maxLength={200}
                  placeholder="Congé, formation, rendez-vous…"
                  onChange={(event) => setReason(event.target.value)}
                />
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<IconPlus width={15} height={15} />}
                  isLoading={saving}
                  onClick={markUnavailable}
                >
                  {endDay ? 'Déclarer cette période indisponible' : 'Je suis indisponible ce jour'}
                </Button>
              </div>
            )}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Indisponibilités à venir"
            description="Déclarées depuis cet espace ou saisies par le service pédagogique."
            actions={<IconCalendar width={18} height={18} className="text-[var(--ds-text-subtle)]" />}
          />

          {upcoming.length === 0 ? (
            <EmptyState
              icon={<IconCalendar width={22} height={22} />}
              title="Aucune indisponibilité déclarée"
              description="Sélectionnez un jour dans le calendrier pour le marquer indisponible."
            />
          ) : (
            <ul className="space-y-2">
              {upcoming.map((entry) => (
                <li
                  key={entry.id}
                  className="flex items-start justify-between gap-3 rounded-[var(--radius-md)] border border-[var(--ds-border)] px-3.5 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-[var(--ds-text)]">
                      {entry.fromDate === entry.toDate
                        ? formatSeanceDate(entry.fromDate)
                        : `${formatSeanceDate(entry.fromDate)} → ${formatSeanceDate(entry.toDate)}`}
                    </p>
                    {entry.reason && (
                      <p className="mt-0.5 truncate text-[12px] text-[var(--ds-text-subtle)]">{entry.reason}</p>
                    )}
                    <p className="mt-0.5 text-[11px] text-[var(--ds-text-subtle)]">
                      {entry.createdBy === 'formateur' ? 'Déclarée par vous' : 'Saisie par le service pédagogique'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeUnavailable(entry)}
                    disabled={saving}
                    title="Retirer cette indisponibilité"
                    aria-label="Retirer cette indisponibilité"
                    className="shrink-0 rounded-md p-1.5 text-[var(--ds-text-subtle)] transition-colors hover:bg-[var(--ds-danger-bg)] hover:text-[var(--ds-danger)] disabled:opacity-50"
                  >
                    <IconTrash width={15} height={15} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
