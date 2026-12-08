import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';

import ChipGroup from '@/components/ui/ChipGroup';
import { IconChart, IconChevronDown, IconClose, IconLoader, IconRefresh, IconSearch } from '@/components/ui/icons';
import { JOB_STATUS_BADGE_CLASS, JOB_STATUS_LABELS, JOB_STATUS_ORDER } from '@/constants/jobStatus';
import { SECTEUR_KEYS, SECTEUR_LABELS, type SecteurKey } from '@/constants/secteurs';
import { SECTOR_LABELS } from '@/data/sectors';
import { OfferStatus, Sector, formatEnumLabel } from '@/features/matching/constants/jobEnums';
import { ANNEMASSE_REGION_COMMUNES, ANNEMASSE_REGION_LABELS, REGION_COMMUNES } from '@/features/matching/constants/regions';
import { candidateGraphqlClient, offerGraphqlClient } from '@/graphql/client';
import {
  useAllNeedsAnalysesPage,
  useUpdateNeedsAnalysisActivationDate,
  useUpdateNeedsAnalysisIndicator,
  useUpdateNeedsAnalysisTracking,
  useUpdateOfferActive,
} from '@/graphql/hooks';
import {
  GET_IMMERSING_CANDIDATES_MAP,
  GET_OFFER_HISTORY,
  GET_OFFERS_DIRECTORY,
  OFFERS_BY_NEEDS_ANALYSIS,
} from '@/graphql/queries';
import { TitleProfessionalType } from '@/types/candidate';
import type { NeedsAnalysis } from '@/types/needsAnalysis';
import { toSlug } from '@/utils/slug';

const DIRECTORY_PAGE_SIZE = 500;

const TP_ORDER = Object.values(TitleProfessionalType) as string[];

/** Minuscule + accents retirés : « Éco » et « eco » se correspondent. */
function foldSearch(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function analysisTps(analysis: NeedsAnalysis): string[] {
  return [...new Set((analysis.positions ?? []).flatMap((p) => (p.desiredTp ?? []).map((t) => t.tpType).filter(Boolean) as string[]))].sort();
}

/** Statut affiché (reflète `DirectoryActiveBadge`) : `abStatus` manquant = Inactive. */
function effectiveAbStatus(analysis: NeedsAnalysis): string {
  return analysis.abStatus ?? 'INACTIVE';
}

const DIRECTORY_STATUSES = ['ACTIVE', 'ARCHIVED', 'INACTIVE'] as const;

const DIRECTORY_STATUS_LABELS: Record<string, string> = {
  ACTIVE: 'Active',
  ARCHIVED: 'Archivée',
  INACTIVE: 'Inactive',
};

/**
 * Statut effectif d'une ligne de l'annuaire : l'override porté par l'offre
 * prime ; sinon la ligne hérite du statut de l'AB parente (ligne sans offre incluse).
 */
function effectiveRowStatus(analysis: NeedsAnalysis, offer: DirectoryOffer | null): string {
  if (offer?.isActive === true) return 'ACTIVE';
  if (offer?.isActive === false) return 'INACTIVE';
  return effectiveAbStatus(analysis);
}

// Secteurs d'activité (issus de `companyInfos.activities`) proposés dans le filtre.
const DIRECTORY_ACTIVITY_SECTORS = Object.values(Sector).filter((s) => s !== Sector.NONE);

/**
 * Date d'activation de l'AB : dernier passage au statut effectif ACTIVE.
 * Repli sur la date de création pour les documents antérieurs au suivi.
 */
function activationDateOf(analysis: NeedsAnalysis): string | null | undefined {
  return analysis.lastActiveAt ?? analysis.createdAt;
}

/** Filtres « entreprise » de l'annuaire (communs à la liste et au récapitulatif). */
interface DirectoryCompanyFilters {
  needle: string;
  /** `null` = filtre secteur d'activité ignoré (récapitulatif). */
  activities: Set<string> | null;
  minTime: number | null;
  maxTime: number | null;
}

function matchesCompanyFilters(a: NeedsAnalysis, f: DirectoryCompanyFilters): boolean {
  if (f.needle && !foldSearch(a.companyInfos?.name ?? '').includes(f.needle)) return false;
  const activities = f.activities;
  if (activities && activities.size > 0) {
    const companyActivities = a.companyInfos?.activities ?? [];
    if (!companyActivities.some((act) => activities.has(act))) return false;
  }
  if (f.minTime != null || f.maxTime != null) {
    const activation = activationDateOf(a);
    const activated = activation ? new Date(activation).getTime() : Number.NaN;
    if (Number.isNaN(activated)) return false;
    if (f.minTime != null && activated < f.minTime) return false;
    if (f.maxTime != null && activated > f.maxTime) return false;
  }
  return true;
}

// Récapitulatif : secteurs d'activité et zones (Réunion + Annemasse).
const UNKNOWN_ACTIVITY_KEY = '__unknown_activity__';
const UNKNOWN_ZONE_KEY = '__unknown_zone__';

const RECAP_ZONE_ORDER: string[] = [...SECTEUR_KEYS, ...Object.keys(ANNEMASSE_REGION_LABELS)];

const RECAP_ZONE_LABELS: Record<string, string> = {
  ...SECTEUR_LABELS,
  ...ANNEMASSE_REGION_LABELS,
};

/**
 * Zones géographiques (NORD/OUEST/SUD + 6 secteurs Annemasse) portées par chaque
 * commune : index inverse de `REGION_COMMUNES` / `ANNEMASSE_REGION_COMMUNES`.
 * Sert à rattacher une offre aux zones de ses propres communes, et non à celles
 * de son AB (qui ne reflète que la première position de l'analyse de besoin).
 */
const ZONES_BY_LOCALISATION: Record<string, string[]> = {};
for (const [zone, communes] of Object.entries(REGION_COMMUNES)) {
  for (const commune of communes) (ZONES_BY_LOCALISATION[commune] ??= []).push(zone);
}
for (const [zone, communes] of Object.entries(ANNEMASSE_REGION_COMMUNES)) {
  for (const commune of communes) (ZONES_BY_LOCALISATION[commune] ??= []).push(zone);
}

function recapZoneLabel(key: string): string {
  if (key === UNKNOWN_ZONE_KEY) return 'Zone non renseignée';
  return RECAP_ZONE_LABELS[key] ?? formatEnumLabel(key);
}

function recapActivityLabel(key: string): string {
  return SECTOR_LABELS[key] ?? formatEnumLabel(key);
}

function recapZoneRank(key: string): number {
  if (key === UNKNOWN_ZONE_KEY) return Number.MAX_SAFE_INTEGER;
  const index = RECAP_ZONE_ORDER.indexOf(key);
  return index === -1 ? RECAP_ZONE_ORDER.length : index;
}

/** Style d'un bouton de sélecteur segmenté du récapitulatif. */
function recapSegmentClass(active: boolean): string {
  return `rounded-full px-3 py-1 text-xs font-semibold transition ${
    active
      ? 'bg-[var(--color-blue)] text-white'
      : 'text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-sunken)]'
  }`;
}

type RecapScope = 'global' | 'zone';

interface RecapRow {
  key: string;
  label: string;
  total: number;
  byZone: Record<string, number>;
}

interface DirectoryRecap {
  rows: RecapRow[];
  zones: string[];
  zoneTotals: Record<string, number>;
  offers: number;
}

interface DirectoryHistoryEntry {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  ownerEmail?: string | null;
  text: string;
  createdAt: string;
}

interface DirectoryHistoryState {
  expanded: boolean;
  loaded: boolean;
  loading: boolean;
  error: string | null;
  offers: { id: string; title?: string | null }[];
  selectedOfferId: string | null;
  latestByOffer: Record<string, DirectoryHistoryEntry | null>;
  textOpen: boolean;
}

function freshHistoryState(initialOfferId?: string | null): DirectoryHistoryState {
  return {
    expanded: false,
    loaded: false,
    loading: false,
    error: null,
    offers: [],
    selectedOfferId: initialOfferId ?? null,
    latestByOffer: {},
    textOpen: false,
  };
}

function historyAuthor(entry: DirectoryHistoryEntry): string {
  const name = `${entry.firstName ?? ''} ${entry.lastName ?? ''}`.trim();
  return name || 'Système';
}

function formatDirectoryDate(iso?: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return '—';
  }
}

function DirectoryActiveBadge({ status }: { status?: string | null }) {
  if (status === 'ACTIVE') {
    return (
      <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--ds-success-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ds-success)] ring-1 ring-inset ring-[var(--ds-success)]">
        Active
      </span>
    );
  }
  if (status === 'ARCHIVED') {
    return (
      <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--ds-warning-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ds-warning)] ring-1 ring-inset ring-amber-200">
        Archivée
      </span>
    );
  }
  return (
    <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--ds-surface-sunken)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ds-text-muted)] ring-1 ring-inset ring-[var(--ds-border)]">
      Inactive
    </span>
  );
}

/**
 * Annuaire des entreprises issues des analyses de besoin.
 * Tri : TP (ordre canonique AD, CC, NTC, REM, CADGA) puis date d'activation croissante.
 */

/** Localisations uniques d'une AB (postes), libellées pour affichage. */
function analysisLocalisations(analysis: NeedsAnalysis): string[] {
  const raw = (analysis.positions ?? []).flatMap((p) => p.localisation ?? []);
  return [...new Set(raw.filter(Boolean) as string[])].sort();
}

function formatLocalisationCell(analysis: NeedsAnalysis): string {
  const locs = analysisLocalisations(analysis).map((l) => formatEnumLabel(l));
  const commune = analysis.companyInfos?.commune?.trim();
  if (commune && !locs.some((l) => l.toLowerCase() === commune.toLowerCase())) {
    locs.push(commune);
  }
  return locs.length > 0 ? locs.join(', ') : '—';
}

function commercialLabel(analysis: NeedsAnalysis): string {
  return analysis.salerInfo?.email?.trim() || '—';
}

interface DirectoryOfferCandidate {
  id?: string | null;
  fullName?: string | null;
  status?: string | null;
}

/** Offre d'une AB, telle que consommée par l'annuaire entreprises. */
interface DirectoryOffer {
  id: string;
  needsAnalysisId?: string | null;
  title?: string | null;
  jobRole?: string | null;
  status?: string | null;
  isActive?: boolean | null;
  localisation?: string[] | null;
  desiredTp?: { tpType?: string | null }[] | null;
  salerInfo?: { id?: number | null; email?: string | null } | null;
  matchedCandidate?: DirectoryOfferCandidate[] | null;
  proposedCandidate?: DirectoryOfferCandidate[] | null;
}

interface DirectoryImmersingCandidate {
  id: string;
  immersionCompanyId?: number | null;
  immersionCompanyName?: string | null;
  identity?: { fullName?: string | null } | null;
}

/**
 * Ligne de l'annuaire : une ligne par offre de l'AB. Les AB sans offre gardent une
 * ligne unique (offre nulle) pour ne jamais disparaître de l'annuaire.
 */
interface DirectoryRow {
  analysis: NeedsAnalysis;
  offer: DirectoryOffer | null;
  tps: string[];
  /** Postes regroupés par le filtre « Offres uniques » (1 hors regroupement). */
  groupedPosts?: number;
}

function directoryRowKey(row: DirectoryRow): string {
  return row.offer ? `${row.analysis.id}:${row.offer.id}` : row.analysis.id;
}

function offerTps(offer: DirectoryOffer): string[] {
  return [...new Set((offer.desiredTp ?? []).map((tp) => tp.tpType).filter(Boolean) as string[])].sort();
}

/**
 * Signature d'une offre « unique ». Une analyse de besoin génère une offre par
 * poste et par formation visée (`buildOffers` côté back) : ces clones ne diffèrent
 * que par leur id et leur état de matching. On les regroupe par intitulé, métier,
 * formation et localisation, pour compter l'offre et non ses postes.
 */
function uniqueOfferSignature(analysisId: string, offer: DirectoryOffer): string {
  const localisations = [...(offer.localisation ?? [])].filter(Boolean).sort();
  return [
    analysisId,
    offer.title?.trim() ?? '',
    offer.jobRole?.trim() ?? '',
    offerTps(offer).join('+'),
    localisations.join('+'),
  ].join('|');
}

/** Ne garde qu'une offre par signature (clones générés un par poste). */
function uniqueOffersOf(analysisId: string, offers: DirectoryOffer[]): DirectoryOffer[] {
  const seen = new Set<string>();
  return offers.filter((offer) => {
    const signature = uniqueOfferSignature(analysisId, offer);
    if (seen.has(signature)) return false;
    seen.add(signature);
    return true;
  });
}

/**
 * Fusionne les clones d'une offre en une seule ligne. Les offres d'une AB étant
 * triées par statut croissant, le clone le plus avancé représente le groupe ;
 * `groupedPosts` compte les postes regroupés.
 */
function groupDirectoryRows(rows: DirectoryRow[]): DirectoryRow[] {
  const unique: DirectoryRow[] = [];
  const indexBySignature = new Map<string, number>();
  for (const row of rows) {
    if (!row.offer) {
      unique.push(row);
      continue;
    }
    const signature = uniqueOfferSignature(row.analysis.id, row.offer);
    const existing = indexBySignature.get(signature);
    if (existing === undefined) {
      indexBySignature.set(signature, unique.length);
      unique.push({ ...row, groupedPosts: 1 });
    } else {
      unique[existing] = {
        ...row,
        groupedPosts: (unique[existing].groupedPosts ?? 1) + 1,
      };
    }
  }
  return unique;
}

function offerLabel(offer: DirectoryOffer | null): string {
  if (!offer) return '—';
  return offer.title?.trim() || offer.jobRole?.trim() || 'Offre';
}

function offerLocalisationLabel(offer: DirectoryOffer): string {
  return (offer.localisation ?? []).filter(Boolean).map((l) => formatEnumLabel(l)).join(', ');
}

function offerStatus(offer: DirectoryOffer): OfferStatus {
  return (offer.status ?? OfferStatus.NOT_MATCHED) as OfferStatus;
}

/**
 * Zones géographiques d'une ligne d'annuaire. Une offre relève des zones de ses
 * propres communes ; à défaut (localisation absente ou hors référentiel), repli
 * sur le secteur de l'AB. Le secteur de l'AB n'est volontairement pas ajouté aux
 * offres localisées : une même AB peut porter des offres dans plusieurs secteurs.
 */
function rowZones(analysis: NeedsAnalysis, offer: DirectoryOffer | null): Set<string> {
  const zones = new Set<string>();
  for (const commune of offer?.localisation ?? []) {
    if (!commune) continue;
    for (const zone of ZONES_BY_LOCALISATION[commune] ?? []) zones.add(zone);
  }
  if (zones.size === 0 && analysis.companyInfos?.sector) zones.add(analysis.companyInfos.sector);
  return zones;
}

type IndicatorColor = 'WHITE' | 'YELLOW' | 'GREEN' | 'ORANGE' | 'RED';

const INDICATOR_ORDER: IndicatorColor[] = ['WHITE', 'YELLOW', 'GREEN', 'ORANGE', 'RED'];

const INDICATOR_DOT: Record<IndicatorColor, string> = {
  WHITE: 'bg-white border-gray-300',
  YELLOW: 'bg-yellow-400 border-yellow-500',
  GREEN: 'bg-green-500 border-green-600',
  ORANGE: 'bg-orange-400 border-orange-500',
  RED: 'bg-red-500 border-red-600',
};

const INDICATOR_LABELS: Record<IndicatorColor, string> = {
  WHITE: 'Défaut',
  YELLOW: 'Mandat signé',
  GREEN: 'Immersion en cours',
  ORANGE: 'À surveiller',
  RED: 'Urgent',
};

/** Couleur automatique : immersion en cours → vert, mandat signé → jaune, sinon blanc. */
function autoIndicatorColor(status?: string | null, hasImmersion = false): IndicatorColor {
  if (hasImmersion) return 'GREEN';
  if (status === 'SIGNE') return 'YELLOW';
  return 'WHITE';
}

/**
 * Pastille de suivi devant le nom de l'entreprise. Affiche la couleur manuelle
 * posée, sinon la couleur automatique dérivée. Un clic ouvre la palette de
 * choix (5 couleurs + retour à l'automatique), partagée avec toute l'équipe.
 */
function CompanyIndicatorDot({
  analysisId,
  status,
  serverIndicator,
  hasImmersion,
}: {
  analysisId: string;
  status?: string | null;
  serverIndicator?: string | null;
  hasImmersion: boolean;
}) {
  const { updateIndicator } = useUpdateNeedsAnalysisIndicator();
  // `undefined` = suit la valeur serveur ; sinon valeur optimiste en attente.
  const [override, setOverride] = useState<IndicatorColor | null | undefined>(undefined);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [saveError, setSaveError] = useState(false);

  const server = (serverIndicator as IndicatorColor | null) ?? null;
  // Pas d'effet de resynchronisation : le parent remonte ce composant via
  // `key` quand la valeur serveur change (refetch, collègue), ce qui
  // réinitialise l'optimiste sans setState dans un effet.

  const manual = override !== undefined ? override : server;
  const auto = autoIndicatorColor(status, hasImmersion);
  const effective = manual ?? auto;

  useEffect(() => {
    if (!menuPos) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuPos(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuPos]);

  const choose = (color: IndicatorColor | null) => {
    setMenuPos(null);
    setOverride(color);
    setSaveError(false);
    updateIndicator(analysisId, color).then((res) => {
      if (res.error) {
        setOverride(undefined);
        setSaveError(true);
      }
    });
  };

  const openMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    setMenuPos({
      top: Math.max(8, Math.min(rect.bottom + 6, window.innerHeight - 330)),
      left: Math.max(8, Math.min(rect.left, window.innerWidth - 248)),
    });
  };

  const hint = `${INDICATOR_LABELS[effective]}${manual ? ' (manuel)' : ' (automatique)'} — cliquer pour changer${saveError ? ' — échec d’enregistrement, réessayez' : ''}`;

  return (
    <>
      <button
        type="button"
        onClick={openMenu}
        title={hint}
        aria-label={`Pastille de suivi : ${hint}`}
        className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 shadow-sm transition hover:scale-125 ${INDICATOR_DOT[effective]}${saveError ? ' outline-2 outline-offset-1 outline-red-500' : ''}`}
      />
      {menuPos && createPortal(
        <>
          <div className="fixed inset-0 z-[60] cursor-default" onClick={() => setMenuPos(null)} />
          <div
            role="menu"
            aria-label="Choisir la pastille de suivi"
            onClick={(e) => e.stopPropagation()}
            style={{ top: menuPos.top, left: menuPos.left }}
            className="fixed z-[61] w-60 rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-2 shadow-xl"
          >
            <p className="px-2 pb-1 pt-1 text-xs font-bold text-[var(--ds-text)]">Pastille de suivi</p>
            <p className="px-2 pb-2 text-[11px] text-[var(--ds-text-subtle)]">Manuelle — visible par toute l’équipe.</p>
            <button
              type="button"
              role="menuitem"
              onClick={() => choose(null)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-[var(--ds-surface-sunken)]"
            >
              <span className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 border-dashed border-gray-400 ${manual ? '' : 'ring-2 ring-blue ring-offset-1'}`} title="Automatique" />
              <span className="min-w-0 flex-1">
                <span className={`block font-semibold text-[var(--ds-text)] ${manual ? '' : 'underline underline-offset-2'}`}>Automatique</span>
                <span className="block truncate text-[11px] text-[var(--ds-text-subtle)]">Actuellement : {INDICATOR_LABELS[auto]}</span>
              </span>
            </button>
            {INDICATOR_ORDER.map((color) => (
              <button
                key={color}
                type="button"
                role="menuitem"
                onClick={() => choose(color)}
                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs transition hover:bg-[var(--ds-surface-sunken)]"
              >
                <span className={`h-3.5 w-3.5 shrink-0 rounded-full border-2 ${INDICATOR_DOT[color]} ${manual === color ? 'ring-2 ring-blue ring-offset-1' : ''}`} />
                <span className={`min-w-0 flex-1 truncate text-[var(--ds-text-muted)] ${manual === color ? 'font-bold text-[var(--ds-text)] underline underline-offset-2' : ''}`}>
                  {INDICATOR_LABELS[color]}
                </span>
              </button>
            ))}
            {saveError && (
              <p className="px-2 pb-1 pt-1 text-[11px] font-medium text-[var(--ds-danger)]">Échec d’enregistrement — réessayez.</p>
            )}
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

/** `2025-03-14T10:00:00.000Z` → `2025-03-14` pour `<input type="date">`. Vide si absente/invalide. */
function toDateInputValue(iso?: string | null): string {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  return new Date(iso).toISOString().slice(0, 10);
}

/**
 * Cellule texte éditable du suivi entreprise (colonnes « France Travail » /
 * « KOANN »). Enregistre au blur / Entrée, Échap annule. Le clic n'ouvre pas
 * le matching (stopPropagation).
 */
function DirectoryTrackingCell({
  analysisId,
  field,
  initialValue,
  label,
}: {
  analysisId: string;
  field: 'franceTravail' | 'koann';
  initialValue?: string | null;
  label: string;
}) {
  const { updateTracking } = useUpdateNeedsAnalysisTracking();
  const [committed, setCommitted] = useState(initialValue ?? '');
  const [draft, setDraft] = useState(initialValue ?? '');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const save = () => {
    if (draft === committed || saving) return;
    setSaving(true);
    setSaveError(false);
    updateTracking(analysisId, { [field]: draft.trim() ? draft.trim() : null }).then((res) => {
      setSaving(false);
      if (res.error) {
        setDraft(committed);
        setSaveError(true);
      } else {
        setCommitted(draft.trim());
        setDraft(draft.trim());
      }
    });
  };

  return (
    <input
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') {
          setDraft(committed);
          (e.target as HTMLInputElement).blur();
        }
      }}
      placeholder="—"
      aria-label={`${label} — ${analysisId}`}
      title={saveError ? 'Échec d’enregistrement — réessayez' : label}
      className={`w-28 rounded-md border bg-transparent px-1.5 py-1 text-xs text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-blue ${
        saveError ? 'border-[var(--ds-danger)]' : 'border-[var(--ds-border)]'
      }${saving ? ' opacity-60' : ''}`}
    />
  );
}

/**
 * Statut actif/inactif d'une offre, réglé offre par offre dans l'annuaire.
 * « Automatique » efface l'override : l'offre hérite alors du statut de l'AB.
 * La pastille affiche le statut effectif (hérité ou forcé).
 */
function DirectoryOfferStatusCell({
  analysis,
  offer,
  onSaved,
}: {
  analysis: NeedsAnalysis;
  offer: DirectoryOffer;
  onSaved: (offerId: string, active: boolean | null) => void;
}) {
  const { updateOfferActive } = useUpdateOfferActive();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const value = offer.isActive === true ? 'ACTIVE' : offer.isActive === false ? 'INACTIVE' : 'AUTO';

  const save = (next: string) => {
    const active = next === 'AUTO' ? null : next === 'ACTIVE';
    setSaving(true);
    setSaveError(false);
    updateOfferActive(offer.id, active)
      .then((res) => {
        setSaving(false);
        if (res.error) {
          setSaveError(true);
        } else {
          onSaved(offer.id, active);
        }
      })
      .catch(() => {
        setSaving(false);
        setSaveError(true);
      });
  };

  return (
    <span className="inline-flex items-center gap-2">
      <select
        value={value}
        onChange={(e) => {
          e.stopPropagation();
          save(e.target.value);
        }}
        onClick={(e) => e.stopPropagation()}
        onFocus={(e) => e.stopPropagation()}
        disabled={saving}
        aria-label={`Statut de l'offre — ${offerLabel(offer)}`}
        title={
          saveError
            ? 'Échec d’enregistrement — réessayez'
            : 'Automatique : suit le statut de l’analyse de besoin'
        }
        className={`rounded-md border bg-transparent px-1.5 py-1 text-xs text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-blue ${
          saveError ? 'border-[var(--ds-danger)]' : 'border-[var(--ds-border)]'
        }${saving ? ' opacity-60' : ''}`}
      >
        <option value="AUTO">Automatique</option>
        <option value="ACTIVE">Active</option>
        <option value="INACTIVE">Inactive</option>
      </select>
      <DirectoryActiveBadge status={effectiveRowStatus(analysis, offer)} />
    </span>
  );
}

/**
 * Éditeur inline de la date d'activation. Affiche la date effective et
 * enregistre dès le choix (ou l'effacement → retour au repli création).
 */
function DirectoryActivationCell({
  analysisId,
  lastActiveAt,
  onSaved,
}: {
  analysisId: string;
  lastActiveAt?: string | null;
  onSaved: () => void;
}) {
  const { updateActivationDate } = useUpdateNeedsAnalysisActivationDate();
  const [value, setValue] = useState(toDateInputValue(lastActiveAt));
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(false);

  const save = (next: string) => {
    setValue(next);
    setSaving(true);
    setSaveError(false);
    // Vide = efface la date manuelle ; sinon ISO minuit UTC.
    const payload = next ? new Date(`${next}T00:00:00.000Z`).toISOString() : null;
    updateActivationDate(analysisId, payload).then((res) => {
      setSaving(false);
      if (res.error) {
        setValue(toDateInputValue(lastActiveAt));
        setSaveError(true);
      } else {
        onSaved();
      }
    });
  };

  return (
    <input
      type="date"
      value={value}
      onChange={(e) => {
        e.stopPropagation();
        save(e.target.value);
      }}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      aria-label={`Date d'activation — ${analysisId}`}
      title={saveError ? 'Échec d’enregistrement — réessayez' : "Date d'activation (modifiable)"}
      className={`rounded-md border bg-transparent px-1.5 py-1 text-xs text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-blue ${
        saveError ? 'border-[var(--ds-danger)]' : 'border-[var(--ds-border)]'
      }${saving ? ' opacity-60' : ''}`}
    />
  );
}

interface CompanyDirectoryProps {
  /** « modal » affiche l'annuaire dans une modale, « page » l'intègre à une page. */
  variant?: 'modal' | 'page';
  /** Espace appelant : pilote la cible du clic sur une ligne. */
  mode?: 'rh' | 'commercial';
  /** Fermeture de la modale (affichée uniquement si fournie). */
  onClose?: () => void;
}

export default function CompanyDirectory({
  variant = 'modal',
  mode = 'rh',
  onClose,
}: CompanyDirectoryProps) {
  const navigate = useNavigate();
  // En espace commercial, une ligne ouvre la fiche entreprise du portefeuille ;
  // en RH, elle ouvre le matching de l'analyse de besoin dans un nouvel onglet :
  // l'annuaire reste ouvert et le tableau de bord courant n'est pas quitté.
  const openRow = (analysis: NeedsAnalysis) => {
    if (mode === 'commercial') {
      const companyId = analysis.companyInfos?.id;
      if (companyId == null) return;
      const slug = toSlug(analysis.companyInfos?.name ?? '');
      navigate(`/commercial/portefeuille/${companyId}${slug ? `/${slug}` : ''}`);
      return;
    }
    window.open(`/rh/matching?needsAnalysis=${encodeURIComponent(analysis.id)}`, '_blank', 'noopener,noreferrer');
  };
  // Annuaire complet : toutes les AB sont chargées page après page, car la recherche
  // et les filtres s'appliquent côté client. L'ancien plafond de 500 lignes (triées
  // par création décroissante) masquait les entreprises dont l'AB est ancienne —
  // typiquement celles qui ont déjà des offres « Matché » / « CV envoyé » / « En contrat ».
  const { items, loading, error, complete, truncated, refetch } = useAllNeedsAnalysesPage(DIRECTORY_PAGE_SIZE);
  // Incrémenté par « Actualiser » pour forcer le rechargement des offres et des
  // immersions même si la liste des AB renvoyée est identique.
  const [refreshTick, setRefreshTick] = useState(0);
  const [directoryOffers, setDirectoryOffers] = useState<DirectoryOffer[]>([]);
  const [immersingCandidates, setImmersingCandidates] = useState<DirectoryImmersingCandidate[]>([]);

  useEffect(() => {
    let cancelled = false;
    const loadSideData = async () => {
      try {
        const [offersResult, candidatesResult] = await Promise.all([
          offerGraphqlClient.query(GET_OFFERS_DIRECTORY, {}).toPromise(),
          candidateGraphqlClient.query(GET_IMMERSING_CANDIDATES_MAP, { first: 500 }).toPromise(),
        ]);
        if (cancelled) return;
        setDirectoryOffers((offersResult.data?.offers ?? []) as DirectoryOffer[]);
        const edges = (candidatesResult.data?.candidatesPage?.edges ?? []) as { node: DirectoryImmersingCandidate }[];
        setImmersingCandidates(edges.map(({ node }) => node));
      } catch {
        if (!cancelled) {
          setDirectoryOffers([]);
          setImmersingCandidates([]);
        }
      }
    };
    void loadSideData();
    return () => { cancelled = true; };
  }, [refreshTick]);

  /**
   * Index dérivés, recalculés à chaque page d'AB chargée (aucun appel réseau par ligne) :
   * - offres regroupées par AB (une ligne d'annuaire par offre),
   * - candidats en immersion par entreprise.
   */
  const directoryIndex = useMemo(() => {
    const offersByAnalysis = new Map<string, DirectoryOffer[]>();
    const immersionNamesByAnalysis = new Map<string, Map<string, string>>();
    const addImmersionName = (analysisId: string | null | undefined, id: string | null | undefined, fullName: string | null | undefined) => {
      if (!analysisId || !fullName) return;
      const names = immersionNamesByAnalysis.get(analysisId) ?? new Map<string, string>();
      if (id) {
        if (!names.has(id)) names.set(id, fullName);
      } else if (![...names.values()].includes(fullName)) {
        names.set(fullName, fullName);
      }
      immersionNamesByAnalysis.set(analysisId, names);
    };

    // Source 1 : offres liées (statut IMMERSING côté matching).
    for (const offer of directoryOffers) {
      if (!offer.needsAnalysisId) continue;
      const list = offersByAnalysis.get(offer.needsAnalysisId) ?? [];
      list.push(offer);
      offersByAnalysis.set(offer.needsAnalysisId, list);
      for (const candidate of [...(offer.proposedCandidate ?? []), ...(offer.matchedCandidate ?? [])]) {
        if (candidate.status === 'IMMERSING') addImmersionName(offer.needsAnalysisId, candidate.id, candidate.fullName);
      }
    }

    // Source 2 : fiches candidats en immersion rattachées via immersionCompanyId.
    // Index des AB par identifiant d'entreprise MySQL pour le rattachement direct.
    const analysisIdsByCompanyId = new Map<number, string[]>();
    const analysisIdsByCompanyName = new Map<string, string[]>();
    for (const item of items) {
      const companyId = item.companyInfos?.id;
      if (companyId != null) {
        const list = analysisIdsByCompanyId.get(companyId) ?? [];
        list.push(item.id);
        analysisIdsByCompanyId.set(companyId, list);
      }
      const name = item.companyInfos?.name?.trim().toLowerCase();
      if (name) {
        const list = analysisIdsByCompanyName.get(name) ?? [];
        list.push(item.id);
        analysisIdsByCompanyName.set(name, list);
      }
    }
    for (const node of immersingCandidates) {
      const fullName = node.identity?.fullName ?? null;
      if (!fullName) continue;
      if (node.immersionCompanyId != null) {
        for (const analysisId of analysisIdsByCompanyId.get(node.immersionCompanyId) ?? []) {
          addImmersionName(analysisId, node.id, fullName);
        }
      }
      // Repli sur le nom (snapshot) quand l'ID est absent.
      if (node.immersionCompanyName?.trim()) {
        const key = node.immersionCompanyName.trim().toLowerCase();
        for (const analysisId of analysisIdsByCompanyName.get(key) ?? []) {
          addImmersionName(analysisId, node.id, fullName);
        }
      }
    }

    const immersionByAnalysis: Record<string, string[]> = {};
    for (const [analysisId, names] of immersionNamesByAnalysis) {
      immersionByAnalysis[analysisId] = [...names.values()].sort((a, b) => a.localeCompare(b, 'fr'));
    }
    return { offersByAnalysis, immersionByAnalysis };
  }, [directoryOffers, immersingCandidates, items]);


  const [selectedTps, setSelectedTps] = useState<Set<string>>(new Set());
  const [selectedStatuses, setSelectedStatuses] = useState<Set<string>>(new Set());
  const [selectedZone, setSelectedZone] = useState<SecteurKey | null>(null);
  const [selectedActivities, setSelectedActivities] = useState<Set<string>>(new Set());
  const [nameQuery, setNameQuery] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [minDate, setMinDate] = useState('');
  const [maxDate, setMaxDate] = useState('');
  // Une seule ligne par offre, quel que soit son nombre de postes (clones).
  const [uniqueOffers, setUniqueOffers] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  const [recapScope, setRecapScope] = useState<RecapScope>('global');
  // Récapitulatif : « Toutes » par défaut, comme la liste de l'annuaire.
  const [recapActiveOnly, setRecapActiveOnly] = useState(false);
  const [historyByRow, setHistoryByRow] = useState<Record<string, DirectoryHistoryState>>({});

  const toggleTp = (tp: string) =>
    setSelectedTps((prev) => {
      const next = new Set(prev);
      if (next.has(tp)) next.delete(tp);
      else next.add(tp);
      return next;
    });
  const toggleStatus = (s: string) =>
    setSelectedStatuses((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  const toggleActivity = (s: string) =>
    setSelectedActivities((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  // Filtres qui peuvent masquer une entreprise entière ; le filtre « Offres uniques »
  // ne regroupe que les lignes d'offres et n'en retire aucune.
  const hasCompanyFilters = nameQuery.trim() !== '' || selectedTps.size > 0 || selectedStatuses.size > 0 || selectedZone !== null || selectedActivities.size > 0 || minDate !== '' || maxDate !== '';
  const hasActiveFilters = hasCompanyFilters || uniqueOffers;
  // Nombre de groupes de filtres actifs (hors recherche), affiché dans la pastille du bouton « Filtres ».
  const activeFilterCount =
    (selectedTps.size > 0 ? 1 : 0) +
    (selectedStatuses.size > 0 ? 1 : 0) +
    (selectedZone !== null ? 1 : 0) +
    (selectedActivities.size > 0 ? 1 : 0) +
    (minDate !== '' || maxDate !== '' ? 1 : 0) +
    (uniqueOffers ? 1 : 0);
  const resetFilters = () => {
    setNameQuery('');
    setSelectedTps(new Set());
    setSelectedStatuses(new Set());
    setSelectedZone(null);
    setSelectedActivities(new Set());
    setMinDate('');
    setMaxDate('');
    setUniqueOffers(false);
  };

  const loadHistory = async (analysisId: string, rowKey: string, preferredOfferId?: string | null) => {
    try {
      const offersResult = await offerGraphqlClient
        .query(OFFERS_BY_NEEDS_ANALYSIS, { needsAnalysisId: analysisId })
        .toPromise();
      if (offersResult.error) throw new Error(offersResult.error.message);
      const offers = (offersResult.data?.offersByNeedsAnalysis ?? []) as {
        id: string;
        title?: string | null;
      }[];
      const latestByOffer: Record<string, DirectoryHistoryEntry | null> = {};
      await Promise.all(
        offers.map(async (offer) => {
          const historyResult = await offerGraphqlClient
            .query(GET_OFFER_HISTORY, { offerId: offer.id })
            .toPromise();
          if (historyResult.error) throw new Error(historyResult.error.message);
          const entries = (historyResult.data?.offerHistory ?? []) as DirectoryHistoryEntry[];
          // Dernière note manuelle : on ignore les entrées système/auto
          // (firstName/lastName/ownerEmail à null côté backend).
          latestByOffer[offer.id] = entries.find((e) => e.ownerEmail || e.firstName || e.lastName) ?? null;
        }),
      );
      const initialOfferId = preferredOfferId && offers.some((offer) => offer.id === preferredOfferId)
        ? preferredOfferId
        : (offers[0]?.id ?? null);
      setHistoryByRow((prev) => ({
        ...prev,
        [rowKey]: {
          ...(prev[rowKey] ?? freshHistoryState(initialOfferId)),
          expanded: true,
          loaded: true,
          loading: false,
          error: null,
          offers,
          selectedOfferId: initialOfferId,
          latestByOffer,
          textOpen: false,
        },
      }));
    } catch (err) {
      setHistoryByRow((prev) => ({
        ...prev,
        [rowKey]: {
          ...(prev[rowKey] ?? freshHistoryState(preferredOfferId)),
          expanded: true,
          loading: false,
          error: err instanceof Error ? err.message : 'Erreur de chargement',
        },
      }));
    }
  };

  const toggleHistory = (analysisId: string, rowKey: string, preferredOfferId?: string | null) => {
    const current = historyByRow[rowKey] ?? freshHistoryState(preferredOfferId);
    if (current.expanded) {
      setHistoryByRow((prev) => ({ ...prev, [rowKey]: { ...current, expanded: false } }));
      return;
    }
    setHistoryByRow((prev) => ({
      ...prev,
      [rowKey]: { ...current, expanded: true, loading: !current.loaded, error: null },
    }));
    if (!current.loaded) void loadHistory(analysisId, rowKey, preferredOfferId);
  };

  /**
   * Recharge la liste des entreprises et les immersions sans fermer la modale
   * ni recharger la page. L'historique mis en cache est purgé : il sera relu
   * à la prochaine ouverture de la ligne.
   */
  const refresh = () => {
    setHistoryByRow({});
    setRefreshTick((k) => k + 1);
    refetch();
  };

  /** Répercute un override de statut d'offre dans l'état local, sans refetch. */
  const handleOfferActiveSaved = (offerId: string, active: boolean | null) => {
    setDirectoryOffers((prev) => prev.map((offer) => (offer.id === offerId ? { ...offer, isActive: active } : offer)));
  };

  const rows = useMemo<DirectoryRow[]>(() => {
    const order = new Map(TP_ORDER.map((tp, i) => [tp, i]));
    const statusOrder = new Map(JOB_STATUS_ORDER.map((status, i) => [status, i]));
    const filters: DirectoryCompanyFilters = {
      needle: foldSearch(nameQuery.trim()),
      activities: selectedActivities,
      minTime: minDate ? new Date(`${minDate}T00:00:00`).getTime() : null,
      maxTime: maxDate ? new Date(`${maxDate}T23:59:59.999`).getTime() : null,
    };

    const entries: DirectoryRow[] = [];
    for (const analysis of items) {
      if (!matchesCompanyFilters(analysis, filters)) continue;
      const analysisLevelTps = analysisTps(analysis);
      const companyOffers = [...(directoryIndex.offersByAnalysis.get(analysis.id) ?? [])].sort((a, b) => {
        const oa = statusOrder.get(offerStatus(a)) ?? JOB_STATUS_ORDER.length;
        const ob = statusOrder.get(offerStatus(b)) ?? JOB_STATUS_ORDER.length;
        if (oa !== ob) return oa - ob;
        return offerLabel(a).localeCompare(offerLabel(b), 'fr');
      });
      // Une ligne par offre ; une AB sans offre garde une ligne de repli.
      const candidates: DirectoryRow[] = companyOffers.length === 0
        ? [{ analysis, offer: null, tps: analysisLevelTps }]
        : companyOffers.map((offer) => {
            const tps = offerTps(offer);
            return { analysis, offer, tps: tps.length > 0 ? tps : analysisLevelTps };
          });
      for (const row of candidates) {
        // Le filtre géographique s'applique à la ligne (offre), d'après les
        // communes de l'offre : une AB peut porter des offres multi-secteurs.
        if (selectedZone !== null && !rowZones(row.analysis, row.offer).has(selectedZone)) continue;
        // Les filtres TP et statut s'appliquent à la ligne (offre), pas à l'entreprise entière.
        if (selectedTps.size > 0 && !row.tps.some((t) => selectedTps.has(t))) continue;
        if (selectedStatuses.size > 0 && !selectedStatuses.has(effectiveRowStatus(row.analysis, row.offer))) continue;
        entries.push(row);
      }
    }

    // « Offres uniques » : les clones générés un par poste fusionnent en une seule ligne.
    const visibleEntries = uniqueOffers ? groupDirectoryRows(entries) : entries;

    return visibleEntries.sort((x, y) => {
      const ox = x.tps.length > 0 ? (order.get(x.tps[0]) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
      const oy = y.tps.length > 0 ? (order.get(y.tps[0]) ?? Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
      if (ox !== oy) return ox - oy;
      const dx = activationDateOf(x.analysis) ? new Date(activationDateOf(x.analysis) as string).getTime() : Number.MAX_SAFE_INTEGER;
      const dy = activationDateOf(y.analysis) ? new Date(activationDateOf(y.analysis) as string).getTime() : Number.MAX_SAFE_INTEGER;
      return dx - dy;
    });
  }, [items, directoryIndex, nameQuery, selectedTps, selectedStatuses, selectedZone, selectedActivities, minDate, maxDate, uniqueOffers]);

  /** Nombre d'entreprises distinctes affichées (une entreprise peut avoir plusieurs offres). */
  const companyCount = useMemo(() => new Set(rows.map((row) => row.analysis.id)).size, [rows]);

  /** Nombre de lignes adossées à une offre (une ligne = une offre, ou une offre unique si le filtre est actif). */
  const offerRowCount = useMemo(() => rows.filter((row) => row.offer !== null).length, [rows]);

  /**
   * Récapitulatif : nombre d'offres par secteur d'activité.
   * Le filtre « secteur d'activité » est ignoré — le récapitulatif sert justement
   * à visualiser la répartition avant de filtrer. Les autres filtres s'appliquent,
   * ainsi que le sélecteur « Toutes / Actives uniquement ».
   */
  const recap = useMemo<DirectoryRecap>(() => {
    const filters: DirectoryCompanyFilters = {
      needle: foldSearch(nameQuery.trim()),
      activities: null,
      minTime: minDate ? new Date(`${minDate}T00:00:00`).getTime() : null,
      maxTime: maxDate ? new Date(`${maxDate}T23:59:59.999`).getTime() : null,
    };

    const buckets = new Map<string, { total: number; byZone: Record<string, number> }>();
    const zoneTotals: Record<string, number> = {};
    let offers = 0;
    for (const analysis of items) {
      if (!matchesCompanyFilters(analysis, filters)) continue;
      const companyOffers = (directoryIndex.offersByAnalysis.get(analysis.id) ?? []).filter((offer) => {
        const status = effectiveRowStatus(analysis, offer);
        // Filtres « Statut », « Actives uniquement » et « Zone » appliqués offre par offre.
        if (selectedStatuses.size > 0 && !selectedStatuses.has(status)) return false;
        if (recapActiveOnly && status !== 'ACTIVE') return false;
        if (selectedZone !== null && !rowZones(analysis, offer).has(selectedZone)) return false;
        return true;
      });
      if (companyOffers.length === 0) continue;
      // « Offres uniques » : un poste = une offre clonée, on ne compte que l'offre.
      const countedOffers = uniqueOffers ? uniqueOffersOf(analysis.id, companyOffers) : companyOffers;
      const activities = [...new Set(
        (analysis.companyInfos?.activities ?? []).filter((activity) => activity && activity !== Sector.NONE),
      )];
      // Offre sans secteur d'activité renseigné : regroupée sous « Secteur non renseigné ».
      const bucketKeys = activities.length > 0 ? activities : [UNKNOWN_ACTIVITY_KEY];
      for (const offer of countedOffers) {
        // Une offre est comptée dans chaque zone de ses communes ; à défaut,
        // dans la zone de repli (secteur de l'AB ou « Zone non renseignée »).
        const zones = rowZones(analysis, offer);
        const zoneKeys = zones.size > 0 ? [...zones] : [UNKNOWN_ZONE_KEY];
        offers += 1;
        // Le total par secteur d'activité compte les offres distinctes : une
        // offre multi-zones ne gonfle pas la colonne « Total ».
        for (const key of bucketKeys) {
          const bucket = buckets.get(key) ?? { total: 0, byZone: {} };
          bucket.total += 1;
          for (const zone of zoneKeys) bucket.byZone[zone] = (bucket.byZone[zone] ?? 0) + 1;
          buckets.set(key, bucket);
        }
        for (const zone of zoneKeys) zoneTotals[zone] = (zoneTotals[zone] ?? 0) + 1;
      }
    }

    const recapRows: RecapRow[] = [...buckets.entries()]
      .map(([key, bucket]) => ({
        key,
        label: key === UNKNOWN_ACTIVITY_KEY ? 'Secteur non renseigné' : recapActivityLabel(key),
        total: bucket.total,
        byZone: bucket.byZone,
      }))
      .sort((a, b) => {
        if (a.key === UNKNOWN_ACTIVITY_KEY) return 1;
        if (b.key === UNKNOWN_ACTIVITY_KEY) return -1;
        return b.total - a.total || a.label.localeCompare(b.label, 'fr');
      });

    const zones = Object.keys(zoneTotals)
      .filter((zone) => zone !== UNKNOWN_ZONE_KEY)
      .sort((a, b) => recapZoneRank(a) - recapZoneRank(b) || recapZoneLabel(a).localeCompare(recapZoneLabel(b), 'fr'));
    if (zoneTotals[UNKNOWN_ZONE_KEY]) zones.push(UNKNOWN_ZONE_KEY);

    return { rows: recapRows, zones, zoneTotals, offers };
  }, [items, directoryIndex, nameQuery, selectedStatuses, selectedZone, minDate, maxDate, recapActiveOnly, uniqueOffers]);

  /** Plus gros effectif du récapitulatif : base des barres de proportion. */
  const recapMaxTotal = useMemo(
    () => recap.rows.reduce((max, row) => Math.max(max, row.total), 0),
    [recap],
  );

  const renderRecap = () => (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-[var(--ds-text)]">Répartition par secteur d'activité</h3>
          <p className="text-xs text-[var(--ds-text-subtle)]">
            {recap.offers} offre{recap.offers > 1 ? 's' : ''} correspondant aux filtres actifs
            {uniqueOffers ? ' · offres uniques' : ''}
            {recapActiveOnly ? ' · offres actives uniquement' : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-full border border-[var(--ds-border)] p-0.5"
            role="group"
            aria-label="Statut des offres"
          >
            <button
              type="button"
              onClick={() => setRecapActiveOnly(false)}
              aria-pressed={!recapActiveOnly}
              title="Inclure toutes les offres"
              className={recapSegmentClass(!recapActiveOnly)}
            >
              Toutes
            </button>
            <button
              type="button"
              onClick={() => setRecapActiveOnly(true)}
              aria-pressed={recapActiveOnly}
              title="Ne compter que les offres actives"
              className={recapSegmentClass(recapActiveOnly)}
            >
              Actives uniquement
            </button>
          </div>
          <div
            className="inline-flex rounded-full border border-[var(--ds-border)] p-0.5"
            role="group"
            aria-label="Portée du récapitulatif"
          >
            {([
              { value: 'global', label: 'Global' },
              { value: 'zone', label: 'Par secteur' },
            ] as const).map((option) => (
              <button
                key={option.value}
                type="button"
                onClick={() => setRecapScope(option.value)}
                aria-pressed={recapScope === option.value}
                className={recapSegmentClass(recapScope === option.value)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading && recap.rows.length === 0 ? (
        <div className="flex h-48 items-center justify-center gap-2 text-sm text-[var(--ds-text-subtle)]">
          <IconLoader width={18} height={18} className="animate-spin text-blue" /> Chargement des entreprises…
        </div>
      ) : recap.rows.length === 0 ? (
        <p className="py-12 text-center text-sm text-[var(--ds-text-subtle)]">
          Aucune offre ne correspond aux filtres actifs.
        </p>
      ) : recapScope === 'global' ? (
        <div className="overflow-x-auto rounded-lg border border-[var(--ds-border)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--ds-surface-sunken)] text-xs uppercase tracking-wide text-[var(--ds-text-subtle)]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Secteur d'activité</th>
                <th className="px-4 py-2.5 font-semibold">Offres</th>
                <th className="px-4 py-2.5 text-right font-semibold">Part</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ds-border)]">
              {recap.rows.map((row) => (
                <tr key={row.key} className="transition hover:bg-[var(--ds-surface-sunken)]">
                  <td className="px-4 py-2.5 font-medium text-[var(--ds-text)]">{row.label}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <div className="h-2 w-32 overflow-hidden rounded-full bg-[var(--ds-surface-sunken)] sm:w-48">
                        <div
                          className="h-full rounded-full bg-[var(--color-blue)]"
                          style={{ width: `${recapMaxTotal > 0 ? Math.round((row.total / recapMaxTotal) * 100) : 0}%` }}
                        />
                      </div>
                      <span className="font-semibold text-[var(--ds-text)]">{row.total}</span>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right text-[var(--ds-text-muted)]">
                    {recap.offers > 0 ? Math.round((row.total / recap.offers) * 100) : 0} %
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-[var(--ds-border)]">
          <table className="w-full text-left text-sm">
            <thead className="bg-[var(--ds-surface-sunken)] text-xs uppercase tracking-wide text-[var(--ds-text-subtle)]">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Secteur d'activité</th>
                {recap.zones.map((zone) => (
                  <th key={zone} className="px-4 py-2.5 text-right font-semibold">{recapZoneLabel(zone)}</th>
                ))}
                <th className="px-4 py-2.5 text-right font-semibold">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ds-border)]">
              {recap.rows.map((row) => (
                <tr key={row.key} className="transition hover:bg-[var(--ds-surface-sunken)]">
                  <td className="px-4 py-2.5 font-medium text-[var(--ds-text)]">{row.label}</td>
                  {recap.zones.map((zone) => (
                    <td key={zone} className="px-4 py-2.5 text-right text-[var(--ds-text-muted)]">
                      {row.byZone[zone] ?? 0}
                    </td>
                  ))}
                  <td className="px-4 py-2.5 text-right font-semibold text-[var(--ds-text)]">{row.total}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-[var(--ds-border)] bg-[var(--ds-surface-sunken)]">
              <tr>
                <td className="px-4 py-2.5 font-semibold text-[var(--ds-text)]">Total offres</td>
                {recap.zones.map((zone) => (
                  <td key={zone} className="px-4 py-2.5 text-right font-semibold text-[var(--ds-text)]">
                    {recap.zoneTotals[zone] ?? 0}
                  </td>
                ))}
                <td className="px-4 py-2.5 text-right font-semibold text-[var(--ds-text)]">{recap.offers}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <p className="text-xs text-[var(--ds-text-subtle)]">
        Une entreprise peut exercer plusieurs secteurs d'activité : une même offre peut donc être comptée dans plusieurs lignes.
        Une offre peut aussi couvrir plusieurs zones géographiques (communes) : elle est comptée dans chaque colonne correspondante, sans gonfler la colonne « Total ».
        Le récapitulatif applique les filtres actifs (nom, statut, zone, dates) mais ignore le filtre « secteur d'activité ».
        « Actives uniquement » ne conserve que les offres des analyses de besoin au statut actif.
      </p>
    </div>
  );

  const renderHistoryCell = (row: DirectoryRow) => {
    const analysis = row.analysis;
    const rowKey = directoryRowKey(row);
    const preferredOfferId = row.offer?.id ?? null;
    const state = historyByRow[rowKey] ?? freshHistoryState(preferredOfferId);

    if (!state.expanded) {
      return (
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); toggleHistory(analysis.id, rowKey, preferredOfferId); }}
          className="inline-flex items-center gap-1 rounded-full bg-[var(--ds-surface-sunken)] px-2.5 py-1 text-xs font-semibold text-[var(--ds-text-muted)] transition hover:bg-[var(--ds-surface-sunken)]"
        >
          Historique <IconChevronDown width={12} height={12} />
        </button>
      );
    }

    const selectedEntry = state.selectedOfferId ? (state.latestByOffer[state.selectedOfferId] ?? null) : null;

    return (
      <div className="min-w-52 max-w-72 space-y-1.5">
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); toggleHistory(analysis.id, rowKey, preferredOfferId); }}
          className="inline-flex items-center gap-1 text-xs font-semibold text-blue hover:underline"
        >
          Masquer <IconChevronDown width={12} height={12} className="rotate-180" />
        </button>
        {state.loading ? (
          <p className="flex items-center gap-1.5 text-xs text-[var(--ds-text-subtle)]">
            <IconLoader width={12} height={12} className="animate-spin" /> Chargement…
          </p>
        ) : state.error ? (
          <div className="space-y-1">
            <p className="text-xs text-[var(--ds-danger)]">Erreur de chargement.</p>
            <button
              type="button"
              onClick={(e) => { e.stopPropagation(); void loadHistory(analysis.id, rowKey, preferredOfferId); }}
              className="text-xs font-semibold text-blue hover:underline"
            >
              Réessayer
            </button>
          </div>
        ) : state.offers.length === 0 ? (
          <p className="text-xs text-[var(--ds-text-subtle)]">Aucune offre — pas d'historique.</p>
        ) : (
          <>
            {state.offers.length > 1 && (
              <select
                value={state.selectedOfferId ?? ''}
                onClick={(e) => e.stopPropagation()}
                onChange={(e) => {
                  e.stopPropagation();
                  const selectedOfferId = e.target.value;
                  setHistoryByRow((prev) => ({
                    ...prev,
                    [rowKey]: { ...(prev[rowKey] ?? freshHistoryState(selectedOfferId)), selectedOfferId, textOpen: false },
                  }));
                }}
                className="w-full rounded-md border border-[var(--ds-border)] px-1.5 py-1 text-xs text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-blue"
                aria-label="Choisir l'offre dont voir l'historique"
              >
                {state.offers.map((offer, i) => (
                  <option key={offer.id} value={offer.id}>
                    {offer.title ? `#${i + 1} · ${offer.title}` : `Offre #${i + 1}`}
                  </option>
                ))}
              </select>
            )}
            {selectedEntry ? (
              <div className="space-y-0.5">
                <p className="text-[11px] font-medium text-[var(--ds-text-subtle)]">
                  {historyAuthor(selectedEntry)} · {formatDirectoryDate(selectedEntry.createdAt)}
                </p>
                <p className={`text-xs text-[var(--ds-text-muted)] ${state.textOpen ? '' : 'line-clamp-2'}`}>
                  {selectedEntry.text}
                </p>
                {selectedEntry.text.length > 120 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setHistoryByRow((prev) => ({
                        ...prev,
                        [rowKey]: { ...(prev[rowKey] ?? freshHistoryState(state.selectedOfferId)), textOpen: !state.textOpen },
                      }));
                    }}
                    className="text-xs font-semibold text-blue hover:underline"
                  >
                    {state.textOpen ? 'Voir moins' : 'Voir plus'}
                  </button>
                )}
              </div>
            ) : (
              <p className="text-xs text-[var(--ds-text-subtle)]">Aucune note manuelle pour cette offre.</p>
            )}
          </>
        )}
      </div>
    );
  };

  const isModal = variant === 'modal';

  return (
    <div
      className={isModal ? 'fixed inset-0 z-50 flex items-center justify-center p-4' : ''}
      role={isModal ? 'dialog' : undefined}
      aria-modal={isModal ? true : undefined}
      aria-label="Liste des entreprises"
    >
      {isModal && (
        <button type="button" aria-label="Fermer" onClick={onClose} className="absolute inset-0 cursor-default bg-black/40" />
      )}
      <div
        className={
          isModal
            ? 'relative flex max-h-[85vh] w-full max-w-7xl flex-col overflow-hidden rounded-xl bg-[var(--ds-surface)] shadow-xl'
            : 'flex w-full flex-col overflow-hidden rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] shadow-sm'
        }
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--ds-border)] px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-[var(--ds-text)]">Entreprises</h2>
            <p className="text-xs text-[var(--ds-text-subtle)]">
              Triées par TP puis par date d'activation · {companyCount} entreprise{companyCount > 1 ? 's' : ''}
              {offerRowCount > 0 ? ` · ${offerRowCount} offre${offerRowCount > 1 ? 's' : ''}` : ''}
              {hasCompanyFilters && items.length > 0 ? ` sur ${items.length}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setRecapOpen((prev) => !prev)}
              aria-pressed={recapOpen}
              aria-label={recapOpen ? 'Masquer le récapitulatif par secteur d\'activité' : 'Afficher le récapitulatif par secteur d\'activité'}
              title={recapOpen ? 'Masquer le récapitulatif' : 'Afficher le récapitulatif par secteur d\'activité'}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                recapOpen
                  ? 'border-[var(--color-blue)] bg-[var(--color-blue-light)] text-[var(--color-blue)]'
                  : 'border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:bg-[var(--ds-surface-sunken)] hover:text-[var(--ds-text)]'
              }`}
            >
              <IconChart width={14} height={14} />
              Récapitulatif
            </button>
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              title="Actualiser la liste des entreprises"
              aria-label="Actualiser la liste des entreprises"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ds-border)] px-2.5 py-1.5 text-xs font-semibold text-[var(--ds-text-muted)] transition hover:bg-[var(--ds-surface-sunken)] hover:text-[var(--ds-text)] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <IconRefresh width={14} height={14} className={loading ? 'animate-spin' : ''} />
              Actualiser
            </button>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg p-1.5 text-[var(--ds-text-subtle)] transition hover:bg-[var(--ds-surface-sunken)] hover:text-[var(--ds-text-muted)]"
                title="Fermer"
              >
                <IconClose width={18} height={18} />
              </button>
            )}
          </div>
        </div>

        <div className="space-y-2 border-b border-[var(--ds-border)] px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full max-w-sm">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[var(--ds-text-subtle)]">
                <IconSearch width={16} height={16} />
              </span>
              <input
                type="search"
                value={nameQuery}
                onChange={(e) => setNameQuery(e.target.value)}
                placeholder="Rechercher une entreprise par nom…"
                aria-label="Rechercher une entreprise par nom"
                className="w-full rounded-[var(--radius-md)] border border-[var(--ds-border)] bg-[var(--ds-surface)] py-2 pl-9 pr-3 text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-subtle)] outline-none transition-colors focus:border-[var(--ds-accent)]"
              />
            </div>
            <button
              type="button"
              onClick={() => setFiltersOpen((prev) => !prev)}
              aria-expanded={filtersOpen}
              aria-controls="company-directory-filters"
              title={filtersOpen ? 'Masquer les filtres' : 'Afficher les filtres'}
              className="inline-flex items-center gap-1.5 rounded-full border border-[var(--ds-border)] px-3 py-1.5 text-xs font-semibold text-[var(--ds-text-muted)] transition hover:border-[var(--ds-border-strong)] hover:text-[var(--ds-text)]"
            >
              <IconChevronDown width={14} height={14} className={filtersOpen ? 'rotate-180' : ''} />
              Filtres
              {activeFilterCount > 0 && (
                <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-[var(--color-blue)] px-1.5 text-[11px] font-bold text-white">
                  {activeFilterCount}
                </span>
              )}
            </button>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-full border border-[var(--ds-border)] px-2.5 py-1 text-xs font-medium text-[var(--ds-text-muted)] transition hover:border-[var(--ds-border-strong)] hover:text-[var(--ds-text)]"
              >
                Réinitialiser
              </button>
            )}
          </div>

          {filtersOpen && (
            <div id="company-directory-filters" className="space-y-2 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--ds-text-subtle)]">TP :</span>
                <ChipGroup
                  label="Filtrer par TP"
                  tone="accent"
                  selected={[...selectedTps]}
                  onToggle={toggleTp}
                  options={TP_ORDER.map((tp) => ({ value: tp, label: tp }))}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--ds-text-subtle)]">Statut de l'offre :</span>
                <ChipGroup
                  label="Filtrer par statut d'offre"
                  tone="accent"
                  selected={[...selectedStatuses]}
                  onToggle={toggleStatus}
                  options={DIRECTORY_STATUSES.map((s) => ({ value: s, label: DIRECTORY_STATUS_LABELS[s] }))}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--ds-text-subtle)]">Zone :</span>
                <ChipGroup
                  label="Filtrer par zone"
                  tone="accent"
                  allLabel="Toutes"
                  selected={selectedZone ? [selectedZone] : []}
                  onSelectAll={() => setSelectedZone(null)}
                  onToggle={(zone) => setSelectedZone((prev) => (prev === zone ? null : zone))}
                  options={SECTEUR_KEYS.map((zone) => ({ value: zone, label: SECTEUR_LABELS[zone] }))}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--ds-text-subtle)]">Secteur d'activité :</span>
                <ChipGroup
                  label="Filtrer par secteur d'activité"
                  tone="accent"
                  selected={[...selectedActivities]}
                  onToggle={toggleActivity}
                  options={DIRECTORY_ACTIVITY_SECTORS.map((sector) => ({ value: sector, label: formatEnumLabel(sector) }))}
                />
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-[var(--ds-text-subtle)]">Offres :</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={uniqueOffers}
                  onClick={() => setUniqueOffers((prev) => !prev)}
                  title="Une seule ligne par offre, quel que soit son nombre de postes (répercuté sur le récapitulatif)"
                  className={`rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    uniqueOffers
                      ? 'border-[var(--color-blue)] bg-[var(--color-blue)] text-white'
                      : 'border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:border-[var(--ds-border-strong)] hover:text-[var(--ds-text)]'
                  }`}
                >
                  Offres uniques
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[var(--ds-text-subtle)]">Activée entre :</span>
                <input
                  type="date"
                  value={minDate}
                  max={maxDate || undefined}
                  onChange={(e) => setMinDate(e.target.value)}
                  className="rounded-md border border-[var(--ds-border)] px-2 py-1 text-xs text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-blue"
                  aria-label="Date d'activation minimale"
                />
                <span className="text-xs text-[var(--ds-text-subtle)]">et</span>
                <input
                  type="date"
                  value={maxDate}
                  min={minDate || undefined}
                  onChange={(e) => setMaxDate(e.target.value)}
                  className="rounded-md border border-[var(--ds-border)] px-2 py-1 text-xs text-[var(--ds-text-muted)] focus:outline-none focus:ring-2 focus:ring-blue"
                  aria-label="Date d'activation maximale"
                />
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-xs font-semibold text-[var(--ds-text-subtle)]">Pastille :</span>
                {INDICATOR_ORDER.map((color) => (
                  <span key={color} className="inline-flex items-center gap-1 text-[11px] text-[var(--ds-text-subtle)]">
                    <span className={`inline-block h-2.5 w-2.5 rounded-full border ${INDICATOR_DOT[color]}`} />
                    {INDICATOR_LABELS[color]}
                  </span>
                ))}
                <span className="text-[11px] text-[var(--ds-text-subtle)]">— cliquez sur la pastille d’une entreprise pour changer sa couleur.</span>
              </div>
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {recapOpen ? (
            renderRecap()
          ) : loading && rows.length === 0 ? (
            <div className="flex h-48 items-center justify-center gap-2 text-sm text-[var(--ds-text-subtle)]">
              <IconLoader width={18} height={18} className="animate-spin text-blue" /> Chargement des entreprises…
            </div>
          ) : error && rows.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-3 text-sm text-[var(--ds-danger)]">
              <p className="font-medium">Erreur de chargement des entreprises</p>
              <button
                onClick={() => refetch()}
                className="flex items-center gap-2 rounded-md bg-blue px-4 py-2 text-sm font-medium text-white"
              >
                <IconRefresh width={16} height={16} /> Réessayer
              </button>
            </div>
          ) : rows.length === 0 ? (
            <p className="py-12 text-center text-sm text-[var(--ds-text-subtle)]">
              {nameQuery.trim()
                ? 'Aucune entreprise ne correspond à cette recherche.'
                : hasCompanyFilters
                  ? 'Aucune entreprise ne correspond aux filtres.'
                  : 'Aucune entreprise.'}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-lg border border-[var(--ds-border)]">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[var(--ds-surface-sunken)] text-xs uppercase tracking-wide text-[var(--ds-text-subtle)]">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Entreprise</th>
                      <th className="px-4 py-2.5 font-semibold">Offre</th>
                      <th className="px-4 py-2.5 font-semibold">TP</th>
                      <th className="px-4 py-2.5 font-semibold">Localisation</th>
                      <th className="px-4 py-2.5 font-semibold">Commercial</th>
                      <th className="px-4 py-2.5 font-semibold">Immersion</th>
                      <th className="px-4 py-2.5 font-semibold">Date d'activation</th>
                      <th className="px-4 py-2.5 font-semibold">France Travail</th>
                      <th className="px-4 py-2.5 font-semibold">KOANN</th>
                      <th className="px-4 py-2.5 font-semibold">Statut</th>
                      <th className="px-4 py-2.5 font-semibold">Historique</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--ds-border)]">
                    {rows.map((row) => {
                      const { analysis, offer } = row;
                      const immersingNames = directoryIndex.immersionByAnalysis[analysis.id] ?? [];
                      const offerLocalisation = offer ? offerLocalisationLabel(offer) : '';
                      const localisation = offerLocalisation || formatLocalisationCell(analysis);
                      const commercial = offer?.salerInfo?.email?.trim() || commercialLabel(analysis);
                      const status = offer ? offerStatus(offer) : null;
                      const openable = mode === 'rh' || analysis.companyInfos?.id != null;
                      return (
                      <tr
                        key={directoryRowKey(row)}
                        onClick={() => { if (openable) openRow(analysis); }}
                        className={`${openable ? 'cursor-pointer' : ''} transition hover:bg-[var(--ds-surface-sunken)]`}
                        title={openable ? (mode === 'commercial' ? 'Ouvrir la fiche entreprise' : 'Ouvrir le matching dans un nouvel onglet') : undefined}
                      >
                        <td className="px-4 py-2.5 font-medium text-[var(--ds-text)]">
                          <span className="flex items-center gap-2">
                            <CompanyIndicatorDot
                              key={`${analysis.id}:${analysis.companyIndicator ?? 'auto'}`}
                              analysisId={analysis.id}
                              status={analysis.status}
                              serverIndicator={analysis.companyIndicator}
                              hasImmersion={immersingNames.length > 0}
                            />
                            <span>{analysis.companyInfos?.name ?? '—'}</span>
                          </span>
                        </td>
                        <td className="max-w-56 px-4 py-2.5" title={offerLabel(offer)}>
                          <span className="flex items-center gap-2">
                            <span className="truncate text-[var(--ds-text-muted)]">{offerLabel(offer)}</span>
                            {(row.groupedPosts ?? 1) > 1 && (
                              <span
                                className="inline-flex shrink-0 items-center rounded-full bg-[var(--ds-surface-sunken)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ds-text-muted)] ring-1 ring-inset ring-[var(--ds-border)]"
                                title={`${row.groupedPosts} postes regroupés`}
                              >
                                ×{row.groupedPosts}
                              </span>
                            )}
                            {status && (
                              <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${JOB_STATUS_BADGE_CLASS[status]}`}>
                                {JOB_STATUS_LABELS[status]}
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-[var(--ds-text-muted)]">{row.tps.join(' · ') || '—'}</td>
                        <td className="max-w-48 px-4 py-2.5 text-[var(--ds-text-muted)]" title={localisation}>
                          <span className="line-clamp-2">{localisation}</span>
                        </td>
                        <td className="max-w-48 truncate px-4 py-2.5 text-[var(--ds-text-muted)]" title={commercial}>
                          {commercial}
                        </td>
                        <td className="px-4 py-2.5">
                          {immersingNames.length > 0 ? (
                            <span title={immersingNames.join(', ')}>
                              <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--ds-success-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ds-success)] ring-1 ring-inset ring-[var(--ds-success)]">
                                Oui
                              </span>
                              <span className="ml-1.5 line-clamp-2 max-w-40 text-xs text-[var(--ds-text-muted)]">
                                {immersingNames.join(', ')}
                              </span>
                            </span>
                          ) : (
                            <span className="inline-flex shrink-0 items-center rounded-full bg-[var(--ds-surface-sunken)] px-2.5 py-0.5 text-xs font-semibold text-[var(--ds-text-muted)] ring-1 ring-inset ring-[var(--ds-border)]">
                              Non
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap text-[var(--ds-text-muted)]" title={`Activée le ${formatDirectoryDate(activationDateOf(analysis))}`}>
                          <DirectoryActivationCell
                            key={`${analysis.id}:${analysis.lastActiveAt ?? 'none'}`}
                            analysisId={analysis.id}
                            lastActiveAt={analysis.lastActiveAt}
                            onSaved={() => refetch()}
                          />
                        </td>
                        <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                          <DirectoryTrackingCell
                            key={`${analysis.id}:ft:${analysis.franceTravail ?? ''}`}
                            analysisId={analysis.id}
                            field="franceTravail"
                            initialValue={analysis.franceTravail}
                            label="France Travail"
                          />
                        </td>
                        <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                          <DirectoryTrackingCell
                            key={`${analysis.id}:ko:${analysis.koann ?? ''}`}
                            analysisId={analysis.id}
                            field="koann"
                            initialValue={analysis.koann}
                            label="KOANN"
                          />
                        </td>
                        <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                          {offer ? (
                            <DirectoryOfferStatusCell
                              analysis={analysis}
                              offer={offer}
                              onSaved={handleOfferActiveSaved}
                            />
                          ) : (
                            <DirectoryActiveBadge status={analysis.abStatus} />
                          )}
                        </td>
                        <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                          {renderHistoryCell(row)}
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {error && rows.length > 0 && (
                <p className="mt-3 flex items-center gap-2 text-xs text-[var(--ds-danger)]">
                  Chargement interrompu — annuaire partiel ({items.length} analyses de besoin).
                  <button
                    type="button"
                    onClick={() => refetch()}
                    className="font-semibold text-blue hover:underline"
                  >
                    Réessayer
                  </button>
                </p>
              )}
              {!complete && !error && (
                <p className="mt-3 flex items-center gap-1.5 text-xs text-[var(--ds-text-subtle)]">
                  <IconLoader width={12} height={12} className="animate-spin" />
                  Chargement du reste de l'annuaire… ({items.length} analyses de besoin déjà chargées)
                </p>
              )}
              {truncated && (
                <p className="mt-3 text-xs text-[var(--ds-warning)]">
                  Annuaire partiel : {items.length} analyses de besoin chargées (limite technique atteinte).
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
