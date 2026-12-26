"""Checkpointed, read-only audit. Individual results are bound to data and code."""
from inspect_export import groups,inspect_group,veto,read,check,Path
import hashlib,json,os,time,sys,contextlib,re
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def digest(obj):return hashlib.sha256(json.dumps(obj,sort_keys=True).encode()).hexdigest()
def write(p,obj):
    p.parent.mkdir(parents=True,exist_ok=True)
    tmp=p.with_suffix('.tmp')
    with tmp.open('w',encoding='utf8') as h:
        json.dump(obj,h,ensure_ascii=False,indent=2);h.flush();os.fsync(h.fileno())
    tmp.replace(p)
def load(p):
    try:return json.loads(p.read_text(encoding='utf-8-sig'))
    except (FileNotFoundError,ValueError):return None
def fingerprint(p):
    files=sorted(p.glob('*.csv'))
    check(files and all(f.resolve().parent==p.resolve() for f in files),'invalid source')
    return {f.name:sha(f) for f in files}
def version():
    return digest([sha(f) for f in sorted(Path(__file__).parent.glob('*.py'))])
@contextlib.contextmanager
def lock(p):
    with p.open('a+b') as h:
        h.seek(0)
        if os.name=='nt':
            import msvcrt
            msvcrt.locking(h.fileno(),msvcrt.LK_NBLCK,1)
        else:
            import fcntl
            fcntl.flock(h,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield
def run(p,d,interrupt=0):
    d.mkdir(parents=True,exist_ok=True)
    with lock(d/'lock'):
        status=d/'status.json'
        old=load(status) or {}
        state=dict(state='RUNNING',source=str(p),started=time.time(),prior=old.get('state'),reused=0,computed=0,live=False)
        write(status,state)
        try:
            manifest=fingerprint(p)
            token=digest([manifest,version()])
            state['fingerprint']=token
            folder=d/token
            write(folder/'manifest.json',manifest)
            items=list(groups(p));check(items and len({t[0] for t in items})==len(items),'missing/duplicate group')
            records={}
            for i,t in enumerate(items,1):
                k=t[0]; cp=folder/(str(i)+'.json')
                val=load(cp)
                if isinstance(val,dict) and isinstance(val.get('result'),dict) and val.get('seal')==digest([token,k,val['result']]):
                    state['reused']+=1
                else:
                    result=inspect_group(t)
                    val=dict(result=result,seal=digest([token,k,result]))
                    write(cp,val);state['computed']+=1
                records[k]=val['result']
                if i==interrupt:os._exit(73)
            n=veto(p)
            risk=p/'保证金超额.csv'
            warnings=dict(margin_rows=len(read(risk)) if risk.exists() else None,same_time=sum(r['same_time'] for r in records.values()),negative_available=[k for k,v in records.items() if v['margin_warning']])
            check(fingerprint(p)==manifest and token==digest([manifest,version()]),'input changed during audit')
            report=dict(fingerprint=token,groups=records,veto_events=n,warnings=warnings,scope='offline accounting only',live=False)
            dest=folder/'report.json'
            write(dest,report)
            check(load(dest)==report,'readback')
            state.update(state='CHECKED_OFFLINE',report=str(dest),report_sha=sha(dest),rows=sum(v['rows'] for v in records.values()),finished=time.time())
        except Exception as exc:
            state.update(state='BLOCKED',error=str(exc),finished=time.time())
            write(status,state);raise
        write(status,state)
        return state
if __name__=='__main__':print(run(Path(sys.argv[1]),Path(sys.argv[2])))
