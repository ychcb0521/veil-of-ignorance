import {useId, type ReactNode} from 'react';
import {SlidersHorizontal, Wallet, ShieldCheck} from 'lucide-react';

const sections = {
  basic: {title:'基础设置', icon:SlidersHorizontal},
  position: {title:'仓位管理', icon:Wallet},
  fire: {title:'消防通道', icon:ShieldCheck},
};

export function CookingSection({kind,children}:{kind:keyof typeof sections;children:ReactNode}) {
  const id = useId();
  const {title,icon:Icon} = sections[kind];
  return <section className={`cook-module cook-module--${kind}`} aria-labelledby={id}>
    <h3 id={id} className="cook-title"><Icon aria-hidden size={17} strokeWidth={2}/>{title}</h3>
    <div className="cook-content">{children}</div>
  </section>;
}
