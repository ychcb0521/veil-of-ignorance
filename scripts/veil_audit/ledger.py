import csv,sys
from decimal import Decimal as D
from pathlib import Path
def read(p):
 with p.open(encoding='utf-8-sig',newline='') as f:
  r=csv.DictReader(f)
  if not r.fieldnames or len(set(r.fieldnames))!=len(r.fieldnames):raise ValueError(p)
  return list(r)
def check(ok,why):
 if not ok:raise ValueError(why)
def audit(path):
 summary=read(path/'对照统计.csv')
 groups=[r for r in summary if r['组']=='0']
 files={p.name[:-6]:p for p in path.glob('*逐笔.csv')}
 check(files and len(files)==len(groups) and set(files)=={r['方案'] for r in groups},'方案集合或汇总重复')
 for g in groups:
  k=g['方案']; rows=read(files[k]); n=len(rows)
  check(n>0 and n==int(g['笔']) and len({r['序号'] for r in rows})==n,k+' 笔数或重复序号')
  total=D(0)
  for r in rows:
   tag=k+' #'+r['序号']
   check(r['序号'].strip() and r['币'].strip() and r['入场'] and r['入场']<=r['退出'],tag+' 标识/顺序')
   gross,fee,fund,net,risk,R=map(lambda c:D(r[c]),'毛额 手续费 资金费 净额 保证金 实际R'.split())
   check(all(x.is_finite() for x in (gross,fee,fund,net,risk,R)) and risk>0,tag+' 数值')
   check(abs(gross-fee+fund-net)<=D('.000002'),tag+' 净额')
   check(abs(net-risk*R)<=D('.00000051')*(1+abs(R)+risk),tag+' 实际R')
   total+=R
  check(abs(total-D(g['总R']))<=D('.0000005')*(n+1),k+' 总R')
  for c in '盈平亏':
   check(sum(r['结论']==c for r in rows)==int(g[c]),k+c)
  check(sum(int(g[c]) for c in '盈平亏')==n,k+' 分类')
  print(k,n,total)
if __name__=='__main__':audit(Path(sys.argv[1]))
