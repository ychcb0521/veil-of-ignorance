import { Eye, EyeOff } from 'lucide-react';

export function FishDetailsToggle({ label, expanded, onToggle, className = '' }: {
  label: string; expanded: boolean; onToggle: () => void; className?: string;
}) {
  const Icon = expanded ? Eye : EyeOff;
  return <button type="button" aria-label={label+' 详细参数'} aria-expanded={expanded}
    title={(expanded ? '收起' : '展开')+label+'的详细参数'} onClick={onToggle}
    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 hover:bg-muted hover:text-primary focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary aria-expanded:text-primary ${className}`}>
    <Icon aria-hidden className="h-3.5 w-3.5" />
  </button>;
}
