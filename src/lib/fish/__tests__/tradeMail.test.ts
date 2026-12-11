import {describe,expect,it} from 'vitest';
import {tradeMailEvents,tradeMailContent} from '../tradeMailEvents';
import {parseTradeRoutes} from '../tradeMailRoutes';
import {tradeRecipients} from '../tradeMailDelivery';
import type {UsdtFollowStatus} from '../usdtFollow';

const input={id:'campaign-a',recordId:'admission',source:{id:'s',symbol:'AAAUSDT',timeMs:10},buyAt:20,detectors:[]};
const job={input,opened:{...input,entryPrice:3,marginUsdt:10,leverage:5}};
const receipt={id:'campaign-a',symbol:'AAAUSDT',state:'tracking',executions:[{actionId:'open',orderId:'b1',side:'BUY',
  fills:[{id:'1',at:22,price:3.1,quantity:2,realized:0,commission:0,commissionAsset:'USDT'}]}]} satisfies UsdtFollowStatus;
describe('trade email routes',()=>{
  it('requires confirmed exchange fills for live mail and leaves simulated mail independent',()=>{
    expect(tradeMailEvents([{input}],{},[receipt]).map(e=>e.route)).toEqual(['liveBuy']);
    expect(tradeMailEvents([job],{},[{...receipt,executions:[{...receipt.executions[0],fills:[]}]}]).map(e=>e.route)).toEqual(['paperBuy']);
    const fills=[...receipt.executions[0].fills,...receipt.executions[0].fills,{...receipt.executions[0].fills[0],id:'2',at:24,price:4,quantity:3}];
    const events=tradeMailEvents([job],{},[{...receipt,executions:[{...receipt.executions[0],fills}]},receipt]);
    expect(events.map(e=>e.route)).toEqual(['paperBuy','liveBuy']);
    expect(tradeMailContent(events[1]).message).toContain('币安订单号　b1');
    expect(events[1].exchange).toMatchObject({at:22,amount:18.2});
    expect(events[1].exchange!.price).toBeCloseTo(3.64);
    expect(tradeMailContent(events[0]).subject).toBe('【买入】模拟 · AAAUSDT · 50.00 USDT');
    const live=tradeMailContent(events[1]);
    expect(live.subject).toBe('【买入】币安实盘 · AAAUSDT · 18.20 USDT');
    expect(live.message).toContain('成交金额　18.20 USDT');
    expect(live.message_html).not.toContain('成交数量');
    expect(tradeMailContent({...events[1],paper:events[0].paper}).message).not.toContain('模拟成交');
  });
  it('routes both mirror reductions independently while keeping full exits on the two sell routes',()=>{
    const tracking={mirrorFills:new Map([['admission',{at:28,price:4,fraction:0.5,gainPct:1,atOpen:false}]])};
    const executions=[{...receipt.executions[0],side:'SELL' as const,actionId:'mirror',orderId:'s2',fills:[{...receipt.executions[0].fills[0],at:29,price:4.2}]}];
    const events=tradeMailEvents([job],tracking,[{...receipt,quantity:1,executions}]);
    expect(events.map(e=>e.route)).toEqual(['paperBuy','paperSell','liveSell']);
    const route={enabledAt:1,recipients:[{email:'sells@example.com',since:1}]};
    const routes=parseTradeRoutes(JSON.stringify({liveSell:route,paperSell:route}));
    const mirrorRoute={enabledAt:28,recipients:[{email:'mirror@example.com',since:28},{email:'added-later@example.com',since:30}]};
    const configured={...routes,mirrorReduction:mirrorRoute};
    for (const notice of events.slice(1)) {
      expect(notice.mirrorReduction).toBe(true);
      expect(tradeRecipients(notice,routes)).toEqual([]);
      expect(tradeRecipients(notice,{...routes,mirrorReductionsSince:25})).toEqual(['sells@example.com']);
      expect(tradeRecipients(notice,{...routes,mirrorReductionsSince:30})).toEqual([]);
      expect(tradeRecipients(notice,{mirrorReduction:mirrorRoute})).toEqual(['mirror@example.com']);
      expect(tradeRecipients(notice,configured)).toEqual(['mirror@example.com']);
      expect(tradeRecipients(notice,{...configured,mirrorReductionsSince:1,mirrorReduction:{...mirrorRoute,enabledAt:0}})).toEqual([]);
      expect(tradeRecipients(notice,{...configured,mirrorReduction:{...mirrorRoute,enabledAt:30}})).toEqual([]);
      expect(tradeRecipients({...notice,mirrorReduction:undefined},configured)).toEqual(['mirror@example.com']);
    }
    const full=tradeMailEvents([job],{mirrorFills:new Map([['admission',{at:28,price:4,fraction:1,gainPct:1,atOpen:false}]])},[{...receipt,state:'closed',quantity:0,executions}]);
    for (const notice of full.slice(1)) {
      expect(notice.fullExit).toBe(true);
      expect(tradeRecipients(notice,routes)).toEqual(['sells@example.com']);
      expect(tradeRecipients(notice,configured)).toEqual(['sells@example.com']);
    }
    const mail=tradeMailContent(events[2]);
    expect(mail.subject).toBe('【卖出】币安实盘 · AAAUSDT · 8.40 USDT');
    expect(tradeMailContent(events[1]).subject).toBe('【卖出】模拟 · AAAUSDT · 33.33333333 USDT');
    expect(mail.message).toContain('卖出理由　镜像止盈');
    expect(mail.message).toContain('部分减仓，待整场结算');
    expect(mail.message_html).toContain('<table');
    expect(mail.message.split('\n')[0]).toBe(mail.subject);
    expect(mail.message_html).not.toContain('！！！');
    expect(mail.message_html).not.toMatch(/<pre>|模拟成交/);
    const settled=tradeMailContent({...events[2],sellReason:'F < K',fullExit:true,payoffPercent:-75});
    expect(settled.message).toContain('战役盈亏比 b　-0.75');
    expect(settled.message_html).toContain('F &lt; K');
  });
  it('combines out-of-order native fill fragments per real order without a paper position',()=>{
    const opening=receipt.executions[0];
    const first={...opening.fills[0],id:'20',at:30,price:2,quantity:3};
    const second={...first,id:'21',at:31,price:3,quantity:4};
    const order={actionId:'binance:20',orderId:'native-sell',side:'SELL' as const,fills:[second]};
    const latest={...receipt,state:'closed' as const,quantity:0,executions:[opening,order]};
    const fragment={...opening,actionId:'binance:21',orderId:order.orderId,side:'SELL' as const,fills:[first,second]};
    const row={...latest,executions:[fragment,order,opening]};
    const output=tradeMailEvents([],{},[row,latest]);
    expect(output.map(e=>e.route)).toEqual(['liveBuy','liveSell']);
    expect(output[1]).toMatchObject({id:JSON.stringify([receipt.id,order.orderId,'SELL']),at:30,fillId:'20',
      fullExit:true,exchange:{amount:18,price:18/7}});
    expect(tradeMailEvents([],{},[latest,row])).toEqual(output);
    const unlinked={...opening,actionId:'binance:20',orderId:'unrelated-acquisition'};
    expect(tradeMailEvents([],{},[{...row,executions:[unlinked]}])).toEqual([]);
  });
  it('confirms a native exit in the old ignored state only when a known entry balances the sold quantity',()=>{
    const opening=receipt.executions[0];
    const native={...opening,side:'SELL' as const,orderId:'stop',actionId:'binance:50',
      fills:[{...opening.fills[0],id:'50',at:45}]};
    const ignored={...receipt,state:'ignored' as const,quantity:0,executions:[opening,native]};
    const sell=(s:UsdtFollowStatus)=>tradeMailEvents([],{},[s]).find(n=>n.route==='liveSell');
    expect(sell(ignored)?.fullExit).toBe(true);
    expect(sell({...ignored,executions:[native]})?.fullExit).toBeUndefined();
    expect(sell({...ignored,executions:[opening,{...native,fills:[{...native.fills[0],quantity:1}]}]})?.fullExit).toBeUndefined();
    expect(sell({...ignored,quantity:1})?.fullExit).toBe(false);
  });
  it('keeps a real mirror sale behind the existing preference even without a simulated fill',()=>{
    const partial={...receipt,quantity:1,executions:[{...receipt.executions[0],orderId:'mirror-order',actionId:'mirror:1',side:'SELL' as const}]};
    const [notice]=tradeMailEvents([],{},[partial]);
    expect(notice).toMatchObject({mirrorReduction:true,fullExit:false,sellReason:'镜像止盈'});
    const routes=parseTradeRoutes(JSON.stringify({liveSell:{enabledAt:1,recipients:[{email:'ops@example.test',since:1}]}}));
    expect(tradeRecipients(notice,routes)).toEqual([]);
    expect(tradeRecipients(notice,{...routes,mirrorReductionsSince:20})).toEqual(['ops@example.test']);
  });

  it('alerts once per campaign for a delayed full exit and a verified same-side balance',()=>{
    const tracking={mirrorFills:new Map([['admission',{at:28,price:4,fraction:1,gainPct:1,atOpen:false}]])};
    const snapshot={observedAt:60_028,positions:[{symbol:'AAAUSDT',direction:'long' as const,positionSide:'LONG' as const,
      quantity:'0.7',entryPrice:'3',markPrice:'4',unrealizedPnl:'0',updatedAt:30}]};
    const events=(s=receipt as UsdtFollowStatus,view=snapshot)=>tradeMailEvents([job],tracking,[s],view).filter(n=>n.route==='unexpected');
    expect(events(receipt,{...snapshot,observedAt:60_027})).toEqual([]);
    expect(events(receipt,{...snapshot,positions:[]})).toEqual([]);
    expect(events({...receipt,withheldExitAt:28})).toEqual([]);
    expect(events({...receipt,id:'other'})).toEqual([]);
    const [notice]=events();
    const mail=tradeMailContent(notice);
    expect(mail.message.split('\n').slice(0,2)).toEqual(['⚠️⚠️⚠️',mail.subject]);
    expect(mail.message).toContain('0.7');
    const body=new DOMParser().parseFromString(mail.message_html,'text/html').body.firstElementChild!;
    expect(body.firstElementChild?.textContent).toBe('！！！');
    expect(body.querySelector('p')?.style.color).toBe('rgb(234, 179, 8)');
    expect(body.firstElementChild?.nextElementSibling?.textContent).toBe(mail.subject);
    expect(events(receipt,{...snapshot,observedAt:65_000})[0].id).toBe(notice.id);
    expect(tradeMailEvents([],{},[{...receipt,state:'closed',unexpectedExit:notice.unexpectedExit}]).filter(n=>n.route==='unexpected')).toEqual([notice]);
    expect(tradeRecipients(notice,{liveSell:{enabledAt:10,recipients:[{email:'sell@example.com',since:10}]}})).toEqual([]);
    expect(tradeRecipients(notice,{unexpected:{enabledAt:10,recipients:[{email:'alert@example.com',since:10}]}})).toEqual(['alert@example.com']);
  });
  it('times a followed live exit from the Binance entry instead of the paper entry (MORPHOUSDT 2026-12-07)',()=>{
    const min=60_000, buyAt=100*min, exitAt=buyAt+60*min;
    const paper={input:{...input,buyAt},opened:{...input,buyAt,entryPrice:3,marginUsdt:10,leverage:5}};
    const tracking={alerts:new Map([['admission',{at:exitAt}]])} as never;
    const opened={...receipt,followMonitorTemplateId:'t',quantity:0.7,executions:[{...receipt.executions[0],
      fills:[{...receipt.executions[0].fills[0],at:buyAt+2*min+44_000}]}]} satisfies UsdtFollowStatus;
    const view=(observedAt:number)=>({observedAt,positions:[{symbol:'AAAUSDT',direction:'long' as const,positionSide:'LONG' as const,
      quantity:'0.7',entryPrice:'3',markPrice:'4',unrealizedPnl:'0',updatedAt:30}]});
    const alarms=(s:UsdtFollowStatus,observedAt:number)=>tradeMailEvents([paper],tracking,[s],view(observedAt),undefined,observedAt).filter(n=>n.route==='unexpected');
    // Live monitor starts at the next minute after the 2m44s entry delay, so its timed exit lands ~3 minutes later.
    expect(alarms(opened,exitAt+3*min)).toEqual([]);
    const executor={...opened,unexpectedExit:{exitAt,observedAt:exitAt+min,quantity:'0.7'}};
    expect(alarms(executor,exitAt+3*min)).toEqual([]);
    expect(alarms({...executor,state:'closed',quantity:0},exitAt+10*min)).toEqual([]);
    expect(alarms(opened,exitAt+5*min)).toMatchObject([{at:exitAt+5*min}]);
    expect(alarms(executor,exitAt+5*min)).toMatchObject([{at:exitAt+5*min,unexpectedExit:{exitAt}}]);
  });
  it('isolates recipient lists and excludes events predating enablement or subscription',()=>{
    const routes=parseTradeRoutes(JSON.stringify({paperBuy:{enabledAt:18,recipients:[{email:'A@site.com',since:15},{email:'late@site.com',since:21}]},
      liveBuy:{enabledAt:21,recipients:[{email:'private@site.com',since:21}]},paperSell:{enabledAt:0,recipients:[{email:'other@site.com',since:10}]}}));
    const [paper,live]=tradeMailEvents([job],{},[receipt]);
    expect(tradeRecipients(paper,routes)).toEqual(['a@site.com']);
    expect(tradeRecipients(live,routes)).toEqual(['private@site.com']);
    expect(tradeRecipients({...paper,route:'paperSell'},routes)).toEqual([]);
    expect(tradeRecipients({...live,at:20},routes)).toEqual([]);
  });
});
