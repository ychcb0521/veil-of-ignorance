"""Read-only export audit. No trading APIs or executable job payloads."""
from ledger import read,check,audit,D,Path
from collections import defaultdict
from datetime import datetime as dt
import re,sys
def stamp(s):return dt.strptime(s,'%Y-%m-%d %H:%M:%S')
def key(r):return r['币'],r['入场']
def groups(p):
    if (p/'对照统计.csv').exists():
        audit(p)
        for f in sorted(p.glob('*逐笔.csv')):
            k=f.name[:-6]
            yield k,f,p/(k+'资金费.csv'),p/(k+'加仓明细.csv'),None
    else:
        expected=set()
        for f in sorted(p.glob('??汇总.csv')):
            for g in read(f):
                k=f.name[:2]+'D'+g['阈值']
                check(re.fullmatch(r'\d\dD(base|\d+)',k),k)
                expected.add(k+'.csv')
                yield k,p/(k+'.csv'),p/(k+'fees.csv'),p/(k+'adds.csv'),g
        check(expected=={f.name for f in p.glob('??D*.csv') if re.fullmatch(r'\d\dD(base|\d+)\.csv',f.name)},'unlisted trades')
def inspect_group(t):
    k,f,fee,add,g=t
    rows=read(f)
    keys={key(r) for r in rows}
    check(len(keys)==len(rows)>0,k+' duplicate or empty')
    fees=defaultdict(list); adds=defaultdict(list); seen=set()
    for r in read(fee):
        x=key(r); u=x,r['结算毫秒']
        check(x in keys and u not in seen,str(u))
        seen.add(u); fees[x].append(D(r['资金费']))
    if add.exists():
        for r in read(add):
            check(key(r) in keys,'orphan add')
            adds[key(r)].append((int(r['轮次']),stamp(r['加仓时刻'])))
    same=0; R=[]; total=D(0)
    for r in rows:
        x=key(r); tag=k+str(x)
        s,b,e=map(stamp,[r['信号'],r['入场'],r['退出']])
        check(s<=b<e,tag+' time')
        same+=s==b
        a=sorted(adds[x]); n=int(r['加仓'])
        check(n==len(a) and 0<=n<=4,tag+' adds')
        prev=b
        for i,(j,v) in enumerate(a,1):
            check(i==j and prev<v<e,tag+' order')
            prev=v
        gross,cost,fund,net,risk,m=map(lambda c:D(r[c]),'毛额 手续费 资金费 净额 保证金 实际R'.split())
        check(all(z.is_finite() for z in (gross,cost,fund,net,risk,m,*fees[x])) and risk>0,tag)
        check(abs(sum(fees[x])-fund)<=D('.00000051')*(1+len(fees[x])),tag+' funding')
        check(abs(gross-cost+fund-net)<=D('.000002'),tag+' cash')
        check(abs(net-risk*m)<=D('.00000051')*(1+abs(m)+risk),tag+' R')
        total+=net
        if r['结论']!='未平':R.append(m)
    if g:
        for label in ('盈','亏'):
            if label in g:check(sum(r['结论']==label for r in rows)==int(g[label]),k+label)
        check(len(R)==int(g['平仓']) and len(rows)==int(g['开仓']) and abs(sum(R)-D(g['R']))<D('.000001'),k+' summary')
        check(abs(total+1000-D(g['权益']))<D('.00001'),k+' equity')
        check(sum(map(len,adds.values()))==int(g['加仓']),k+' add total')
        for c in ['手续费','资金费']:
            check(abs(sum(D(r[c]) for r in rows)-D(g[c]))<D('.00001'),k+c)
    return dict(rows=len(rows),open_positions=len(rows)-len(R),same_time=same,funding=len(seen),adds=sum(map(len,adds.values())),R=str(sum(R)),exclude10=str(sum(sorted(R)[:-10])),net=str(total),margin_warning=g and D(g['最低可用'])<0)
def veto(p):
    if not (p/'审核明细.csv').exists():return None
    cnt=defaultdict(int); seen=set(); ok=set()
    for r in read(p/'审核明细.csv'):
        x=key(r); u=x,r['时间']
        check(u not in seen and cnt[x]<3,str(u))
        seen.add(u)
        if r['否决原因']:cnt[x]+=1
        else:ok.add(u)
        check(cnt[x]==int(r['累计否决']) and r['终止加仓']==str(cnt[x]>=3),str(u))
    check(ok=={(key(r),r['加仓时刻']) for r in read(p/'急拉1.5加仓明细.csv')},'veto match')
    return len(seen)
if __name__=='__main__':
    p=Path(sys.argv[1])
    items=list(groups(p));check(items,'unsupported')
    for t in items:print(t[0],inspect_group(t)['rows'])
    print('veto',veto(p))
