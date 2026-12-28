import { CircleAlert, CircleCheck, CircleMinus, Clock3, LoaderCircle } from 'lucide-react';

const icons = {
  success: CircleCheck,
  warning: CircleAlert,
  neutral: CircleMinus,
  scheduled: Clock3,
  progress: LoaderCircle,
};

export function StudioStatus({ label, tone }: { label: string; tone: keyof typeof icons }) {
  const Icon = icons[tone];
  return (
    <span className="studio-status" data-tone={tone}>
      <Icon size={14} aria-hidden="true" />
      {label}
    </span>
  );
}
