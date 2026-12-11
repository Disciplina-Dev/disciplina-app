import { useEffect, useRef, useState } from 'react'
import Button from '@/components/ui/Button'
import Card, { CardHeader } from '@/components/ui/Card'
import EmptyState from '@/components/ui/EmptyState'
import PageHeader from '@/components/ui/PageHeader'
import { LoadingPanel } from '@/components/ui/Spinner'
import { IconDownload, IconFile, IconTrash, IconUpload } from '@/components/ui/icons'
import {
  deleteFormateurDocument,
  downloadFormateurDocument,
  fetchFormateurDocuments,
  uploadFormateurDocument,
} from '@/api/formateurApp'
import type { FormateurDocument, FormateurDocuments } from '@/types/formateur'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} o`
  const units = ['Ko', 'Mo', 'Go']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 10 ? 0 : 1).replace('.', ',')} ${units[unit]}`
}

function formatDate(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('fr-FR')
}

/**
 * « Mes documents » de l'espace formateur.
 *
 * Les fichiers sont stockés dans le Drive du compte du service pédagogique :
 * le formateur ne voit jamais de lien Drive, tout passe par le backend. La
 * page rappelle la règle RGPD (pas de données d'alternants) et borne le dépôt
 * au quota servi par le backend, plutôt que de dupliquer les constantes.
 */
export default function DocumentsFormateur() {
  const [data, setData] = useState<FormateurDocuments | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [uploading, setUploading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  async function reload(): Promise<void> {
    const next = await fetchFormateurDocuments()
    setData(next)
  }

  useEffect(() => {
    let alive = true
    fetchFormateurDocuments().then(
      (documents) => {
        if (alive) setData(documents)
      },
      (err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : 'Chargement impossible')
      },
    )
    return () => {
      alive = false
    }
  }, [])

  async function handleUpload(): Promise<void> {
    if (!selectedFile) return
    setUploading(true)
    setError(null)
    setNotice(null)
    try {
      await uploadFormateurDocument(selectedFile)
      setSelectedFile(null)
      if (inputRef.current) inputRef.current.value = ''
      await reload()
      setNotice('Document déposé.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dépôt impossible')
    } finally {
      setUploading(false)
    }
  }

  async function handleDownload(document: FormateurDocument): Promise<void> {
    setBusyId(document.id)
    setError(null)
    try {
      await downloadFormateurDocument(document)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Téléchargement impossible')
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(document: FormateurDocument): Promise<void> {
    if (!window.confirm(`Supprimer « ${document.name} » ? Cette action est définitive.`)) return
    setBusyId(document.id)
    setError(null)
    setNotice(null)
    try {
      await deleteFormateurDocument(document.id)
      await reload()
      setNotice('Document supprimé.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Suppression impossible')
    } finally {
      setBusyId(null)
    }
  }

  const quota = data?.quota
  const accept = quota?.allowedExtensions.map((extension) => `.${extension}`).join(',')

  return (
    <div className="mx-auto w-full max-w-[1000px] px-4 py-6 sm:px-6">
      <PageHeader
        eyebrow="Espace formateur"
        title="Mes documents"
        description="Vos documents de travail (conventions, programmes, attestations…). Ils sont déposés dans l’espace sécurisé du service pédagogique : aucun lien de partage n’est créé."
      />

      {error && (
        <p
          role="alert"
          className="mb-4 rounded-[var(--radius-md)] bg-[var(--ds-danger-bg)] px-4 py-3 text-[13px] text-[var(--ds-danger)]"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="mb-4 rounded-[var(--radius-md)] bg-[var(--ds-success-bg)] px-4 py-3 text-[13px] text-[var(--ds-success)]"
        >
          {notice}
        </p>
      )}

      <div className="mb-6">
        <Card>
          <CardHeader
            title="Déposer un document"
            description={
              quota
                ? `${quota.allowedExtensions.join(', ')} — ${formatBytes(quota.maxFileBytes)} maximum par fichier.`
                : 'PDF, Word, Excel, PowerPoint, OpenDocument, texte ou image.'
            }
            actions={<IconUpload width={18} height={18} className="text-[var(--ds-text-subtle)]" />}
          />

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <label className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-[var(--ds-surface)] px-5 text-sm font-semibold text-[var(--ds-text)] ring-1 ring-[var(--ds-border)] transition-colors hover:bg-[var(--ds-surface-sunken)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--ds-accent)]">
              <IconFile width={16} height={16} />
              Choisir un fichier
              <input
                ref={inputRef}
                type="file"
                accept={accept || undefined}
                onChange={(event) => setSelectedFile(event.target.files?.[0] ?? null)}
                className="sr-only"
              />
            </label>
            <p className="min-w-0 flex-1 truncate text-[13px] text-[var(--ds-text-subtle)]">
              {selectedFile ? selectedFile.name : 'Aucun fichier sélectionné'}
            </p>
            <Button
              onClick={() => void handleUpload()}
              disabled={!selectedFile}
              isLoading={uploading}
              loadingLabel="Dépôt en cours"
              leftIcon={<IconUpload width={16} height={16} />}
            >
              Déposer
            </Button>
          </div>

          <p className="mt-3 rounded-[var(--radius-md)] bg-[var(--ds-surface-sunken)] px-3 py-2 text-[12px] text-[var(--ds-text-subtle)]">
            Ne déposez pas de documents contenant des données personnelles d’alternants (bulletins,
            pièces d’identité, coordonnées…). Pour un échange de ce type, contactez le service
            pédagogique.
          </p>

          {quota && (
            <p className="mt-3 text-[12px] text-[var(--ds-text-subtle)]">
              {quota.count} / {quota.maxCount} documents · {formatBytes(quota.bytes)} /{' '}
              {formatBytes(quota.maxBytes)} utilisés
            </p>
          )}
        </Card>
      </div>

      {!data ? (
        <LoadingPanel message="Chargement de vos documents…" />
      ) : data.documents.length === 0 ? (
        <EmptyState
          icon={<IconFile width={22} height={22} />}
          title="Aucun document pour le moment"
          description="Déposez votre premier fichier avec le bouton ci-dessus. Il restera consultable depuis cet espace et depuis la fiche que le service pédagogique tient à jour."
        />
      ) : (
        <Card padding="none">
          <ul className="divide-y divide-[var(--ds-border)]">
            {data.documents.map((document) => (
              <li
                key={document.id}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4"
              >
                <span
                  aria-hidden="true"
                  className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[var(--ds-surface-sunken)] text-[var(--ds-text-subtle)] sm:flex"
                >
                  <IconFile width={18} height={18} />
                </span>

                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-[var(--ds-text)]">
                    {document.name}
                  </p>
                  <p className="mt-0.5 text-[12px] text-[var(--ds-text-subtle)]">
                    {formatBytes(document.size)} · déposé le {formatDate(document.createdAt)}
                    {document.uploadedBy === 'peda' ? ' par le service pédagogique' : ''}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    leftIcon={<IconDownload width={15} height={15} />}
                    isLoading={busyId === document.id}
                    loadingLabel="Téléchargement"
                    onClick={() => void handleDownload(document)}
                  >
                    Télécharger
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Supprimer ${document.name}`}
                    disabled={busyId === document.id}
                    onClick={() => void handleDelete(document)}
                  >
                    <IconTrash width={16} height={16} />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
