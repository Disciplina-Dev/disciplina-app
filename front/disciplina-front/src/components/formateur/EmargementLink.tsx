import { IconExternalLink, IconSignature } from '@/components/ui/icons'

/**
 * Accès direct à la feuille d'émargement d'une séance depuis l'espace
 * formateur. Le lien est recalculé par le backend à chaque lecture : il reste
 * donc valable même si l'e-mail d'invitation a été perdu ou si la séance a été
 * déplacée. Après le délai de régularisation, la page s'ouvre en lecture seule.
 */
export default function EmargementLink({
  url,
  label = 'Ouvrir l’émargement',
  className = '',
}: {
  url: string
  label?: string
  className?: string
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className={[
        'inline-flex h-9 items-center justify-center gap-2 rounded-full bg-[var(--ds-surface)] px-3.5 text-[13px] font-semibold text-[var(--ds-text)] ring-1 ring-[var(--ds-border)] shadow-[var(--shadow-xs)] transition-colors hover:bg-[var(--ds-surface-sunken)]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ds-accent)]',
        className,
      ].join(' ')}
    >
      <IconSignature width={15} height={15} className="shrink-0 text-[var(--ds-accent)]" />
      <span>{label}</span>
      <IconExternalLink width={13} height={13} className="shrink-0 text-[var(--ds-text-subtle)]" />
    </a>
  )
}
