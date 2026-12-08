import { apiFetch, apiJson } from '@/api/httpClient'
import type {
  FormateurAvailability,
  FormateurAvailabilityInput,
  FormateurCalendar,
  FormateurDashboard,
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
