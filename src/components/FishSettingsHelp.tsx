import type {KeyboardEvent,ReactNode} from 'react';
import {CircleHelp} from 'lucide-react';
import {Popover,PopoverContent,PopoverTrigger} from './ui/popover';
import {useSettingsImageCapture} from './SettingsImageExport';
import {fishInfoTrigger} from './FishSection';

/** A focusable span keeps help available even when its enclosing fieldset is locked. */
export function FishSettingsHelp({label,children}:{label:string;children:ReactNode}){
 const capture=useSettingsImageCapture();
 const keyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
   if (event.key !== 'Enter' && event.key !== ' ') return;
   event.preventDefault();
   if (!event.repeat) event.currentTarget.click();
 };
 return <>
  <span hidden data-settings-image-include="" data-settings-image-shared-help="">{capture&&<><h5>{label}</h5>{children}</>}</span>
  <Popover><PopoverTrigger asChild><span role="button" tabIndex={0} aria-label={label} title={label} onKeyDown={keyDown}
   className={fishInfoTrigger + ' cursor-pointer focus-visible:text-foreground'}>
   <CircleHelp aria-hidden strokeWidth={1.4} className="h-3.5 w-3.5"/>
  </span></PopoverTrigger><PopoverContent align="start" collisionPadding={12} aria-label={label}
   className="max-h-[min(75dvh,var(--radix-popover-content-available-height))] w-80 max-w-[calc(100vw-1.5rem)] space-y-2 overflow-y-auto overscroll-contain p-4 text-xs leading-relaxed">{children}</PopoverContent></Popover>
 </>;
}
