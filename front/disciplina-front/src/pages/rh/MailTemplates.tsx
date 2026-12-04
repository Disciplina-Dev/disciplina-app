import { useState, useEffect, useMemo } from 'react'
import {
  IconAttachment, IconClose, IconEdit, IconLoader, IconMail, IconPlus, IconSave, IconTrash,
  IconEye, IconEyeOff,
} from '@/components/ui/icons'
import Button from '@/components/ui/Button'
import RichTextEditor from '@/components/ui/RichTextEditor'
import { useMailTemplatesStore, type MailTemplate, type MailTemplatesScope } from '@/store/mailTemplatesStore'
import { useRegionStore } from '@/store/regionStore'
import { regionTimezone } from '@/lib/timezone'
import { PEDA_LEVELS, PEDA_LEVEL_LABELS, PEDA_LEVEL_HINTS, type PedaLevel, pastelizeThemeColor } from '@/api/mailTemplates'
import { cleanHtml } from '@/services/sanitizeHtml'

const inputClass =
  'w-full rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface)] px-4 py-2.5 text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-subtle)] outline-none focus:border-purple transition-colors'

// Cadre + fond pastel du thème (cf. back/src/services/mailTheme.ts : wrapWithTheme()) — partagé
// entre la zone d'édition et l'aperçu pour qu'ils restent pixel pour pixel identiques.
function ThemeFrame({
  themeColor, themePastelBg, fallbackBg = 'transparent', className, children,
}: {
  themeColor: string | null
  themePastelBg: string | null
  fallbackBg?: string
  className?: string
  children: React.ReactNode
}) {
  return (
    <div style={{ backgroundColor: themeColor ?? 'transparent', padding: themeColor ? 24 : 0 }}>
      <div
        className={['rounded-lg', className].filter(Boolean).join(' ')}
        style={{
          backgroundColor: themePastelBg ?? fallbackBg,
          padding: themeColor ? 24 : 0,
          borderRadius: themeColor ? 8 : 0,
        }}
      >
        {children}
      </div>
    </div>
  )
}

interface FormState {
  name: string
  subject: string
  body: string
  // Niveau de relance (scope peda uniquement) ; '' = non rattaché.
  pedaLevel: PedaLevel | ''
  // Couleur de cadre hex appliquée à l'envoi ; null = pas d'enveloppe.
  theme: string | null
  // PJ déjà stockées sur Drive (métadonnées) ; on retire par id.
  existingAttachments: { id: string; filename: string; contentType: string }[]
  // Nouveaux fichiers à uploader (ajoutés aux existantes) ; [] sinon.
  newFiles: File[]
  // Ids des PJ existantes à supprimer à l'enregistrement.
  removedAttachmentIds: string[]
}

const EMPTY_FORM: FormState = { name: '', subject: '', body: '', pedaLevel: '', theme: null, existingAttachments: [], newFiles: [], removedAttachmentIds: [] }

// Le fichier est zippé côté serveur puis stocké sur Drive — on tolère des PJ plus lourdes que l'ancien localStorage.
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024
// Miroir de MAX_TEMPLATE_ATTACHMENTS (back/src/services/MailTemplateService.ts).
const MAX_ATTACHMENTS = 10

// Variables remplacées à l'envoi du mail de confirmation (cf. back/src/rest/booking/service.ts).
const TEMPLATE_VARS: { token: string; label: string; example: string; date?: boolean }[] = [
  { token: 'nom', label: 'Nom complet de l’invité', example: 'Marie Dupont' },
  { token: 'telephone', label: 'Téléphone de l’invité', example: '0692 00 00 00' },
  { token: 'date', label: 'Date et heure complètes', example: '', date: true },
  { token: 'jour', label: 'Jour de la semaine', example: 'lundi', date: true },
  { token: 'date_longue', label: 'Date en toutes lettres (sans heure)', example: 'lundi 22 juin 2026', date: true },
  { token: 'date_courte', label: 'Date numérique', example: '22/06/2026', date: true },
  { token: 'heure', label: 'Heure seule', example: '14:30', date: true },
  { token: 'lieu', label: 'Lieu du rendez-vous', example: 'Visio' },
  { token: 'titre', label: 'Titre du rendez-vous', example: 'Entretien DISCIPLINA' },
  { token: 'duree', label: 'Durée', example: '30 minutes' },
  { token: 'hote', label: 'Nom de l’hôte', example: 'Jean Martin' },
  { token: 'lien', label: 'Lien de réservation (proposition d’entretien)', example: 'https://app.disciplina.re/booking/xxxx' },
  { token: 'prenom', label: 'Prénom du candidat', example: 'Marie' },
  { token: 'nom', label: 'Nom du candidat', example: 'Dupont' },
  { token: 'lien_import', label: 'Bouton d\'accès à l\'espace d\'import du CV (lien à durée illimitée, actif jusqu\'à clôture)', example: 'https://app.disciplina.re/external/authenticate?sig=xxx' },
]

// Variables du scope peda, remplacées à la génération des brouillons de relance
// absence (cf. back/src/services/PedaDraftService.ts).
const PEDA_TEMPLATE_VARS: typeof TEMPLATE_VARS = [
  { token: 'nom', label: 'Nom de l’apprenant', example: 'Dupont' },
  { token: 'prenom', label: 'Prénom de l’apprenant', example: 'Marie' },
  { token: 'mail', label: 'Adresse mail de l’apprenant', example: 'marie.dupont@exemple.re' },
]

// Variables du modèle système « Analyse du Besoin à signer » (kind ab_signature),
// remplacées à l'envoi (cf. back NeedsAnalysisService.buildSignatureEmail).
const AB_SIGNATURE_VARS: typeof TEMPLATE_VARS = [
  { token: 'entreprise', label: 'Nom de l’entreprise', example: 'Ma Société SARL' },
  { token: 'lien_signature', label: 'Bouton de signature (obligatoire)', example: '[ Signer les documents ]' },
  { token: 'signature', label: 'Votre signature mail', example: 'votre image de signature' },
]

// Variables du modèle système « Relance AB à signer » (kind ab_relance), envoyé
// automatiquement 2 semaines après l'envoi si l'AB n'est toujours pas signée
// (cf. back AbSignatureRelanceService.buildRelanceEmail).
const AB_RELANCE_VARS: typeof TEMPLATE_VARS = AB_SIGNATURE_VARS

// Variables du modèle système « Proposition de candidats » (kind proposition_candidat),
// remplacées à l'envoi (cf. back MatchMailService.sendInvitation). Le code de
// connexion/identifiant n'y figure plus : envoyés séparément au chargement de la page.
const PROPOSITION_CANDIDAT_VARS: typeof TEMPLATE_VARS = [
  { token: 'hr_name', label: 'Prénom + nom du conseiller RH', example: 'Jean Martin' },
  { token: 'link', label: 'Bouton d’accès à la session de matching (obligatoire)', example: '[ Accéder à la sélection ]' },
  { token: 'expiration time', label: 'Durée de validité du lien', example: '72 heures' },
  { token: 'hr_signature', label: 'Votre signature mail', example: 'votre image de signature' },
]

// Variables du modèle système « Invitation entretien » (kind interview_invitation),
// remplacées à l'envoi (cf. back InterviewMailService.sendInvitation). Le code de
// connexion n'y figure plus : envoyé séparément au chargement de la page.
const INTERVIEW_INVITATION_VARS: typeof TEMPLATE_VARS = [
  { token: 'company_name', label: 'Nom de l’entreprise', example: 'Ma Société SARL' },
  { token: 'link', label: 'Bouton de réservation (obligatoire)', example: '[ Choisir mon créneau ]' },
  { token: 'hr_signature', label: 'Votre signature mail', example: 'votre image de signature' },
]

export default function MailTemplates({ scope = 'rh' }: { scope?: MailTemplatesScope }) {
  const { templates, loading, loaded, error: storeError, load, add, update, remove } =
    useMailTemplatesStore(scope)
  const [editing, setEditing] = useState<MailTemplate | 'new' | null>(null)
  const region = useRegionStore((s) => s.region)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [copiedToken, setCopiedToken] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  // Le modèle système « AB à signer » a ses propres variables.
  const editingKind = editing && editing !== 'new' ? editing.kind : null
  const templateVars =
    editingKind === 'ab_signature'
      ? AB_SIGNATURE_VARS
      : editingKind === 'ab_relance'
        ? AB_RELANCE_VARS
        : editingKind === 'proposition_candidat'
          ? PROPOSITION_CANDIDAT_VARS
          : editingKind === 'interview_invitation'
            ? INTERVIEW_INVITATION_VARS
            : scope === 'peda'
              ? PEDA_TEMPLATE_VARS
              : TEMPLATE_VARS

  const displayedVars = useMemo(() => {
    const tz = regionTimezone(region)
    return templateVars.map((v) =>
      v.token === 'date'
        ? { ...v, example: `lundi 22 juin 2026 à 14:30 (${tz})` }
        : v,
    )
  }, [templateVars, region])

  useEffect(() => { load() }, [load])

  function copyToken(token: string) {
    navigator.clipboard?.writeText(`{{${token}}}`)
    setCopiedToken(token)
    setTimeout(() => setCopiedToken((c) => (c === token ? null : c)), 1500)
  }

  function openNew() {
    setForm(EMPTY_FORM)
    setEditing('new')
    setError(null)
  }

  function openEdit(t: MailTemplate) {
    setForm({ name: t.name, subject: t.subject, body: t.body, pedaLevel: t.pedaLevel ?? '', theme: t.theme ?? null, existingAttachments: t.attachments, newFiles: [], removedAttachmentIds: [] })
    setEditing(t)
    setError(null)
  }

  const themeColor = form.theme
  const themePastelBg = themeColor ? pastelizeThemeColor(themeColor) : null

  const assignedLevels = new Set(templates.map((t) => t.pedaLevel).filter(Boolean) as PedaLevel[])
  const missingLevels = PEDA_LEVELS.filter((l) => !assignedLevels.has(l))

  // Niveaux déjà pris par un autre modèle : un niveau ne peut pointer que sur un modèle.
  const takenLevels = new Set(
    templates
      .filter((t) => t.pedaLevel && (editing === 'new' || t.id !== (editing as MailTemplate)?.id))
      .map((t) => t.pedaLevel as PedaLevel),
  )

  function handleAttachmentFiles(files: FileList | null) {
    if (!files || files.length === 0) return
    const incoming = Array.from(files)
    const tooBig = incoming.find((f) => f.size > MAX_ATTACHMENT_BYTES)
    if (tooBig) {
      setError(`« ${tooBig.name} » dépasse la limite de 10 Mo.`)
      return
    }
    const remaining = MAX_ATTACHMENTS - form.existingAttachments.length - form.newFiles.length
    if (remaining <= 0) {
      setError(`Maximum ${MAX_ATTACHMENTS} pièces jointes par modèle.`)
      return
    }
    if (incoming.length > remaining) {
      setError(`Maximum ${MAX_ATTACHMENTS} pièces jointes par modèle : ${remaining} fichier(s) ajouté(s).`)
    } else {
      setError(null)
    }
    setForm((f) => ({ ...f, newFiles: [...f.newFiles, ...incoming.slice(0, remaining)] }))
  }

  function removeNewFile(index: number) {
    setForm((f) => ({ ...f, newFiles: f.newFiles.filter((_, i) => i !== index) }))
  }

  function removeExistingAttachment(attachmentId: string) {
    setForm((f) => ({
      ...f,
      existingAttachments: f.existingAttachments.filter((a) => a.id !== attachmentId),
      removedAttachmentIds: [...f.removedAttachmentIds, attachmentId],
    }))
  }

  function closeForm() {
    setEditing(null)
    setError(null)
    setPreviewOpen(false)
  }

  async function handleSave() {
    if (!form.name.trim() || !form.subject.trim() || !form.body.trim()) {
      setError('Tous les champs sont requis.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const data = {
        name: form.name,
        subject: form.subject,
        body: form.body,
        pedaLevel: scope === 'peda' ? (form.pedaLevel || null) : null,
        theme: form.theme,
      }
      if (editing === 'new') {
        await add(data, form.newFiles)
      } else if (editing) {
        await update(editing.id, data, form.newFiles, form.removedAttachmentIds)
      }
      closeForm()
    } catch (e: any) {
      setError(e.message ?? 'Échec de l’enregistrement.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 flex flex-col gap-8">

      {/* ── Modèles ─────────────────────────────────────────── */}
      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold text-[var(--ds-text)]">Modèles de mail</h2>
            <p className="text-sm text-[var(--ds-text-subtle)] mt-0.5">
              {scope === 'rh'
                ? 'Modèles communs à toute l’équipe RH · enregistrés sur le serveur'
                : scope === 'peda'
                  ? 'Modèles communs à tous les Pedas · rattachez un niveau de relance à chacun pour les brouillons d’absence'
                  : 'Créez vos propres modèles réutilisables · enregistrés sur le serveur'}
            </p>
          </div>
          <Button size="sm" leftIcon={<IconPlus width={15} height={15} />} onClick={openNew}>
            Nouveau modèle
          </Button>
        </div>

        {storeError && <p className="text-xs text-[var(--ds-danger)]">{storeError}</p>}

        {/* Un niveau sans modèle = aucun brouillon généré pour les absences correspondantes. */}
        {scope === 'peda' && loaded && missingLevels.length > 0 && (
          <p className="rounded-[10px] border border-[var(--ds-warning)] bg-[var(--ds-warning-bg)] px-3 py-2 text-xs text-[var(--ds-warning)]">
            Aucun modèle rattaché à : {missingLevels.map((l) => PEDA_LEVEL_LABELS[l]).join(', ')}. Les cases
            « IconMail niv » correspondantes ne généreront aucun brouillon.
          </p>
        )}

        {/* Form */}
        {editing && (
          <div className="rounded-2xl border border-purple/20 bg-[var(--ds-surface)] p-6 flex flex-col gap-4 shadow-sm">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--ds-text)]">
                {editing === 'new' ? 'Nouveau modèle' : `Modifier · ${(editing as MailTemplate).name}`}
              </h3>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setPreviewOpen((o) => !o)}
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    previewOpen
                      ? 'border-purple bg-purple/5 text-purple'
                      : 'border-[var(--ds-border)] text-[var(--ds-text-subtle)] hover:border-[var(--ds-border-strong)]'
                  }`}
                >
                  {previewOpen ? <IconEyeOff width={13} height={13} /> : <IconEye width={13} height={13} />}
                  Aperçu du mail
                </button>
                <button onClick={closeForm} className="text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)] transition-colors">
                  <IconClose width={18} height={18} />
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-[var(--ds-text-muted)]">Nom du modèle</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Ex : Confirmation entretien DISCIPLINA"
                className={inputClass}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-gray-700">Thème visuel</label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, theme: null }))}
                  className={`rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                    form.theme === null
                      ? 'border-purple bg-purple/5 text-purple'
                      : 'border-gray-200 text-gray-600 hover:border-gray-300'
                  }`}
                >
                  Aucune couleur
                </button>
                <label
                  title="Choisir une couleur"
                  className="h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-full border border-black/10"
                  style={{
                    background: themeColor ?? 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)',
                  }}
                >
                  <input
                    type="color"
                    value={themeColor ?? '#1130A7'}
                    className="h-full w-full cursor-pointer opacity-0"
                    onInput={(e) => setForm((f) => ({ ...f, theme: (e.target as HTMLInputElement).value }))}
                    onChange={(e) => setForm((f) => ({ ...f, theme: e.target.value }))}
                  />
                </label>
                {themeColor && <code className="text-xs text-gray-500">{themeColor}</code>}
              </div>
            </div>

            {scope === 'peda' && (
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-[var(--ds-text-muted)]">Niveau de relance</label>
                <select
                  value={form.pedaLevel}
                  onChange={(e) => setForm((f) => ({ ...f, pedaLevel: e.target.value as PedaLevel | '' }))}
                  className={inputClass}
                >
                  <option value="">Aucun (modèle non utilisé par le job)</option>
                  {PEDA_LEVELS.map((lvl) => (
                    <option key={lvl} value={lvl} disabled={takenLevels.has(lvl)}>
                      {PEDA_LEVEL_LABELS[lvl]} · {PEDA_LEVEL_HINTS[lvl]}
                      {takenLevels.has(lvl) ? ' — déjà attribué' : ''}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-[var(--ds-text-subtle)]">
                  C’est ce niveau — et non le nom du modèle — qui détermine le mail envoyé quand une case
                  « IconMail niv » est cochée dans le Google Sheet.
                </p>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-[var(--ds-text-muted)]">Objet</label>
              <input
                type="text"
                value={form.subject}
                onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                placeholder="Objet du mail"
                className={inputClass}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-[var(--ds-text-muted)]">Corps du mail</label>
              <ThemeFrame themeColor={themeColor} themePastelBg={themePastelBg}>
                <RichTextEditor
                  value={form.body}
                  onChange={(html) => setForm((f) => ({ ...f, body: html }))}
                  placeholder="Rédigez votre modèle ici..."
                  minHeight="280px"
                />
              </ThemeFrame>
            </div>

            {/* Variables disponibles */}
            <div className="rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface-sunken)] p-3">
              <p className="text-xs font-semibold text-[var(--ds-text-muted)]">Variables disponibles</p>
              <p className="mt-0.5 text-[11px] text-[var(--ds-text-subtle)]">
                Insérez-les dans l’objet ou le corps : elles seront remplacées à l’envoi. Cliquez pour copier.
              </p>
              <div className="mt-2 flex flex-col gap-1">
                {displayedVars.map((v) => (
                  <button
                    key={v.token}
                    type="button"
                    onClick={() => copyToken(v.token)}
                    className={`group flex items-center gap-2 rounded-md px-2 py-1 text-left transition-colors hover:bg-[var(--ds-surface)] ${v.date ? 'ring-1 ring-purple/15' : ''}`}
                    title="Copier"
                  >
                    <code className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold ${v.date ? 'bg-purple/10 text-purple' : 'bg-[var(--ds-surface-sunken)] text-[var(--ds-text-muted)]'}`}>
                      {`{{${v.token}}}`}
                    </code>
                    <span className="text-[11px] text-[var(--ds-text-subtle)]">{v.label}</span>
                    <span className="ml-auto truncate text-[11px] italic text-[var(--ds-text-subtle)] group-hover:text-[var(--ds-text-subtle)]">
                      {copiedToken === v.token ? 'Copié !' : `ex : ${v.example}`}
                    </span>
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-[var(--ds-text-subtle)]">
                <span className="inline-block h-2 w-2 rounded-full bg-purple/40 align-middle" /> Paramètres de date pour personnaliser finement.
              </p>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-[var(--ds-text-muted)]">Pièces jointes (optionnelles)</label>
              {form.existingAttachments.map((a) => (
                <div key={a.id} className="flex items-center gap-2 rounded-[10px] border border-[var(--ds-border)] px-4 py-2.5">
                  <IconAttachment width={15} height={15} className="text-[var(--ds-text-subtle)] shrink-0" />
                  <span className="text-sm text-[var(--ds-text-muted)] flex-1 truncate">{a.filename}</span>
                  <button onClick={() => removeExistingAttachment(a.id)} className="text-[var(--ds-text-subtle)] hover:text-[var(--ds-danger)] transition-colors">
                    <IconTrash width={15} height={15} />
                  </button>
                </div>
              ))}
              {form.newFiles.map((file, i) => (
                <div key={`${file.name}-${i}`} className="flex items-center gap-2 rounded-[10px] border border-[var(--ds-border)] px-4 py-2.5">
                  <IconAttachment width={15} height={15} className="text-[var(--ds-text-subtle)] shrink-0" />
                  <span className="text-sm text-[var(--ds-text-muted)] flex-1 truncate">{file.name}</span>
                  <span className="text-[11px] text-purple shrink-0">nouveau</span>
                  <button onClick={() => removeNewFile(i)} className="text-[var(--ds-text-subtle)] hover:text-[var(--ds-danger)] transition-colors">
                    <IconTrash width={15} height={15} />
                  </button>
                </div>
              ))}
              {form.existingAttachments.length + form.newFiles.length < MAX_ATTACHMENTS && (
                <label className="flex items-center gap-2 cursor-pointer rounded-[10px] border border-dashed border-[var(--ds-border)] px-4 py-2.5 text-sm text-[var(--ds-text-subtle)] hover:border-blue hover:text-blue transition-colors">
                  <IconAttachment width={15} height={15} />
                  Joindre un ou plusieurs documents (max 10 Mo chacun)
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      handleAttachmentFiles(e.target.files)
                      e.target.value = ''
                    }}
                  />
                </label>
              )}
            </div>

            {error && <p className="text-xs text-[var(--ds-danger)]">{error}</p>}

            <div className="flex justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={closeForm} disabled={saving}>Annuler</Button>
              <Button size="sm" leftIcon={<IconSave width={15} height={15} />} isLoading={saving} onClick={handleSave}>
                Sauvegarder
              </Button>
            </div>
          </div>
        )}

        {/* Liste */}
        {loading && templates.length === 0 ? (
          <div className="flex justify-center py-16"><IconLoader width={24} height={24} className="animate-spin text-purple" /></div>
        ) : templates.length === 0 && !editing ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-[var(--ds-border)] py-16 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--ds-surface-sunken)]">
              <IconMail width={22} height={22} className="text-[var(--ds-text-subtle)]" />
            </div>
            <p className="text-sm text-[var(--ds-text-subtle)]">{loaded ? "Aucun modèle pour l'instant" : 'Chargement…'}</p>
            <Button size="sm" variant="secondary" leftIcon={<IconPlus width={15} height={15} />} onClick={openNew}>
              Créer un modèle
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {templates.map((t) => (
              <div
                key={t.id}
                className="group rounded-xl border border-[var(--ds-border)] bg-[var(--ds-surface)] p-5 flex flex-col gap-2 hover:border-purple/20 transition-colors"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-[var(--ds-text)] truncate">{t.name}</p>
                      {t.pedaLevel && (
                        <span className="shrink-0 rounded-full bg-teal-50 px-2 py-0.5 text-[11px] font-semibold text-teal-700">
                          {PEDA_LEVEL_LABELS[t.pedaLevel]}
                        </span>
                      )}
                      {t.kind === 'ab_signature' && (
                        <span className="shrink-0 rounded-full bg-[var(--ds-accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-blue">
                          Signature AB
                        </span>
                      )}
                      {t.kind === 'ab_relance' && (
                        <span className="shrink-0 rounded-full bg-[var(--ds-warning-bg)] px-2 py-0.5 text-[11px] font-semibold text-[var(--ds-warning)]">
                          Relance signature
                        </span>
                      )}
                      {t.kind === 'proposition_candidat' && (
                        <span className="shrink-0 rounded-full bg-purple/10 px-2 py-0.5 text-[11px] font-semibold text-purple">
                          Invitation candidats
                        </span>
                      )}
                      {t.kind === 'interview_invitation' && (
                        <span className="shrink-0 rounded-full bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-600">
                          Invitation entretien
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-[var(--ds-text-subtle)] truncate">{t.subject}</p>
                  </div>
                  <div className="flex gap-1 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={() => openEdit(t)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ds-text-subtle)] hover:bg-[var(--ds-surface-sunken)] hover:text-[var(--ds-text-muted)] transition-colors"
                    >
                      <IconEdit width={15} height={15} />
                    </button>
                    {/* Un modèle système (kind) ne se supprime pas, seulement s'édite. */}
                    {!t.kind && (
                      <button
                        onClick={() => remove(t.id)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--ds-text-subtle)] hover:bg-[var(--ds-danger-bg)] hover:text-[var(--ds-danger)] transition-colors"
                      >
                        <IconTrash width={15} height={15} />
                      </button>
                    )}
                  </div>
                </div>
                <p
                  className="text-xs text-[var(--ds-text-subtle)] line-clamp-2"
                  dangerouslySetInnerHTML={{ __html: cleanHtml(t.body) }}
                />
                {t.attachments.length > 0 && (
                  <span className="flex items-center gap-1.5 text-xs text-[var(--ds-text-subtle)]">
                    <IconAttachment width={12} height={12} />
                    {t.attachments.map((a) => a.filename).join(', ')}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {editing && previewOpen && (
        <div
          className="fixed right-0 top-0 z-50 flex h-full w-full max-w-3xl flex-col border-l border-[var(--ds-border)] bg-[var(--ds-surface)] shadow-2xl"
          role="dialog"
          aria-label="Aperçu du mail"
        >
          <div className="flex items-center justify-between border-b border-[var(--ds-border)] px-4 py-3">
            <p className="text-sm font-semibold text-[var(--ds-text)]">Aperçu du mail</p>
            <button
              type="button"
              onClick={() => setPreviewOpen(false)}
              className="text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)] transition-colors"
            >
              <IconClose width={18} height={18} />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto bg-gray-50 p-4">
            <p className="mb-3 truncate text-sm text-gray-500">
              <span className="font-medium text-gray-700">Objet :</span> {form.subject || '(sans objet)'}
            </p>
            {/* Largeur max 600px centrée : même contrainte que wrapWithTheme() à l'envoi,
                sinon le HTML s'étale sur toute la largeur de la boîte de réception. */}
            <div className="mx-auto max-w-[600px] bg-white shadow-sm">
              <ThemeFrame
                themeColor={themeColor}
                themePastelBg={themePastelBg}
                fallbackBg="#ffffff"
                className="text-sm text-gray-800 [&_*]:max-w-full [&_p]:my-[1em] [&_h2]:my-[0.83em] [&_h3]:my-[1em] [&_ul]:my-[1em] [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-[1em] [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1 [&_hr]:my-[1.5em] [&_hr]:border-gray-300"
              >
                <div
                  dangerouslySetInnerHTML={{
                    __html: cleanHtml(form.body || '<p class="text-gray-400">Le corps du mail apparaîtra ici…</p>'),
                  }}
                />
              </ThemeFrame>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
