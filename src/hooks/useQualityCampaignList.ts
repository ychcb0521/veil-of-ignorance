import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildCampaignCardData, type CampaignCardData } from '@/lib/campaignListCache';
import { listLocalInstantCampaignData, listQualityCampaignData } from '@/lib/fish/qualityCampaigns';
import { instantCampaignMode, qualityCampaignTrashKey, type CampaignSection, type InstantCampaignMode } from '@/lib/campaignSections';
import { loadQualityCampaignTrash, readQualityCampaignTrash, subscribeQualityCampaignTrash, type QualityCampaignTrash } from '@/lib/fish/qualityCampaignTrash';

import { buildUsdtLiveCampaignData } from '@/lib/fish/usdtLiveCampaignProjection';
import { subscribeInstantCampaigns } from '@/lib/fish/instantCampaignStore';

function mergeInstantCampaignCards(current: CampaignCardData[], incoming: CampaignCardData[], partial = false) {
  const byId = new Map(current.filter(row => partial || row.campaign.closed_at || row.campaign.comparison?.liveUsdt)
    .map(row => [row.campaign.id, row]));
  for (const row of incoming) {
    const previous = byId.get(row.campaign.id);
    if (previous?.campaign.closed_at && (!row.campaign.closed_at || (
      row.campaign.comparison?.instant?.settlementPending && !previous.campaign.comparison?.instant?.settlementPending
    ))) continue;
    const live = row.campaign.comparison?.liveUsdt;
    const previousLive = previous?.campaign.comparison?.liveUsdt;
    if (live && previousLive && live.fills.length < previousLive.fills.length) continue;
    const priorRisk = previous?.campaign.comparison?.liveEntryRiskPct;
    if (live?.followId && live.followId === previousLive?.followId && priorRisk !== undefined && row.campaign.comparison?.liveEntryRiskPct === undefined) {
      const enriched = buildUsdtLiveCampaignData(row.campaign.user_id, live, priorRisk);
      byId.set(row.campaign.id, { ...row, ...buildCampaignCardData(enriched) });
    } else {
      byId.set(row.campaign.id, row);
    }
  }
  return [...byId.values()];
}

export function useQualityCampaignList(owner: string | undefined, section: CampaignSection, binView = false, mode: InstantCampaignMode = 'live') {
  const [snapshot, setSnapshot] = useState({ owner, section, rows: [] as CampaignCardData[], complete: false, error: null as string | null, selectedSellKey: undefined as string | undefined, buyFilterLabel: '' });
  const [trash, setTrash] = useState<{ owner?: string; section?: CampaignSection; marks?: QualityCampaignTrash; error?: string }>({});
  const [revision, setRevision] = useState(0);
  const retry = useCallback(() => setRevision(v => v + 1), []);
  useEffect(() => {
    if (!owner || section === 'personal') return;
    let active = true;
    let revision = 0;
    const refresh = (synchronize = false) => {
      const current = ++revision;
      const read = synchronize ? loadQualityCampaignTrash : readQualityCampaignTrash;
      void read(owner, section).then(
        marks => { if (active && current === revision) setTrash({ owner, section, marks }); },
        error => {
          if (active && current === revision) {
            setTrash(previous => ({
              owner, section,
              marks: previous.owner === owner && previous.section === section ? previous.marks : undefined,
              error: error instanceof Error ? error.message : String(error),
            }));
          }
        },
      );
    };
    const onChange = () => refresh();
    const unsubscribe = subscribeQualityCampaignTrash(owner, onChange);
    if (section === 'instant') {
      void readQualityCampaignTrash(owner, section).then(marks => {
        if (active) setTrash(previous => previous.owner === owner && previous.section === section && previous.marks ? previous : { owner, section, marks });
      }).catch(() => undefined);
    }
    refresh(true);
    window.addEventListener('focus', onChange);
    return () => { active = false; unsubscribe(); window.removeEventListener('focus', onChange); };
  }, [owner, section, revision]);
  useEffect(() => {
    if (!owner || section === 'personal') return;
    let active = true, generation = 0, inFlight = false, queued = false;
    let localInFlight = false, localQueued = false;
    const controller=new AbortController();
    let observedRepair: { id: string; state: string } | undefined;
    type Detail = Awaited<ReturnType<typeof listLocalInstantCampaignData>>[number];
    const projected = new WeakMap<Detail, CampaignCardData>();
    const cards = (rows: Detail[]) => rows.map(row => {
      const previous = projected.get(row);
      if (previous) return previous;
      const card = { ...buildCampaignCardData(row), peakPriceChangePct: row.campaign.comparison?.instant ? row.campaign.comparison.holdingMetrics?.peakPct : row.campaign.peak_unrealized_pnl };
      projected.set(row, card);
      return card;
    });
    const appendInstantPage = (incoming: CampaignCardData[]) => {
      if (!incoming.length) return;
      setSnapshot(previous => {
        const same = previous.owner === owner && previous.section === section;
        return {owner, section, rows: mergeInstantCampaignCards(same ? previous.rows : [], incoming, true),
          complete: same && previous.complete, error: same ? previous.error : null, selectedSellKey: undefined, buyFilterLabel: ''};
      });
    };
    let localTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleLocal = () => {
      if (localInFlight) { localQueued = true; return; }
      if (localTimer === undefined) localTimer = setTimeout(() => {
        localTimer = undefined;
        if (active) void showLocal();
      }, 150);
    };
    const showLocal = async () => {
      localInFlight = true;
      try {
        const data = await listLocalInstantCampaignData(owner, page => {
          if (active && !localQueued) appendInstantPage(cards(page));
        }, controller.signal);
        if (!active || localQueued) return;
        const rows = cards(data);
        setSnapshot(previous => {
          const sameSection = previous.owner === owner && previous.section === section;
          return { owner, section, rows: mergeInstantCampaignCards(sameSection ? previous.rows : [], rows), complete: sameSection && previous.complete,
            error: sameSection ? previous.error : null, selectedSellKey: undefined, buyFilterLabel: '' };
        });
      } catch { /* The cloud read can still succeed when browser storage is unavailable. */ }
      finally {
        localInFlight = false;
        if (active && localQueued) { localQueued = false; scheduleLocal(); }
      }
    };
    const load = async () => {
      if (!active) return;
      const epoch = ++generation;
      if (inFlight) { queued = true; return; }
      inFlight = true;
      try {
        const showWorking: NonNullable<Parameters<typeof listQualityCampaignData>[3]> = data => {
          if (!active || epoch !== generation || !data.rows.length) return;
          const incoming = cards(data.rows);
          if (section === 'instant') {
            appendInstantPage(incoming);
            return;
          }
          setSnapshot(previous => {
            const sameSection = previous.owner === owner && previous.section === section;
            const rows = new Map((sameSection ? previous.rows : []).map(row => [row.campaign.id, row]));
            for (const row of incoming) rows.set(row.campaign.id, row);
            return { owner, section, rows: [...rows.values()], complete: sameSection && previous.complete,
              error: sameSection ? previous.error : null, selectedSellKey: data.selectedSellKey, buyFilterLabel: data.buyFilterLabel };
          });
        };
        const data = await listQualityCampaignData(owner, section, controller.signal, showWorking);
        if (active && epoch === generation) observedRepair = data.repair;
        if (active && epoch === generation) {
          const rows = cards(data.rows);
          setSnapshot(previous => ({
            owner, section,
            rows: section === 'instant' && previous.owner === owner && previous.section === section
              ? mergeInstantCampaignCards(previous.rows, rows) : rows,
            complete: true, error: data.warning ?? null, selectedSellKey: data.selectedSellKey, buyFilterLabel: data.buyFilterLabel,
          }));
        }
      } catch (error) { if (active && epoch === generation) setSnapshot(previous => ({ ...(previous.owner === owner && previous.section === section ? previous : { owner, section, rows: [], selectedSellKey: undefined, buyFilterLabel: '' }), complete: true, error: error instanceof Error ? error.message : String(error) })); }
      finally {
        inFlight = false;
        if (active && queued) { queued = false; void load(); }
      }
    };
    // The first checkpoint removes unverified rows. Keep that list stable while the
    // child progress control advances; rebuild all cards once on pause/completion.
    const saved = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.owner !== owner) return;
      if (detail.repair?.state === 'running' && observedRepair?.id === detail.repair.id && observedRepair.state === 'running') return;
      // Mark the checkpoint before its async read finishes, so subsequent running saves are coalesced too.
      if (detail.repair) observedRepair = detail.repair;
      void load();
    };
    const unsubscribe = section === 'instant' ? subscribeInstantCampaigns(owner, scheduleLocal) : undefined;
    if (section === 'instant') void showLocal();
    if (section === 'quality') window.addEventListener('fish-quality-saved', saved);
    void load();
    window.addEventListener('focus', load);
    if (section === 'instant') window.addEventListener('online', load);
    return () => { active = false; controller.abort(); clearTimeout(localTimer); unsubscribe?.(); window.removeEventListener('fish-quality-saved', saved); window.removeEventListener('focus', load); window.removeEventListener('online', load); };
  }, [owner, section, revision]);
  const visible = snapshot.owner === owner && snapshot.section === section;
  const trashVisible = trash.owner === owner && trash.section === section;
  const marks = trashVisible ? trash.marks : undefined;
  const trashError = trashVisible ? trash.error : undefined;
  const partition = useMemo(() => {
    const active: CampaignCardData[] = [], deleted: CampaignCardData[] = [];
    if (visible && marks) for (const row of snapshot.rows) {
      if (section === 'instant' && instantCampaignMode(row.campaign) !== mode) continue;
      const mark = marks[qualityCampaignTrashKey(row.campaign.id)];
      if (mark?.state === 'purged') continue;
      if (mark?.state === 'deleted') {
        deleted.push({ ...row, campaign: { ...row.campaign, deleted_at: new Date(mark.at).toISOString() } });
      } else active.push(row);
    }
    deleted.sort((a, b) => b.campaign.deleted_at!.localeCompare(a.campaign.deleted_at!));
    return { active, deleted, deletedCampaigns: deleted.map(row => row.campaign) };
  }, [visible, snapshot.rows, marks, section, mode]);
  const rows = binView ? partition.deleted : partition.active;
  const setRows = useCallback((next: CampaignCardData[] | ((prev: CampaignCardData[]) => CampaignCardData[])) => setSnapshot(s => ({ ...s, rows: typeof next === 'function' ? next(s.rows) : next })), []);
  return { rows, setRows, deletedCampaigns: partition.deletedCampaigns, complete: visible && snapshot.complete && !!marks, refreshing: false, loaded: rows.length, total: rows.length,
    cached: false, error: trashError ?? (visible ? snapshot.error : null), failedCount: 0, retry, beginMutation: () => () => undefined, selectedSellKey: visible ? snapshot.selectedSellKey : undefined, buyFilterLabel: visible ? snapshot.buyFilterLabel : '' };
}
