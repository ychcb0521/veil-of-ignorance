import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Ellipsis } from 'lucide-react';
import { Popover, PopoverTrigger } from './ui/popover';
import { FishPopoverContent } from './FishPopoverContent';

/** Background reports share one line. Longer messages expand outside the scrolling workspace. */
export function FishStatusLine({ label, children, details }: { label: string; children: ReactNode; details?: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const box = frame.current!, line = content.current!;
    const measure = () => setOverflow(line.offsetWidth > box.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(line);
    return () => observer.disconnect();
  }, []);
  return <div className="fish-status-line" ref={frame}>
    <div className="min-w-0 overflow-hidden">
      <div className="fish-status-items" ref={content}>{children}</div>
    </div>
    {(overflow || !!details) && <Popover>
      <PopoverTrigger asChild>
        <button type="button" aria-label={label} title={label} className="shrink-0 rounded px-1 py-1 hover:bg-muted">
          <Ellipsis aria-hidden className="size-4"/>
        </button>
      </PopoverTrigger>
      <FishPopoverContent aria-label={label} align="end" className="fish-status-detail w-96 space-y-1 break-words p-3 text-xs">
        {children}
        {details}
      </FishPopoverContent>
    </Popover>}
  </div>;
}
