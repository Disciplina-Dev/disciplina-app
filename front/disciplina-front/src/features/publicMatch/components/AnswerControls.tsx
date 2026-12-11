import { IconCalendar, IconClose, IconSignature, IconTraining } from '@/components/ui/icons'
import type { IconComponent } from '@/components/ui/icons'
import type { ProposedAnswer } from '@/api/match'

const OPTIONS: { value: ProposedAnswer; label: string; icon: IconComponent; activeClass: string }[] = [
  { value: 'INTERVIEW', label: 'Proposer un entretien', icon: IconCalendar, activeClass: 'border-success bg-success text-white' },
  { value: 'IMMERSION', label: 'Proposer une immersion', icon: IconTraining, activeClass: 'border-purple bg-purple text-white' },
  { value: 'CONTRACT', label: 'Proposer un contrat', icon: IconSignature, activeClass: 'border-blue bg-blue text-white' },
  { value: 'REFUSED', label: 'Refuser', icon: IconClose, activeClass: 'border-danger bg-danger text-white' },
]

export default function AnswerControls({
  value,
  onChange,
}: {
  value: ProposedAnswer | null
  onChange: (answer: ProposedAnswer) => void
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {OPTIONS.map(({ value: option, label, icon: Icon, activeClass }) => {
        const active = value === option
        return (
          <button
            key={option}
            onClick={() => onChange(option)}
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[13px] font-bold transition-colors ${
              active ? activeClass : 'border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:border-purple'
            }`}
          >
            <Icon width={15} height={15} /> {label}
          </button>
        )
      })}
    </div>
  )
}
