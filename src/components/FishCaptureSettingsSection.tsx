import { ChevronRight } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';

type Props = {
  title: string;
  hint?: string;
  onToggle?: ComponentProps<'details'>['onToggle'];
  children: ReactNode;
};

export function FishCaptureSettingsSection({ title, hint, onToggle, children }: Props) {
  return <details className="fish-capture-settings__surface group/capture min-w-0 rounded-md border border-border/60 p-3" onToggle={onToggle}>
    <summary className="grid cursor-pointer list-none grid-cols-[0.75rem_minmax(0,1fr)_auto] items-center gap-x-1.5 text-[12px] font-medium [&::-webkit-details-marker]:hidden">
      <ChevronRight aria-hidden="true" className="h-3 w-3 text-muted-foreground group-open/capture:rotate-90"/>
      {title}
      {hint && <span className="text-right text-[10.5px] font-normal tabular-nums text-muted-foreground">{hint}</span>}
    </summary>
    {children}
  </details>;
}
