export interface ReplayTotals {
  initial:number; equity:number; drawdown:number; winRate:number; totalR:number; trimmedR:number;
  closed:number; avgWin:number; avgLoss:number; ratio:number; fee:number; funding:number;
  adds:number; reductions:number; minFree:number; negativeMinutes:number; peak:number;
  winMonths:number; lossMonths:number;
}

const fmt=(n:number)=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const pct=(n:number)=>fmt(n*100)+'%';
const signed=(n:number)=>(n>0?'+':'')+fmt(n);
export function ReplaySummary({value:v,count}:{value:ReplayTotals;count:number}){
  const net=v.equity-v.initial;
  const main=[
    ['期末权益 U',fmt(v.equity)],['净盈亏 U',signed(net)],['总收益率',pct(net/v.initial)],
    ['最大账户回撤',pct(v.drawdown)],['实际总 R',fmt(v.totalR)],['去前三 R',fmt(v.trimmedR)],['胜率',pct(v.winRate)]
  ];
  const more=[
    ['初始权益 U',fmt(v.initial)],['已平 / 未平',v.closed+' / '+(count-v.closed)],['加仓 / 减仓',v.adds+' / '+v.reductions],
    ['平均盈利 R',fmt(v.avgWin)],['平均亏损 R',fmt(v.avgLoss)],['盈亏比',fmt(v.ratio)],
    ['手续费 U',fmt(v.fee)],['资金费净额 U',signed(v.funding)],['最低可用 U',fmt(v.minFree)],
    ['负可用分钟',v.negativeMinutes],['峰值并发',v.peak],['盈利 / 亏损月份',v.winMonths+' / '+v.lossMonths]
  ];
  return <section aria-label="模拟总结果" className="rounded-md border bg-background p-3 text-xs tabular-nums">
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7">
      {main.map(([label,value],i)=><div key={label}>
        <dt className="text-muted-foreground">{label}</dt>
        <dd className={'mt-1 text-sm font-semibold '+(i===3?'text-red-600 dark:text-red-400':i===1||i===2?net>0?'text-emerald-700 dark:text-emerald-400':net<0?'text-red-600 dark:text-red-400':'':'')}>{value}</dd>
      </div>)}
    </dl>
    <details className="mt-2 border-t pt-2">
      <summary className="cursor-pointer font-medium text-primary">交易、费用与资金明细</summary>
      <dl className="my-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {more.map(([label,value])=><div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 font-medium">{value}</dd></div>)}
      </dl>
      <p className="text-muted-foreground">权益包含未平仓估值、手续费和资金费。胜率与 R 只统计已平战役，去前三 R 扣除盈利最高的三场。盈亏月份按北京时间统计，含截止当月。</p>
    </details>
  </section>;
}
