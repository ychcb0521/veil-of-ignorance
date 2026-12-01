import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const BATCH_SIZE = 10;

type CardWindowProps<T> = {
  rows: readonly T[];
  first: boolean;
  renderCard: (row: T) => ReactNode;
};

function CardBatch<T>({ rows, first, renderCard }: CardWindowProps<T>) {
  const container = useRef<HTMLDivElement>(null);
  const measuredHeight = useRef(0);
  const [visible, setVisible] = useState(first || typeof IntersectionObserver === 'undefined');

  useLayoutEffect(() => {
    const node = container.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      if (!entry.isIntersecting && node.childElementCount > 0) {
        // Preserve the actual height, including expanded cards, while scrolled away.
        measuredHeight.current = node.getBoundingClientRect().height;
      }
      setVisible(entry.isIntersecting || node.contains(document.activeElement));
    }, { rootMargin: '800px 0px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={container} className="flow-root mb-3.5 last:mb-0"
      style={visible ? undefined : { height: measuredHeight.current || rows.length * (window.innerWidth < 640 ? 400 : 124) }}>
      {visible && rows.map(renderCard)}
    </div>
  );
}

// Keep section headers in the document so their native sticky and collapse behavior survives scrolling.
export function CampaignCardWindow<T extends { campaign: { id: string } }>({ rows, first, renderCard }: CardWindowProps<T>) {
  const batches = [];
  for (let start = 0; start < rows.length; start += BATCH_SIZE) {
    batches.push(<CardBatch key={rows[start].campaign.id} rows={rows.slice(start, start + BATCH_SIZE)}
      first={first && start === 0} renderCard={renderCard} />);
  }
  return <>{batches}</>;
}
