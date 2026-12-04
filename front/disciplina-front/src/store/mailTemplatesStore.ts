import { create } from 'zustand'
import * as api from '@/api/mailTemplates'

// Pièce jointe prête à l'envoi (contenu base64) — utilisée par MailModal.
export interface MailAttachment {
  filename: string
  contentType: string
  content: string // base64 (sans préfixe data URL)
}

export type MailTemplate = api.MailTemplate
export type MailTemplatesScope = api.MailTemplatesScope
export type MailTemplateInput = api.MailTemplateInput

interface MailTemplatesStore {
  scope: MailTemplatesScope
  templates: MailTemplate[]
  signatureImage: string // data URL résolue depuis Drive
  loading: boolean
  loaded: boolean
  error: string | null
  load: (force?: boolean) => Promise<void>
  add: (data: MailTemplateInput, files?: File[]) => Promise<void>
  update: (id: string, data: MailTemplateInput, files?: File[], removedAttachmentIds?: string[]) => Promise<void>
  remove: (id: string) => Promise<void>
  setSignature: (file: File) => Promise<void>
  removeSignature: () => Promise<void>
  resolveAttachments: (id: string) => Promise<MailAttachment[]>
}

function createMailTemplatesStore(scope: MailTemplatesScope) {
  return create<MailTemplatesStore>()((set, get) => ({
    scope,
    templates: [],
    signatureImage: '',
    loading: false,
    loaded: false,
    error: null,

    load: async (force = false) => {
      if (get().loading || (get().loaded && !force)) return
      set({ loading: true, error: null })
      try {
        const [templates, signatureImage] = await Promise.all([
          api.fetchTemplates(scope),
          api.fetchSignature(scope).catch(() => ''), // signature optionnelle (Drive peut échouer)
        ])
        set({ templates, signatureImage, loaded: true })
      } catch (e: any) {
        set({ error: e.message ?? 'Erreur de chargement' })
      } finally {
        set({ loading: false })
      }
    },

    add: async (data, files) => {
      let tpl = await api.createTemplate(scope, data)
      if (files?.length) tpl = await api.uploadTemplateAttachments(tpl.id, files)
      set((s) => ({ templates: [...s.templates, tpl] }))
    },

    update: async (id, data, files, removedAttachmentIds) => {
      let tpl = await api.updateTemplate(id, data)
      for (const attachmentId of removedAttachmentIds ?? []) {
        tpl = await api.deleteTemplateAttachment(id, attachmentId)
      }
      if (files?.length) tpl = await api.uploadTemplateAttachments(id, files)
      set((s) => ({ templates: s.templates.map((t) => (t.id === id ? tpl : t)) }))
    },

    remove: async (id) => {
      await api.deleteTemplate(id)
      set((s) => ({ templates: s.templates.filter((t) => t.id !== id) }))
    },

    setSignature: async (file) => {
      const signatureImage = await api.uploadSignature(scope, file)
      set({ signatureImage })
    },

    removeSignature: async () => {
      await api.deleteSignature(scope)
      set({ signatureImage: '' })
    },

    resolveAttachments: async (id) => api.resolveTemplateAttachments(id),
  }))
}

export const useRhMailTemplatesStore = createMailTemplatesStore('rh')
export const useCommercialMailTemplatesStore = createMailTemplatesStore('commercial')
export const usePedaMailTemplatesStore = createMailTemplatesStore('peda')

export function useMailTemplatesStore(scope: MailTemplatesScope) {
  // Les trois stores sont lus inconditionnellement (règle des hooks) ; seul le
  // résultat rendu dépend du scope.
  const commercial = useCommercialMailTemplatesStore()
  const peda = usePedaMailTemplatesStore()
  const rh = useRhMailTemplatesStore()
  if (scope === 'commercial') return commercial
  if (scope === 'peda') return peda
  return rh
}
