/**
 * 【用户要求】2026-12-12 正式模板：模板库里置顶、标「正式」、中文名、参数摘要分组对齐；
 * 复制入口放在源模板「版本」展开区，收起时其他模板的显示保持原样。
 */
import { useEffect, useState } from 'react';
import { BadgeCheck } from 'lucide-react';
import type { QualityGroup } from '@/lib/fish/quality';
import { qualityPlanTemplateSummaryParts, type QualityPlanTemplate } from '@/lib/fish/qualityPlanTemplates';
import { qualityTemplateFileSha256, qualityTemplatePlanSha256 } from '@/lib/fish/qualityFormalTemplate';

type Template = QualityPlanTemplate & { plan: QualityGroup };
const beijing = (t: number) => new Date(t + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
const short = (sha?: string) => sha ? `${sha.slice(0, 8)}…${sha.slice(-5)}` : '计算中…';

function useSha(template: QualityPlanTemplate, kind: 'file' | 'plan') {
  const [sha, setSha] = useState<string>();
  useEffect(() => {
    let live = true; setSha(undefined);
    void (kind === 'file' ? qualityTemplateFileSha256(template) : qualityTemplatePlanSha256(template)).then(v => { if (live) setSha(v); }).catch(() => undefined);
    return () => { live = false; };
  }, [template, kind]);
  return sha;
}

export function FormalTemplateBadge() {
  return <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-primary px-1.5 py-px text-[9.5px] font-medium text-primary-foreground" data-testid="formal-template-badge"><BadgeCheck aria-hidden className="h-2.5 w-2.5"/>正式</span>;
}

/** 正式模板一行的正文：名称、编号、分组摘要、复制来源。 */
export function FormalTemplateBody({ template, autoName, fallbackSummary }: { template: Template; autoName?: string; fallbackSummary: string }) {
  const parts = qualityPlanTemplateSummaryParts(template.plan);
  const source = template.copiedFrom;
  return <div className="min-w-0 space-y-1" data-testid="formal-template-body">
    <div className="flex min-w-0 items-center gap-1.5"><FormalTemplateBadge/><p className="truncate text-[12px] font-semibold">{template.name}</p>
      {autoName && autoName !== template.name && <span className="shrink-0 text-[9.5px] text-muted-foreground tabular-nums">编号 {autoName}</span>}</div>
    {parts ? <dl className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-[10px]">
      {parts.map(p => <div key={p.label} className="contents"><dt className="text-muted-foreground">{p.label}</dt><dd className="truncate tabular-nums" title={p.value}>{p.value}</dd></div>)}
    </dl> : <p className="truncate text-[10px] text-muted-foreground" title={fallbackSummary}>{fallbackSummary}</p>}
    <p className="text-[9.5px] text-muted-foreground/80 tabular-nums">{source ? `复制自 ${source.displayName ?? source.name} · ` : ''}{beijing(template.savedAt)}</p>
  </div>;
}

/** 源模板「版本」展开区里的复制入口：先显示源模板导出文件指纹，确认名称后才写入。 */
export function FormalTemplateCopy({ source, defaultName, copy, disabled }: { source: Template; defaultName: string; disabled?: boolean;
  copy: (sourceId: string, name: string, sourceFileSha256?: string) => Promise<QualityPlanTemplate | void> | QualityPlanTemplate | void }) {
  const [open, setOpen] = useState(false), [name, setName] = useState(defaultName), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [done, setDone] = useState<QualityPlanTemplate>();
  const fileSha = useSha(source, 'file'), planSha = useSha(source, 'plan');
  if (!open) return <button type="button" disabled={disabled} onClick={() => { setOpen(true); setName(defaultName); setError(''); setDone(undefined); }}
    className="rounded border border-primary/30 px-2 py-0.5 text-[10.5px] text-primary hover:bg-primary/10 disabled:opacity-40">复制为正式模板</button>;
  const submit = async () => {
    setBusy(true); setError('');
    try { const made = await copy(source.id, name, fileSha); setDone(made || undefined); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '复制失败'); }
    finally { setBusy(false); }
  };
  return <div className="space-y-1.5 rounded border border-primary/25 bg-primary/[0.04] p-2 text-[10.5px]" data-testid="formal-template-copy">
    <p className="font-medium">复制为正式模板</p>
    <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 tabular-nums">
      <dt className="text-muted-foreground">源模板</dt><dd className="truncate">{source.name}</dd>
      <dt className="text-muted-foreground">导出文件指纹</dt><dd className="break-all font-mono text-[9.5px]" data-testid="formal-source-file-sha" title={fileSha}>{fileSha ?? '计算中…'}</dd>
      <dt className="text-muted-foreground">方案正文指纹</dt><dd className="font-mono text-[9.5px]" title={planSha}>{short(planSha)}</dd>
    </dl>
    <p className="text-muted-foreground">方案正文逐字复制（冻结版本、参数、公式不变），原模板不改动。</p>
    {done ? <FormalCopyDone template={done} sourcePlanSha={planSha}/> : <>
      <label className="flex items-center gap-2">名称<input aria-label="正式模板名称" className="h-7 min-w-0 flex-1 rounded-md border border-transparent bg-muted/50 px-2 outline-none focus-visible:border-ring/60" value={name} onChange={e => { setName(e.target.value); setError(''); }}/></label>
      <div className="flex justify-end gap-1.5">
        <button type="button" className="rounded px-2 py-0.5 text-muted-foreground hover:bg-muted" onClick={() => setOpen(false)}>取消</button>
        <button type="button" disabled={busy || !fileSha || disabled} onClick={() => void submit()} className="rounded bg-primary px-2 py-0.5 text-primary-foreground disabled:opacity-40">{busy ? '正在复制…' : '确认复制'}</button>
      </div>
    </>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>;
}

function FormalCopyDone({ template, sourcePlanSha }: { template: QualityPlanTemplate; sourcePlanSha?: string }) {
  const copySha = useSha(template, 'plan');
  const same = copySha && sourcePlanSha ? copySha === sourcePlanSha : undefined;
  return <p role="status" className={same === false ? 'text-destructive' : 'text-primary'}>
    已复制为正式模板「{template.name}」，已在新版模板库置顶。方案正文指纹 {short(copySha)}{same === undefined ? '' : same ? ' · 与源模板一致' : ' · 与源模板不一致，请勿使用并回报'}
  </p>;
}
