import { useState, useEffect } from 'react'
import { IconAttachment, IconClose, IconSend, IconTrash } from '@/components/ui/icons'
import Button from './Button'
import RichTextEditor from './RichTextEditor'
import { useMailTemplatesStore, type MailTemplatesScope, type MailAttachment } from '@/store/mailTemplatesStore'
import { apiJson } from '@/api/httpClient'

interface MailModalProps {
  defaultTo?: string
  candidateName?: string
  scope?: MailTemplatesScope
  /** 'send' envoie directement, 'draft' crée un brouillon Gmail */
  mode?: 'send' | 'draft'
  /** Modèle appliqué à l'ouverture (objet, corps, pièce jointe) */
  defaultTemplateId?: string
  defaultSubject?: string
  defaultBody?: string
  defaultAttachments?: MailAttachment[]
  /** Si fourni, remplace l'envoi via /api/email : le parent gère l'envoi (ex. relance). */
  onCustomSend?: (mail: { to: string; subject: string; body: string; attachments: MailAttachment[] }) => Promise<void>
  /** Libellé du bouton d'envoi (par défaut selon `mode`). */
  sendLabel?: string
  /** Message affiché après succès (par défaut selon `mode`). */
  successLabel?: string
  onClose: () => void
  onSent?: () => void
}

const inputClass =
  'w-full rounded-[10px] border border-[var(--ds-border)] bg-[var(--ds-surface)] px-4 py-2.5 text-sm text-[var(--ds-text)] placeholder:text-[var(--ds-text-subtle)] outline-none focus:border-blue transition-colors'

export default function MailModal({ defaultTo = '', candidateName, scope = 'rh', mode = 'send', defaultTemplateId, defaultSubject, defaultBody, defaultAttachments, onCustomSend, sendLabel, successLabel, onClose, onSent }: MailModalProps) {
  const { templates, signatureImage, load, resolveAttachments } = useMailTemplatesStore(scope)

  useEffect(() => { load() }, [load])

  const sigHtml = signatureImage
    ? `<br/><img src="${signatureImage}" alt="signature" style="width:100%;max-width:480px;height:auto"/>`
    : ''

  const defaultTemplate = defaultTemplateId ? templates.find((t) => t.id === defaultTemplateId) : undefined

  const [to, setTo] = useState(defaultTo)
  const [subject, setSubject] = useState(defaultSubject ?? defaultTemplate?.subject ?? '')
  const [body, setBody] = useState(defaultBody ?? (defaultTemplate ? `${defaultTemplate.body}${sigHtml}` : sigHtml))

  // La signature se charge en async (Drive) : dès qu'elle arrive, on l'ajoute au corps
  // si elle n'y est pas déjà — couvre aussi le cas d'un corps par défaut (ex. relance).
  useEffect(() => {
    if (!sigHtml) return
    setBody((prev) => (prev.includes('alt="signature"') ? prev : `${prev}${sigHtml}`))
  }, [sigHtml])
  const [attachments, setAttachments] = useState<MailAttachment[]>(defaultAttachments ?? [])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)

  // Récupère les PJ du modèle appliqué par défaut (contenu stocké/zippé sur Drive).
  useEffect(() => {
    if (!defaultAttachments && defaultTemplate?.attachments.length) {
      resolveAttachments(defaultTemplate.id)
        .then((atts) => setAttachments((prev) => [...prev, ...atts]))
        .catch(() => setError('Échec du chargement des pièces jointes du modèle.'))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function applyTemplate(id: string) {
    if (!id) return
    const t = templates.find((t) => t.id === id)
    if (!t) return
    setSubject(t.subject)
    setBody(`${t.body}${sigHtml}`)
    if (t.attachments.length) {
      try {
        const atts = await resolveAttachments(t.id)
        setAttachments((prev) => [...prev, ...atts])
      } catch {
        setError('Échec du chargement des pièces jointes du modèle.')
      }
    }
  }

  function handleFile(file: File | undefined) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      const base64 = (reader.result as string).split(',')[1]
      setAttachments((prev) => [...prev, { filename: file.name, contentType: file.type || 'application/octet-stream', content: base64 }])
    }
    reader.readAsDataURL(file)
  }

  function removeAttachment(index: number) {
    setAttachments((prev) => prev.filter((_, i) => i !== index))
  }

  async function handleSend() {
    if (!to || !subject || !body) {
      setError('Veuillez remplir tous les champs.')
      return
    }
    setSending(true)
    setError(null)

    try {
      if (onCustomSend) {
        await onCustomSend({ to, subject, body, attachments })
      } else {
        const endpoint = mode === 'draft' ? '/api/email/draft' : '/api/email/send'
        await apiJson(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to, subject, body, attachments: attachments.length ? attachments : undefined }),
        })
      }
      setSent(true)
      onSent?.()
    } catch (err: any) {
      setError(err.message)
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-2xl max-h-[90vh] rounded-2xl bg-[var(--ds-surface)] shadow-xl flex flex-col">

        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--ds-border)] shrink-0">
          <h2 className="text-base font-semibold text-[var(--ds-text)]">
            {candidateName ? `Mail à ${candidateName}` : 'Nouveau message'}
          </h2>
          <button onClick={onClose} className="text-[var(--ds-text-subtle)] hover:text-[var(--ds-text-muted)] transition-colors">
            <IconClose width={20} height={20} />
          </button>
        </div>

        {sent ? (
          <div className="flex flex-col items-center justify-center gap-3 py-16 px-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--ds-success-bg)]">
              <IconSend width={22} height={22} className="text-[var(--ds-success)]" />
            </div>
            <p className="font-medium text-[var(--ds-text)]">
              {successLabel ?? (mode === 'draft' ? 'Brouillon créé dans Gmail' : 'Mail envoyé avec succès')}
            </p>
            <Button variant="secondary" size="sm" onClick={onClose}>Fermer</Button>
          </div>
        ) : (
          <div className="overflow-y-auto flex flex-col gap-4 px-6 py-5">

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-[var(--ds-text-muted)]">À</label>
              <input type="email" value={to} onChange={(e) => setTo(e.target.value)}
                placeholder="destinataire@email.com" className={inputClass} />
            </div>

            {templates.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-medium text-[var(--ds-text-muted)]">Utiliser un modèle</label>
                <select defaultValue="" onChange={(e) => applyTemplate(e.target.value)} className={inputClass}>
                  <option value="">— Choisir un modèle —</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-[var(--ds-text-muted)]">Objet</label>
              <input type="text" value={subject} onChange={(e) => setSubject(e.target.value)}
                placeholder="Objet du mail" className={inputClass} />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-[var(--ds-text-muted)]">Message</label>
              <RichTextEditor value={body} onChange={setBody} minHeight="240px" />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-sm font-medium text-[var(--ds-text-muted)]">Pièces jointes</label>
              {attachments.map((a, i) => (
                <div key={`${a.filename}-${i}`} className="flex items-center gap-2 rounded-[10px] border border-[var(--ds-border)] px-4 py-2.5">
                  <IconAttachment width={15} height={15} className="text-[var(--ds-text-subtle)] shrink-0" />
                  <span className="text-sm text-[var(--ds-text-muted)] flex-1 truncate">{a.filename}</span>
                  <button onClick={() => removeAttachment(i)} className="text-[var(--ds-text-subtle)] hover:text-[var(--ds-danger)] transition-colors">
                    <IconTrash width={15} height={15} />
                  </button>
                </div>
              ))}
              <label className="flex items-center gap-2 cursor-pointer rounded-[10px] border border-dashed border-[var(--ds-border)] px-4 py-2.5 text-sm text-[var(--ds-text-subtle)] hover:border-blue hover:text-blue transition-colors">
                <IconAttachment width={15} height={15} />
                Joindre un document
                <input type="file" className="hidden" onChange={(e) => handleFile(e.target.files?.[0])} />
              </label>
            </div>

            {error && <p className="text-xs text-[var(--ds-danger)]">{error}</p>}

            <div className="flex justify-end gap-2 pt-1 pb-1">
              <Button variant="secondary" size="sm" onClick={onClose}>Annuler</Button>
              <Button size="sm" leftIcon={<IconSend width={15} height={15} />} isLoading={sending} onClick={handleSend}>
                {sendLabel ?? (mode === 'draft' ? 'Créer le brouillon' : 'Envoyer')}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
