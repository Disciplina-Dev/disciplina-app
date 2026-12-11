import { useEffect, useState } from 'react'
import Button from '@/components/ui/Button'
import Card, { CardHeader } from '@/components/ui/Card'
import PageHeader from '@/components/ui/PageHeader'
import { LoadingPanel } from '@/components/ui/Spinner'
import {
  IconCheckCircle,
  IconChevronDown,
  IconChevronUp,
  IconClose,
  IconFolderSettings,
  IconSave,
  IconUserPlus,
  IconWarning,
} from '@/components/ui/icons'
import {
  fetchFormateurDriveConfig,
  saveFormateurDriveConfig,
  type FormateurDriveConfig,
  type FormateurDriveOwner,
} from '@/api/peda'
import type { UserRole } from '@/store/authStore'

const ROLE_LABELS: Partial<Record<UserRole, string>> = {
  COMMERCIAL: 'Commercial',
  RH: 'RH',
  PEDA: 'Pédagogique',
  AD: 'Administration',
  GESTION: 'Gestion',
  FORMATEUR: 'Formateur',
  ENTREPRISE: 'Entreprise',
}

const inputClass =
  'w-full rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface)] px-4 py-2.5 font-mono text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-subtle)] outline-none transition-colors focus:border-[var(--ds-accent)]'

function ownerLabel(owner: FormateurDriveOwner | undefined, id: number): string {
  if (!owner?.name) return `Compte #${id} (introuvable)`
  return owner.name
}

function ConnectionBadge({ connected }: { connected: boolean }) {
  return (
    <span
      className={[
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold',
        connected
          ? 'bg-[var(--ds-success-bg)] text-[var(--ds-success)]'
          : 'bg-[var(--ds-danger-bg)] text-[var(--ds-danger)]',
      ].join(' ')}
    >
      {connected ? 'Google connecté' : 'Reconnexion requise'}
    </span>
  )
}

/**
 * Configuration du stockage des documents formateurs (« Mes documents »).
 *
 * Les fichiers ne sont jamais déposés dans le Drive du formateur (son compte
 * Google n'est pas autorisé) : ils vont dans le Drive d'un compte staff, dans
 * un dossier `<Nom> (<e-mail>)` créé sous le dossier parent choisi ici. Aucun
 * dossier n'est créé à la racine du Drive tant que ce parent n'est pas défini.
 *
 * L'ordre des propriétaires est celui de la bascule : le premier dont le Google
 * est connecté stocke les fichiers, les suivants prennent le relais si son
 * jeton est révoqué (départ, mot de passe changé).
 */
export default function DriveFormateurs() {
  const [config, setConfig] = useState<FormateurDriveConfig | null>(null)
  const [ownerIds, setOwnerIds] = useState<number[]>([])
  const [rootFolderId, setRootFolderId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchFormateurDriveConfig()
      .then((data) => {
        setConfig(data)
        setOwnerIds(data.ownerUserIds)
        setRootFolderId(data.rootFolderId ?? '')
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Chargement impossible'))
      .finally(() => setLoading(false))
  }, [])

  if (loading) {
    return (
      <div className="mx-auto w-full max-w-[1000px] px-4 py-6 sm:px-6">
        <LoadingPanel message="Chargement de la configuration Drive…" />
      </div>
    )
  }

  const availableById = new Map((config?.availableOwners ?? []).map((owner) => [owner.id, owner]))
  const configuredById = new Map((config?.owners ?? []).map((owner) => [owner.id, owner]))
  const ownerOf = (id: number) => availableById.get(id) ?? configuredById.get(id)
  const unselected = (config?.availableOwners ?? []).filter((owner) => !ownerIds.includes(owner.id))

  function addOwner(id: number) {
    setOwnerIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
    setSaved(false)
  }

  function removeOwner(id: number) {
    setOwnerIds((prev) => prev.filter((ownerId) => ownerId !== id))
    setSaved(false)
  }

  function moveOwner(index: number, delta: number) {
    setOwnerIds((prev) => {
      const target = index + delta
      if (target < 0 || target >= prev.length) return prev
      const next = [...prev]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
    setSaved(false)
  }

  async function handleSave() {
    setSaving(true)
    setError(null)
    setSaved(false)
    try {
      const updated = await saveFormateurDriveConfig({
        ownerUserIds: ownerIds,
        rootFolderId: rootFolderId.trim() || null,
      })
      setConfig(updated)
      setOwnerIds(updated.ownerUserIds)
      setRootFolderId(updated.rootFolderId ?? '')
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enregistrement impossible')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1000px] px-4 py-6 sm:px-6">
      <PageHeader
        eyebrow="Espace pédagogique"
        title="Dossiers Drive des formateurs"
        description="Destination des documents déposés dans « Mes documents ». Les fichiers sont écrits dans le Drive d’un compte du service pédagogique, dans un dossier au nom de chaque formateur ; aucun lien de partage n’est créé."
      />

      {error && (
        <p
          role="alert"
          className="mb-4 rounded-[var(--radius-md)] bg-[var(--ds-danger-bg)] px-4 py-3 text-[13px] text-[var(--ds-danger)]"
        >
          {error}
        </p>
      )}

      <div className="space-y-6">
        <Card>
          <CardHeader
            title="Dossier de stockage"
            description="Dossier parent dans lequel sont créés les dossiers des formateurs (Nom (e-mail))."
            actions={<IconFolderSettings width={18} height={18} className="text-[var(--ds-text-subtle)]" />}
          />

          <label htmlFor="formateur-drive-root" className="mb-1 block text-[12px] font-semibold text-[var(--ds-text-muted)]">
            Identifiant du dossier Drive
          </label>
          <input
            id="formateur-drive-root"
            className={inputClass}
            placeholder="ex: 1HhoKUftO46faUSDJRFpOHLOZxCa9FJXe"
            value={rootFolderId}
            onChange={(event) => {
              setRootFolderId(event.target.value)
              setSaved(false)
            }}
          />
          <p className="mt-2 text-[12px] text-[var(--ds-text-subtle)]">
            L’identifiant se trouve dans l’URL du dossier Drive, après <code>/folders/</code>.
          </p>

          {!rootFolderId.trim() && (
            <p className="mt-3 flex items-start gap-2 rounded-[var(--radius-md)] bg-[var(--ds-warning-bg)] px-3 py-2 text-[12px] text-[var(--ds-warning)]">
              <IconWarning width={15} height={15} className="mt-0.5 shrink-0" />
              Sans dossier configuré, le dépôt est refusé aux formateurs : aucun dossier n’est créé à la
              racine du Drive.
            </p>
          )}
        </Card>

        <Card>
          <CardHeader
            title="Comptes de stockage"
            description="Le premier compte dont le Google est connecté stocke les fichiers ; les suivants prennent le relais si son jeton est révoqué."
          />

          <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-text-subtle)]">
            Propriétaires, par ordre de priorité
          </p>

          {ownerIds.length === 0 ? (
            <p className="rounded-[var(--radius-md)] border border-dashed border-[var(--ds-border-strong)] px-4 py-4 text-center text-[13px] text-[var(--ds-text-subtle)]">
              Aucun propriétaire désigné : le premier compte éligible connecté à Google sera utilisé.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--ds-border)] rounded-[var(--radius-md)] border border-[var(--ds-border)]">
              {ownerIds.map((id, index) => {
                const owner = ownerOf(id)
                return (
                  <li key={id} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-[var(--ds-text)]">
                        <span className="mr-2 text-[var(--ds-text-subtle)]">{index + 1}.</span>
                        {ownerLabel(owner, id)}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-[var(--ds-text-subtle)]">
                          {owner?.role ? (ROLE_LABELS[owner.role] ?? owner.role) : 'Rôle inconnu'}
                        </span>
                        <ConnectionBadge connected={owner?.googleConnected ?? false} />
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="Monter ce propriétaire"
                        disabled={index === 0}
                        onClick={() => moveOwner(index, -1)}
                      >
                        <IconChevronUp width={16} height={16} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label="Descendre ce propriétaire"
                        disabled={index === ownerIds.length - 1}
                        onClick={() => moveOwner(index, 1)}
                      >
                        <IconChevronDown width={16} height={16} />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Retirer ${ownerLabel(owner, id)}`}
                        onClick={() => removeOwner(id)}
                      >
                        <IconClose width={16} height={16} />
                      </Button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}

          <div className="mt-5">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ds-text-subtle)]">
              Comptes disponibles
            </p>

            {unselected.length === 0 ? (
              <p className="text-[12px] text-[var(--ds-text-subtle)]">
                {config?.availableOwners.length === 0
                  ? 'Aucun compte Peda, AD ou Gestion trouvé. Les comptes Google se connectent depuis la page d’accueil.'
                  : 'Tous les comptes éligibles sont déjà propriétaires.'}
              </p>
            ) : (
              <ul className="space-y-1.5">
                {unselected.map((owner) => (
                  <li
                    key={owner.id}
                    className="flex flex-col gap-2 rounded-[var(--radius-md)] bg-[var(--ds-surface-sunken)] px-3 py-2 sm:flex-row sm:items-center sm:gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-[var(--ds-text)]">
                        {ownerLabel(owner, owner.id)}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <span className="text-[11px] text-[var(--ds-text-subtle)]">
                          {owner.role ? (ROLE_LABELS[owner.role] ?? owner.role) : 'Rôle inconnu'}
                        </span>
                        <ConnectionBadge connected={owner.googleConnected} />
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      leftIcon={<IconUserPlus width={15} height={15} />}
                      onClick={() => addOwner(owner.id)}
                    >
                      Ajouter
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>

        <div className="flex items-center gap-3">
          <Button
            onClick={() => void handleSave()}
            disabled={saving || !config}
            isLoading={saving}
            loadingLabel="Enregistrement"
            leftIcon={<IconSave width={16} height={16} />}
          >
            Enregistrer
          </Button>
          {saved && (
            <span className="flex items-center gap-1 text-sm text-[var(--ds-success)]">
              <IconCheckCircle width={16} height={16} /> Enregistré
            </span>
          )}
        </div>

        <p className="text-[12px] text-[var(--ds-text-subtle)]">
          Changer le dossier parent ne déplace pas les documents existants : les dossiers déjà créés pour
          les formateurs restent utilisés, le nouveau parent s’applique aux formateurs qui n’ont pas encore
          de dossier.
        </p>
      </div>
    </div>
  )
}
