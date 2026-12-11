import {afterEach,expect,it,vi} from 'vitest';
import {deliverTradeNotices} from '../tradeMailDelivery';
const state=vi.hoisted(()=>({store:new Map(),owner:'one',send:vi.fn(),mirror:false}));
vi.mock('../fishPreferencesDb',()=>({
  updateFishPreference:async(k:string,fn:Function)=>{const next=fn(state.store.get(k));state.store.set(k,next);return next;},
  readFishPreferenceEntries:async(prefix:string,keep:Function)=>[...state.store].filter(([k,v])=>k.startsWith(prefix)&&keep(v)).map(([k,v])=>[k.slice(prefix.length),v])
}));
vi.mock('@/lib/userStoragePrefix',()=>({getUserId:()=>state.owner,getUserPrefix:(id:string)=>id}));
vi.mock('../tradeMailRoutes',()=>({tradeMailLabels:{paperBuy:'模拟买入',liveSell:'实盘卖出'},readTradeRoutes:()=>({
  liveSell:{enabledAt:1,recipients:[{email:'sell@site.com',since:1}]},
  paperBuy:{enabledAt:1,recipients:['a@site.com','b@site.com'].map(email=>({email,since:1}))},
  ...(state.mirror && {mirrorReduction:{enabledAt:2,recipients:[{email:'mirror@site.com',since:2}]}}),
})}));
vi.mock('../notify',()=>({fishEmailQuotaRetryAt:()=>0,fishMailStale:()=>false,fishNotifyMissing:()=>'',readFishNotify:()=>({}),sendFishEmail:state.send}));
afterEach(()=>{state.mirror=false;vi.useRealTimers();});
it('retries only the failed address, deduplicates repeats, and never delivers another account’s job',async()=>{
  let fail=true;
  state.send.mockImplementation(async({emails},_content,_request,delivery)=>{
    if(fail&&emails[0]==='a@site.com')throw Error('network');
    await delivery.onRecipient(emails[0]);
  });
  const notices=[{id:'campaign-open',route:'paperBuy' as const,symbol:'TEST',at:2,paper:{at:2,price:1}}];
  const run=()=>deliverTradeNotices('one',notices,new AbortController().signal,new Set());
  await expect(run()).rejects.toThrow('network');
  expect(state.send.mock.calls.map(([config])=>config.emails)).toEqual([['a@site.com'],['b@site.com']]);
  fail=false;
  for(const job of state.store.values())if(job && typeof job==='object')job.retryAt=0;
  state.owner='other';await run();expect(state.send).toHaveBeenCalledTimes(2);
  state.owner='one';await run();await run();
  expect(state.send).toHaveBeenCalledTimes(3);
  expect(state.send.mock.lastCall?.[0].emails).toEqual(['a@site.com']);
});

it('drops a pending legacy mirror reduction and delivers another partial sell to the same recipient',async()=>{
  state.store.clear();
  state.send.mockClear();
  state.send.mockImplementation(async({emails},_content,_request,delivery)=>delivery.onRecipient(emails[0]));
  const sell={route:'liveSell' as const,symbol:'TEST',at:2,fullExit:false,exchange:{at:2,price:1}};
  const prefix='instant-trade-mail/v1/one/';
  state.store.set('instant-trade-mail-live-v1/one/since',1);
  state.store.set(prefix+'old-mirror',{notice:{...sell,id:'old-mirror',sellReason:'镜像止盈'},pending:['sell@site.com'],sent:[],retryAt:0});
  await deliverTradeNotices('one',[{...sell,id:'reduce',sellReason:'加仓支撑下移减仓'}],new AbortController().signal,new Set());
  expect(state.store.get(prefix+'old-mirror')).toMatchObject({pending:[],sent:[]});
  expect(state.send).toHaveBeenCalledTimes(1);
  expect(state.send.mock.calls[0][1].message).toContain('加仓支撑下移减仓');
});

it('sends each mirror notice only to its own recipients and skips history and retries of sent jobs',async()=>{
  state.store.clear();
  state.send.mockClear();
  state.mirror=true;
  state.send.mockImplementation(async({emails},_content,_request,delivery)=>delivery.onRecipient(emails[0]));
  state.store.set('instant-trade-mail-live-v1/one/since',1);
  const mirror={id:'live-mirror',route:'liveSell' as const,symbol:'TEST',at:3,mirrorReduction:true as const,exchange:{at:3,price:1}};
  const notices=[{...mirror,id:'historical',at:1,exchange:{at:1,price:1}},
    {...mirror,id:'paper-mirror',route:'paperSell' as const,exchange:undefined,paper:{at:3,price:1}},
    mirror,{...mirror,id:'ordinary',mirrorReduction:undefined}];
  const run=()=>deliverTradeNotices('one',notices,new AbortController().signal,new Set());
  await run();await run();
  expect(state.send.mock.calls.map(([config])=>config.emails)).toEqual([['mirror@site.com'],['mirror@site.com'],['sell@site.com']]);
  expect(state.store.has('instant-trade-mail/v1/one/historical')).toBe(false);
});

it('keeps the first activation across reloads, skips historical events, and honors the old receipt key',async()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date(1_000_000));
  state.store.clear();state.send.mockClear();
  state.send.mockImplementation(async({emails},_content,_request,delivery)=>delivery.onRecipient(emails[0]));
  const make=(orderId:string,at:number)=>({id:JSON.stringify(['campaign',orderId,'SELL']),route:'liveSell' as const,
    symbol:'TEST',at,orderId,exchange:{at,price:3,amount:6}});
  const old=make('old',999_999), sent=make('prior-receipt',1_000_500), fresh=make('fresh',1_000_600);
  state.store.set('instant-trade-mail/v1/one/'+sent.id,{notice:sent,sent:['sell@site.com'],pending:[],retryAt:0});
  const run=(forRun:typeof fresh[])=>deliverTradeNotices('one',forRun,new AbortController().signal,new Set());
  await run([old]);
  vi.setSystemTime(new Date(1_001_000));
  await run([old,sent,fresh]);await run([old,fresh,sent]);
  expect(state.store.get('instant-trade-mail-live-v1/one/since')).toBe(1_000_000);
  expect(state.store.has('instant-trade-mail/v1/one/'+old.id)).toBe(false);
  expect(state.send).toHaveBeenCalledTimes(1);
  expect(state.send.mock.calls[0][1].message).toContain('fresh');
});

it('keeps all confirmed pending fills across a failed send and an older view after reload',async()=>{
  vi.useFakeTimers();vi.setSystemTime(new Date(2_000_000));
  state.store.clear();state.send.mockClear();
  state.store.set('instant-trade-mail-live-v1/one/since',1_999_000);
  const id=JSON.stringify(['campaign','same-order','SELL']);
  const notice={id,route:'liveSell' as const,symbol:'TEST',at:1_999_100,orderId:'same-order',
    exchange:{at:1_999_100,price:2,amount:2},exchangeFills:[{id:'f1',at:1_999_100,price:2,quantity:1}]};
  const olderView={...notice,at:1_999_200,exchange:{at:1_999_200,price:3,amount:6},
    exchangeFills:[{id:'f2',at:1_999_200,price:3,quantity:2}]};
  const run=(n:typeof notice)=>deliverTradeNotices('one',[n],new AbortController().signal,new Set());
  state.send.mockRejectedValueOnce(Error('fixture network'));
  await expect(run(notice)).rejects.toThrow('fixture network');
  state.send.mockImplementation(async({emails},_content,_request,delivery)=>delivery.onRecipient(emails[0]));
  vi.setSystemTime(new Date(2_061_000));
  await run(olderView);await run(notice);
  expect(state.send).toHaveBeenCalledTimes(2);
  expect(state.send.mock.calls[1][1].message).toContain('成交金额　8.00 USDT');
  expect(state.store.get('instant-trade-mail/v1/one/'+id).notice.exchangeFills).toHaveLength(2);
});
