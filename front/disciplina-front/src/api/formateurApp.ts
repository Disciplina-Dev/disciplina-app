import { apiFetch, apiJson } from '@/api/httpClient'
import type {
  FormateurAvailability,
  FormateurAvailabilityInput,
  FormateurCalendar,
  FormateurDashboard,
  FormateurDocument,
  FormateurDocuments,
} from '@/types/formateur'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

/**
 * Espace formateur. Le backend résout la fiche à partir de la session : aucun
 * identifiant n'est transmis par le client, un formateur ne peut donc pas
 * demander les données d'un autre intervenant.
 */
export async function fetchFormateurDashboard(): Promise<FormateurDashboard> {
  return apiJson<FormateurDashboard>('/api/formateur/me')
}

/** Séances et indisponibilités de la fenêtre (bornes incluses, `YYYY-MM-DD`). */
export async function fetchFormateurCalendar(from: string, to: string): Promise<FormateurCalendar> {
  const params = new URLSearchParams({ from, to })
  return apiJson<FormateurCalendar>(`/api/formateur/calendar?${params.toString()}`)
}

export async function fetchFormateurUnavailabilities(): Promise<FormateurAvailability[]> {
  const body = await apiJson<{ unavailabilities: FormateurAvailability[] }>('/api/formateur/availability')
  return body.unavailabilities
}

export async function createFormateurUnavailability(
  input: FormateurAvailabilityInput,
): Promise<FormateurAvailability> {
  const body = await apiJson<{ unavailability: FormateurAvailability }>('/api/formateur/availability', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(input),
  })
  return body.unavailability
}

export async function deleteFormateurUnavailability(id: string): Promise<void> {
  const response = await apiFetch(`/api/formateur/availability/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(typeof body?.error === 'string' ? body.error : 'Suppression impossible')
  }
}

// ── Mes documents ────────────────────────────────────────────────────────

/** Liste des documents et état du quota (nombre, volume, taille max par fichier). */
export async function fetchFormateurDocuments(): Promise<FormateurDocuments> {
  return apiJson<FormateurDocuments>('/api/formateur/documents')
}

export async function uploadFormateurDocument(file: File): Promise<FormateurDocument> {
  const form = new FormData()
  form.append('file', file)
  const body = await apiJson<{ document: FormateurDocument }>('/api/formateur/documents', {
    method: 'POST',
    body: form,
  })
  return body.document
}

/**
 * Téléchargement proxifié : le backend est la seule porte vers le Drive du
 * compte Peda (aucun lien partagé). Le fichier est récupéré puis rendu au
 * navigateur sous son nom d'origine.
 */
export async function downloadFormateurDocument(doc: FormateurDocument): Promise<void> {
  const response = await apiFetch(`/api/formateur/documents/${encodeURIComponent(doc.id)}/download`)
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(typeof body?.error === 'string' ? body.error : 'Téléchargement impossible')
  }

  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = window.document.createElement('a')
  link.href = url
  link.download = doc.name
  window.document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

export async function deleteFormateurDocument(id: string): Promise<void> {
  const response = await apiFetch(`/api/formateur/documents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({}))
    throw new Error(typeof body?.error === 'string' ? body.error : 'Suppression impossible')
  }
}
