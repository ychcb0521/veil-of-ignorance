import { expect, it } from 'vitest';
import { freezeInstantMargin, sizeInstantEntry, INSTANT_PRIOR_NET_V1, INSTANT_MIRROR_WIN_V2,
  INSTANT_POSITIVE_NET_V3, INSTANT_REPORT_FLAT_V4, INSTANT_SETTLED_MIRROR_V5 } from '../instantPositionSettings';
import { liveEntryConfirmationValidFor, liveEntryDeadline, legacyLiveEntryVersion, liveEntryOpen, LIVE_ENTRY_V2,
  LIVE_ENTRY_V3, LIVE_ENTRY_V4, LIVE_ENTRY_V5 } from '../usdtLiveEntry';
import { cooldownActive, type CooldownPeriod } from '../instantCooldown';
import { markSeatFull, nextSeatCapture, type SeatBook } from '../instantSeat';
import { decideThreeStageV6 } from '../preEntryThreeStageScan';
import { createEntryEvidenceWriter, recordEntryEvidence, recordEntryRestart, type EntryExclusionProcess } from '../preEntryExclusionProcess';
import { preEntryCheckpointDelta } from '../preEntryCheckpoint';
import { preEntrySignal, mergePreEntryLibraries, emptyPreEntryLibrary, type PreEntryRecord } from '../preEntryMonitor';
import { preEntryAccountBlob } from '../preEntryMonitorStore';
import { preEntryV2AccountBlob } from '../preEntryMonitorV2Store';
import { preEntryV3AccountBlob } from '../preEntryMonitorV3Store';
import { preEntryV4AccountBlob } from '../preEntryMonitorV4Store';
import { preEntryV5AccountBlob } from '../preEntryMonitorV5Store';

function generator(seed: number) {
  return (bound: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed * bound / 2 ** 32);
  };
}

it('0c683ede bd9b2833 2b6a968c 7078543c 313e4947: frozen margins preserve the book, rule and true outcome on retries', () => {
  const rules = [INSTANT_PRIOR_NET_V1, INSTANT_MIRROR_WIN_V2, INSTANT_POSITIVE_NET_V3,
    INSTANT_REPORT_FLAT_V4, INSTANT_SETTLED_MIRROR_V5] as const;
  for (const version of rules) for (const book of ['live','paper'] as const) {
    const settings = {version:1 as const, availableUsdt:400, marginPct:5, leverage:20,
      adaptiveMargin:{version, winPct:6, lossPct:0.5}};
    for (const net of [undefined, -1e6, -0.01, 0, 0.01, 1e6]) {
      for (const mirrored of [false,true]) {
        const mirror = mirrored ? {at:1,campaignId:'x',...(book==='live'?{orderId:'a',fillId:'b'}:{})} : undefined;
        const freeze = () => freezeInstantMargin(settings, net, mirror, book);
        if (mirrored && !(version===rules[1] || version===rules[4] && net!==undefined)) {
          expect(freeze).toThrow(); continue;
        }
        const value = freeze();
        const expected = version===rules[1] && mirrored ? 6
          : net===undefined || net===0 && (version===rules[0] || version===rules[1]) ? 5
          : net>0 && (version!==rules[4] || mirrored) ? 6 : 0.5;
        expect(value.marginPct).toBe(expected);
        expect(value.marginDecision?.previousNetUsdt).toBe(net);
        expect(freezeInstantMargin(value, -999)).toBe(value);
        expect(() => sizeInstantEntry({...value,marginPct:2})).toThrow();
        if (mirrored) expect(() => sizeInstantEntry({...value,marginDecision:{...value.marginDecision!,
          book:book==='paper'?'live':'paper'}})).toThrow();
      }
      if (version===rules[3] && net!==undefined)
        expect(freezeInstantMargin(settings,net,undefined,book,'holding-static-drawdown').marginPct).toBe(0.5);
    }
  }
});

it('a3a16b89 9b0e2bc5 631a3d2f e86598ec: all five confirmation and order windows include their exact deadline', () => {
  const versions = [undefined,LIVE_ENTRY_V2,LIVE_ENTRY_V3,LIVE_ENTRY_V4,LIVE_ENTRY_V5] as const;
  const random = generator(930);
  versions.forEach((entryWindow,i) => {
    const limit = [120,1800,300,1800,300][i]*1000;
    for (const delay of [-1,0,1,limit-1,limit,limit+1,...Array.from({length:60},()=>random(limit))]) {
      const capturedAt = 1700000000000 + random(1000000), confirmedAt = capturedAt + delay;
      const entry = {capturedAt, confirmedAt, entryVersion:legacyLiveEntryVersion(entryWindow),
        entryWindow:entryWindow===LIVE_ENTRY_V2 ? undefined : entryWindow};
      expect(liveEntryConfirmationValidFor(capturedAt,confirmedAt,entryWindow)).toBe(delay>=0 && delay<=limit);
      if (delay<0 || delay>limit) continue;
      const deadline = [capturedAt+120000,confirmedAt+120000,capturedAt+300000,
        Math.min(confirmedAt+300000,capturedAt+1800000),capturedAt+300000][i];
      expect(liveEntryDeadline(entry)).toBe(deadline);
      for (const dt of [-1,0,1]) expect(liveEntryOpen(entry,deadline+dt)).toBe(dt<=0);
    }
  });
});

it('623d07b3: cooldown is half-open even with an earlier manual release', () => {
  for (let release=-1;release<=33;release++) {
    const p = {closedAt:10, expiresAt:40, releasedAt:release<0?undefined:10+release} as CooldownPeriod;
    for(let at=9;at<43;at++) expect(cooldownActive(p,at)).toBe(at>=10 && at<Math.min(40,p.releasedAt??40));
  }
});

it('41f3663d: redeliveries are idempotent and paper and live retries only consume their own receipt', () => {
  const signal = {id:'a',symbol:'AUSDT',timeMs:1,timeLabel:'',fallbackZone:'',instantCapture:{page:'p',at:10}};
  for (const first of ['live','paper'] as SeatBook[]) for(let attempt=0;attempt<40;attempt++) {
    const other = first==='live'?'paper':'live', source={...signal,seatAttempt:attempt};
    const list=markSeatFull([source],source,first);
    expect(markSeatFull(list,source,first)).toBe(list);
    const next=nextSeatCapture(list,signal)!;
    expect(next.seatAttempt).toBe(attempt+1);
    expect(next.seatBooks).toEqual([first]);
    const late=markSeatFull(list,source,other);
    expect(nextSeatCapture([...late,next],signal)?.seatBooks).toEqual([other]);
    expect(nextSeatCapture([next,...late],signal)?.seatBooks).toEqual([other]);
  }
});

it('85b1948f 48e1f4cf 8c251b15: published observations survive later updates, interruptions and restarts', () => {
  const random=generator(1151);
  for(let trial=0;trial<32;trial++) {
    let p:EntryExclusionProcess={version:1,startedAt:60000,entries:[]}, ref=p;
    const writer=createEntryEvidenceWriter(), saved:[EntryExclusionProcess,string][]=[];
    for(let i=1;i<=80;i++) {
      const state=()=>({status:(['pass','pending','blocked'] as const)[random(3)],reason:'rule'+random(3)+'：'+i});
      const at=i*60000,e=decideThreeStageV6(at,state(),state(),{});
      if(random(13)===0) {
        p=recordEntryRestart(p,at,i,9000000); ref=recordEntryRestart(ref,at,i,9000000);
      }
      p=writer.append(p,e,[]); ref=recordEntryEvidence(ref,e);
      if(random(9)===0) {writer.release();saved.push([p,JSON.stringify(p)]);}
    }
    expect(p).toStrictEqual(ref);
    for (const [snapshot,bytes] of saved) expect(JSON.stringify(snapshot)).toBe(bytes);
  }
});

it('99a3ffb0 48e1f4cf 4ea12645: display-only changes never hide a changed cursor or resend unmodified records', () => {
  const random=generator(565);
  for(let n=1;n<=60;n++) {
    const records=Array.from({length:n},(_,i)=>({id:String(i),cursor:i} as PreEntryRecord));
    const before={...emptyPreEntryLibrary(),records};
    const after={...before,records:records.map(r=>({...r,tableClearedAt:n,cursor:r.cursor+random(2)})).reverse()};
    expect(preEntryCheckpointDelta(before,after,true).records).toEqual(after.records.filter(r=>r.cursor!==Number(r.id)));
    expect(preEntryCheckpointDelta(before,after).records).toEqual(after.records);
  }
});

it('547ca185 4ea12645: legacy account stores keep their own names and v1 weight rules', () => {
  [preEntryAccountBlob,preEntryV2AccountBlob,preEntryV3AccountBlob,preEntryV4AccountBlob,preEntryV5AccountBlob]
    .forEach((blob,i)=>{
      expect(blob.name).toBe('pre-entry-monitor-v'+(i+1));
      for(let n=0;n<20;n++) {
        const library=emptyPreEntryLibrary();
        library.records.length=n;
        library.rounds.length=19-n;
        expect(blob.weight(library)).toBe(19);
        library.settings={updatedAt:1,plans:[],hours:1};
        expect(blob.weight(library)).toBe(i===0?19:20);
      }
    });
});

it('eeb93230 85b1948f: only matched records with a finite positive entry time become signals', () => {
  const source={id:'q',symbol:'ABC',timeMs:10, timeLabel:'',fallbackZone:''};
  for(const status of ['queued','scanning','unmatched','warming','paused','error','matched']) {
    for(const matchedAt of [undefined,0,-1,NaN,Infinity,1,60000]) {
      const record={id:'r',roundId:'x',status,matchedAt,sample:{source}} as PreEntryRecord;
      const signal=preEntrySignal(record);
      if(status==='matched' && Number.isFinite(matchedAt) && matchedAt>0)
        expect(signal).toMatchObject({timeMs:matchedAt,preEntryMonitor:{sourceId:'q',matchedAt}});
      else expect(signal).toBeNull();
    }
  }
});

it('4ea12645: display clears converge, whereas equal-time settings remain intentionally right-biased', () => {
  for(let at=1;at<=40;at++) {
    const a={...emptyPreEntryLibrary(),settings:{updatedAt:at,hours:1,plans:[]},tableClears:{x:at}};
    const b={...a,settings:{...a.settings,hours:2},tableClears:{x:41-at}};
    const ab=mergePreEntryLibraries(a,b),ba=mergePreEntryLibraries(b,a);
    expect(ab.tableClears).toEqual(ba.tableClears);
    expect(ab.tableClears.x).toBe(Math.max(at,41-at));
    expect([ab.settings.hours,ba.settings.hours]).toEqual([2,1]);
  }
});
