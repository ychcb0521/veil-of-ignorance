// 【用户要求】2026-10-21「我希望捕捉到的新鱼能够及时发送到我的邮箱，并且邮箱地址数量可以添加」
import {beforeEach,expect,it,vi} from 'vitest';
import {act,fireEvent,render,renderHook,screen} from '@testing-library/react';
import {fishEmailAlgorithm,fishEmailMatches,fishEmailSourceLabel,FISH_EMAIL_MAX_ROWS,composeFishEmail,composeScreenedFishEmail,isEmail,normalizeFishNotify,readFishNotify,saveFishNotify,sendFishEmail,fishNotifyMissing,EMAILJS_ENDPOINT,FISH_NOTIFY_MAX_EMAILS} from '@/lib/fish/notify';
import {useFishNotify} from '@/hooks/useFishNotify';
import {fishVisibleCatchKey} from '@/lib/fish/records';
import {notifyPersistedStateHydrated} from '@/lib/persistedStateStorage';
import * as sync from '@/lib/simStateSync';
import {FishNotifySettings} from '@/components/FishNotifySettings';
import {tradeMailContent} from '@/lib/fish/tradeMailEvents';
import type {TradeSignal} from '@/lib/signalLibrary';
const fish=(symbol:string,h:number,extra:Partial<TradeSignal>={}):TradeSignal=>({id:symbol,symbol,timeMs:Date.UTC(2026,9,21,h),timeLabel:'',fallbackZone:'',fish:{average:1,cbi2:1,startAverage:1,previousAverage:0,cutoffMs:1,threshold:1,featureShort:'CBI-2'},...extra});
// 共振：命中的算法里同时有 CBI-2·avg₂ 与 CBA·avg₂（【用户要求】2026-10-27 邮件只发共振信号）
const snap=(featureId:string,statistic:string,featureShort:string)=>({average:1,cbi2:1,startAverage:1,previousAverage:0,cutoffMs:1,threshold:1,featureId,statistic,featureShort});
const res=(symbol:string,h:number,extra:Partial<TradeSignal>={}):TradeSignal=>fish(symbol,h,{fish:{...snap('cbi2','avg_CBI2_2','CBI-2'),combination:'or',hitAlgorithms:[1,2],algorithms:[snap('cbi2','avg_CBI2_2','CBI-2'),snap('cba','avg_CBA_2','CBA'),snap('cbi2','avg_CBI2','CBI-2')]},...extra});
const ready={enabled:true,emails:['a@qq.com'],serviceId:'service_1',templateId:'template_1',publicKey:'pk'};
beforeEach(()=>{localStorage.clear();});
it('邮箱：格式检查、去重、统一小写、最多 20 个；设置能存能读',()=>{
 expect(['me@qq.com','A.B@gmail.com'].every(isEmail)).toBe(true);expect(['me','me@','@qq.com','a b@qq.com','a@qq'].some(isEmail)).toBe(false);
 const c=normalizeFishNotify({enabled:true,emails:['A@qq.com','a@qq.com','bad',...Array.from({length:30},(_,i)=>`u${i}@x.com`)],serviceId:' s '});
 expect(c.emails[0]).toBe('a@qq.com');expect(c.emails).toHaveLength(FISH_NOTIFY_MAX_EMAILS);expect(c.serviceId).toBe('s');
 saveFishNotify(ready);expect(readFishNotify()).toEqual(ready);
 expect(fishNotifyMissing({...ready,emails:[]})).toContain('收件邮箱');expect(fishNotifyMissing({...ready,publicKey:''})).toContain('Public Key');expect(fishNotifyMissing(ready)).toBe('');
 // 截图里的填法：Service ID 填邮箱、Template ID 填 {{to_email}} —— 直接指出该填什么
 expect(fishNotifyMissing({...ready,serviceId:'ychpsychology@163.com'})).toContain('Service ID 填的是邮箱');
 expect(fishNotifyMissing({...ready,templateId:'{{to_email}}'})).toContain('填在 EmailJS 网站的模板里');
 expect(fishNotifyMissing({...ready,publicKey:'{{x}}'})).toContain('Public Key 不对');
 expect(fishNotifyMissing({...ready,serviceId:'ychpsychology@163.com',templateId:'{{to_email}}',publicKey:''})).toContain('Service ID 填的是邮箱');
});
it('邮件内容照「新鱼」列表画：标的 / 信号时间 / 算法类型 / 市场，最近的在上；本轮新增的标「新」；HTML 转义',()=>{
 const okx=fish('<B>USDT',2,{exchange:'okx',fish:{...fish('x',0).fish!,combination:'and',algorithms:[{...fish('x',0).fish!,featureShort:'CBI-2'},{...fish('x',0).fish!,featureShort:'BSS'}]}});
 const m=composeFishEmail([fish('AAAUSDT',1),okx],Date.UTC(2026,9,21,3));
 expect(m.subject).toBe('信号通知 2 条 · 2026-10-21 11:00');expect(m.count).toBe(2);
 expect(m.message.split('\n')[2]).toBe('<B>USDT　2026-10-21 10:00:00　CBI-2 · BSS　OKX');expect(m.message.split('\n')[3]).toBe('AAAUSDT　2026-10-21 09:00:00　CBI-2');for (const body of [m.subject, m.message, m.message_html]) { expect(body).not.toMatch(/https?:|href=|渔|新鱼|无知之幕|veil-of-ignorance|打开网站查看/i); expect(body).not.toContain(location.origin); }
 for(const h of ['信号','标的','信号时间','算法类型','市场'])expect(m.message_html).toContain(h);
 expect(m.message_html.indexOf('&lt;B&gt;USDT')).toBeLessThan(m.message_html.indexOf('AAAUSDT'));expect(m.message_html).not.toContain('<B>USDT');
 // 整张新鱼表里只有 AAAUSDT 是本轮新增
 const n=composeFishEmail([fish('AAAUSDT',1),okx],Date.UTC(2026,9,21,3),new Set([fishVisibleCatchKey(fish('AAAUSDT',1,{freshCatch:true}))]));
 expect(n.subject).toBe('信号通知 2 条（新增 1） · 2026-10-21 11:00');expect(n.message).toContain('【新】AAAUSDT');expect(n.message).not.toContain('【新】<B>');
 expect(n.message_html).toContain('本轮新增 1');expect(n.message_html.match(/>新</g)).toHaveLength(1);
});
it('逐个私密发送：每封只含一位收件人，兼容回复地址也不能泄露其他邮箱；被拒或缺设置会报错',async()=>{
 const request=vi.fn(async()=>new Response('OK',{status:200}));
 await sendFishEmail({...ready,emails:['a@qq.com','b@163.com']},composeFishEmail([fish('AAAUSDT',1)]),request as any);
 const [url,init]=request.mock.calls[0] as any;expect(url).toBe(EMAILJS_ENDPOINT);
 const body=JSON.parse(init.body);expect(body).toMatchObject({service_id:'service_1',template_id:'template_1',user_id:'pk'});expect(body.template_params).toMatchObject({to_email:'a@qq.com',private_to_email:'a@qq.com'});
 expect(request).toHaveBeenCalledTimes(2);
 const second=JSON.parse((request.mock.calls[1] as any)[1].body);expect(second.template_params).toMatchObject({to_email:'b@163.com',private_to_email:'b@163.com',email:'b@163.com'});
 expect(JSON.stringify(body)).not.toContain('b@163.com');expect(JSON.stringify(second)).not.toContain('a@qq.com');expect(body.template_params.subject).toContain('信号通知 1 条');
 // 不改 EmailJS 自带的 Contact Us 模板也能用：它的 {{name}} {{title}} {{time}} {{email}} {{message}} 都有值
 expect(body.template_params).toMatchObject({name:'信号通知',title:body.template_params.subject,email:'a@qq.com'});expect(body.template_params.time).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);expect(body.template_params.message).toContain('AAAUSDT');
 for (const content of [body.template_params.subject, body.template_params.name, body.template_params.title, body.template_params.message, body.template_params.message_html]) expect(content).not.toMatch(/https?:|href=|渔|新鱼|无知之幕|veil-of-ignorance/i);
 await expect(sendFishEmail(ready,composeFishEmail([fish('A',1)]),(async()=>new Response('The public key is invalid',{status:400})) as any)).rejects.toThrow('EmailJS 拒绝发送（400）：The public key is invalid');
 await expect(sendFishEmail({...ready,emails:[]},composeFishEmail([fish('A',1)]),request as any)).rejects.toThrow('收件邮箱');expect(request).toHaveBeenCalledTimes(2);
});
it('成交邮件将买卖方向传给 EmailJS 的主题、兼容标题和发件人名称',async()=>{
 const request=vi.fn<typeof fetch>().mockResolvedValue(new Response('OK'));
 const content=tradeMailContent({id:'order',route:'liveSell',symbol:'AAAUSDT',at:10,exchange:{at:10,price:2,amount:6}});
 await sendFishEmail(ready,content,request);
 const params=JSON.parse(String(request.mock.calls[0][1]?.body)).template_params;
 expect(params).toMatchObject({subject:'【卖出】币安实盘 · AAAUSDT · 6.00 USDT',title:content.subject,name:'【卖出】币安实盘'});
 expect(params.message_html).toContain('成交金额');
});
it('没勾选不发；勾选后发并记下结果；测试邮件照常可发',async()=>{
 const request=vi.fn(async()=>new Response('OK'));
 saveFishNotify({...ready,enabled:false});
 const {result}=renderHook(()=>useFishNotify('u',request as any));
 await act(async()=>{await result.current.send([res('AAAUSDT',1)]);});expect(request).not.toHaveBeenCalled();
 await act(async()=>{await result.current.test();});expect(request).toHaveBeenCalledTimes(1);expect(result.current.status).toMatchObject({ok:true,test:true});
 act(()=>{result.current.update({...result.current.config,enabled:true});});
 await act(async()=>{await result.current.send([res('AAAUSDT',1),res('BBBUSDT',2)]);});expect(request).toHaveBeenCalledTimes(2);expect(result.current.status).toMatchObject({ok:true,count:2});
});
it('月额度耗尽时停止当前批次和自动重试，额度恢复测试后只补发未成功的收件人', async () => {
 const request = vi.fn<typeof fetch>()
   .mockResolvedValueOnce(new Response('OK'))
   .mockResolvedValueOnce(new Response('Monthly request quota exceeded', { status: 426 }))
   .mockImplementation(async () => new Response('OK'));
 const config = {...ready,emails:['a@qq.com','b@163.com','c@example.test']};
 const content=composeFishEmail([fish('A',1)]);
 const sent: string[] = [];
 const delivery = {signal:new AbortController().signal,onRecipient:(recipient:string)=>{sent.push(recipient);}};
 await expect(sendFishEmail(config,content,request,delivery)).rejects.toThrow('EmailJS 月度发送额度已用完');
 expect(request).toHaveBeenCalledTimes(2);
 expect(sent).toEqual(['a@qq.com']);
 await expect(sendFishEmail(config,content,request,delivery)).rejects.toThrow('EmailJS 月度发送额度已用完');
 expect(request).toHaveBeenCalledTimes(2);
 await sendFishEmail({...config, emails:['a@qq.com']},content,request,undefined,true);
 await sendFishEmail({...config, emails:config.emails.filter(email=>!sent.includes(email))},content,request,delivery);
 expect(sent).toEqual(config.emails);
 expect(request).toHaveBeenCalledTimes(5);
}, 12000);
it('设置面板：添加多个邮箱（回车或逗号分隔）、格式不对提示、删除；没填好 EmailJS 时测试按钮不可点',()=>{
 const notify:any={config:{enabled:false,emails:[],serviceId:'',templateId:'',publicKey:''},status:null,sending:false,update:vi.fn((c:any)=>{notify.config=c;}),send:vi.fn(),test:vi.fn()};
 const view=render(<FishNotifySettings notify={notify}/>);
 fireEvent.change(screen.getByLabelText('添加收件邮箱'),{target:{value:'a@qq.com, B@163.com'}});fireEvent.keyDown(screen.getByLabelText('添加收件邮箱'),{key:'Enter'});
 expect(notify.update).toHaveBeenLastCalledWith(expect.objectContaining({emails:['a@qq.com','b@163.com']}));
 view.rerender(<FishNotifySettings notify={{...notify}}/>);
 expect(screen.getByText('a@qq.com')).toBeInTheDocument();expect(screen.getByRole('button',{name:'发测试邮件'})).toBeDisabled();
 fireEvent.change(screen.getByLabelText('添加收件邮箱'),{target:{value:'nope'}});fireEvent.click(screen.getByRole('button',{name:'添加'}));
 expect(screen.getByRole('alert')).toHaveTextContent('邮箱格式不对：nope');
 expect(screen.getByRole('link',{name:'emailjs.com'})).toHaveAttribute('href','https://dashboard.emailjs.com/sign-up');
 fireEvent.click(screen.getByRole('button',{name:'删除 a@qq.com'}));expect(notify.update).toHaveBeenLastCalledWith(expect.objectContaining({emails:['b@163.com']}));
});
it('新鱼列表有变化就发一封整张表（手动、自动都走这里）：和上一封一样不发；多出来的标「新」；失败不记，下一轮再试',async()=>{
 saveFishNotify(ready);let ok=false;const request=vi.fn(async()=>ok?new Response('OK'):new Response('down',{status:500}));
 const {result}=renderHook(()=>useFishNotify('u',request as any));
 const A=res('AAAUSDT',1),B=res('BBBUSDT',2);
 const sent=(i:number)=>JSON.parse((request.mock.calls[i] as any)[1].body).template_params;
 await act(async()=>{await result.current.send([A],[A]);});expect(result.current.status).toMatchObject({ok:false});
 ok=true;await act(async()=>{await result.current.send([A],[A]);});expect(request).toHaveBeenCalledTimes(2);expect(sent(1).subject).toContain('信号通知 1 条');
 // 这一轮新鱼还是那几条（哪怕重新捕到）：不发
 await act(async()=>{await result.current.send([],[A]);});expect(request).toHaveBeenCalledTimes(2);
 expect(result.current.status).toMatchObject({unchanged:true,count:1});
 // 多了一条：发整张表，新增的标「新」
 await act(async()=>{await result.current.send([B],[A,B]);});expect(request).toHaveBeenCalledTimes(3);
 expect(sent(2).subject).toContain('信号通知 2 条（新增 1）');expect(sent(2).message).toContain('【新】BBBUSDT');expect(sent(2).message).not.toContain('【新】AAAUSDT');
 await act(async()=>{await result.current.send([],[A,B]);});expect(request).toHaveBeenCalledTimes(3);
 // 少了一条也是更新：发
 await act(async()=>{await result.current.send([],[B]);});expect(request).toHaveBeenCalledTimes(4);expect(sent(3).subject).toContain('信号通知 1 条');
 // 新鱼空了：不发
 await act(async()=>{await result.current.send([],[]);});expect(request).toHaveBeenCalledTimes(4);
});
it('测试邮件照当前新鱼列表发；没有新鱼时发示例',async()=>{
 saveFishNotify(ready);const request=vi.fn(async()=>new Response('OK'));let fresh:TradeSignal[]=[res('AAAUSDT',1),res('BBBUSDT',2)];
 const {result}=renderHook(()=>useFishNotify('u',request as any,()=>fresh));
 await act(async()=>{await result.current.test();});let p=JSON.parse((request.mock.calls[0] as any)[1].body).template_params;
 for (const content of [p.subject, p.name, p.title, p.message, p.message_html]) expect(content).not.toMatch(/https?:|href=|渔|新鱼|无知之幕|veil-of-ignorance/i);
 expect(p.subject).toContain('测试邮件 · 信号通知 2 条');expect(p.message.indexOf('BBBUSDT')).toBeLessThan(p.message.indexOf('AAAUSDT'));
 fresh=[];await act(async()=>{await result.current.test();});p=JSON.parse((request.mock.calls[1] as any)[1].body).template_params;expect(p.message).toContain('TESTUSDT');
});

it('新鱼很多时表格最多列 60 行（写明还有几条），整封不超过 EmailJS 免费版约 50KB 的上限',()=>{
 const many=Array.from({length:100},(_,i)=>fish(`S${i}USDT`,i%24,{id:`s${i}`,timeMs:Date.UTC(2026,9,21)+i*3e5,exchange:i%3?'binance':'okx'} as any));
 const m=composeFishEmail(many,Date.UTC(2026,9,21),new Set());
 expect(FISH_EMAIL_MAX_ROWS).toBe(60);expect(m.message_html).toContain('还有 40 条');expect(m.message_html).not.toMatch(/https?:|href=|打开网站查看/);expect((m.message_html.match(/<tr/g)||[]).length).toBe(61);
 expect(new TextEncoder().encode(JSON.stringify(m)).length).toBeLessThan(45_000);
});

it('个别邮箱失败时继续向其他人单发，不能把部分成功记成全部成功',async()=>{
 const request=vi.fn(async(_url,init)=>JSON.parse(init!.body as string).template_params.to_email==='a@qq.com'?new Response('bad',{status:400}):new Response('OK'));
 await expect(sendFishEmail({...ready,emails:['a@qq.com','b@163.com']},composeFishEmail([fish('A',1)]),request as any)).rejects.toThrow('发送失败 1 / 2');
 expect(request).toHaveBeenCalledTimes(2);
 expect(JSON.parse(request.mock.calls[1][1]!.body as string).template_params.to_email).toBe('b@163.com');
});
it('网络边界再次去重并拒绝逗号收件人注入',async()=>{
 const request=vi.fn(async()=>new Response('OK'));
 await sendFishEmail({...ready,emails:['a@qq.com','A@qq.com','a@qq.com,b@163.com']},composeFishEmail([fish('A',1)]),request as any);
 expect(request).toHaveBeenCalledOnce();
 expect(JSON.parse((request.mock.calls[0] as any)[1].body).template_params.to_email).toBe('a@qq.com');
});
it('并发发送仍至少间隔一秒，不会因隐私拆分撞上 EmailJS 限速',async()=>{
 const times:number[]=[],request=vi.fn(async()=>{times.push(Date.now());return new Response('OK');});
 const content=composeFishEmail([fish('A',1)]);
 await Promise.all([sendFishEmail(ready,content,request as any),sendFishEmail({...ready,emails:['b@163.com']},content,request as any)]);
 expect(times).toHaveLength(2);expect(times[1]-times[0]).toBeGreaterThanOrEqual(1000);
});
it('只发 CBI-2·avg₂ 与 CBA·avg₂ 共振的鱼：只命中一个、或只命中 avg 版的不发；一条共振都没有就不发也不记',async()=>{
 const {fishEmailResonates}=await import('@/lib/fish/notify');
 saveFishNotify(ready);const request=vi.fn(async()=>new Response('OK'));
 const onlyCbi=fish('CBIUSDT',3,{fish:{...snap('cbi2','avg_CBI2_2','CBI-2'),combination:'or',hitAlgorithms:[1],algorithms:[snap('cbi2','avg_CBI2_2','CBI-2'),snap('cba','avg_CBA_2','CBA')]}});
 const avgOnly=fish('AVGUSDT',4,{fish:{...snap('cbi2','avg_CBI2','CBI-2'),combination:'and',algorithms:[snap('cbi2','avg_CBI2','CBI-2'),snap('cba','avg_CBA','CBA')]}});
 const both=res('BOTHUSDT',5);
 expect([onlyCbi,avgOnly,both].map(fishEmailResonates)).toEqual([false,false,true]);
 const {result}=renderHook(()=>useFishNotify('u',request as any));
 await act(async()=>{await result.current.send([onlyCbi,avgOnly]);});
 expect(request).not.toHaveBeenCalled();expect(result.current.status).toMatchObject({ok:true,count:2,skipped:true});
 await act(async()=>{await result.current.send([onlyCbi,avgOnly,both]);});
 expect(request).toHaveBeenCalledTimes(1);expect(result.current.status).toMatchObject({ok:true,count:1});
 const body=JSON.parse((request.mock.calls[0] as unknown as [string,{body:string}])[1].body).template_params;
 expect(body.message).toContain('BOTHUSDT');expect(body.message).not.toContain('CBIUSDT');expect(body.message).not.toContain('AVGUSDT');
 expect(body.message_html).toContain('CBI-2·avg₂ 与 CBA·avg₂ 共振');
});


it('手动来源按实际命中的指标及序列筛选，交集和并集不同，空选择不回退默认',()=>{
 const cbi = fishEmailAlgorithm(snap('cbi2','avg_CBI2_2','CBI-2'))!;
 const cba = fishEmailAlgorithm(snap('cba','avg_CBA_2','CBA'))!;
 const all = res('ALLUSDT', 1);
 const only = {...all, fish: {...all.fish!, hitAlgorithms: [1]}};
 const unrelated = {...all, fish: {...all.fish!, algorithms: [snap('other','avg_CBI2_2','CBI-2')], hitAlgorithms: [1]}};
 expect(fishEmailMatches(only, {...ready, sourceAlgorithms:[cbi,cba], sourceCombination:'and'})).toBe(false);
 expect(fishEmailMatches(only, {...ready, sourceAlgorithms:[cbi,cba], sourceCombination:'or'})).toBe(true);
 expect(fishEmailMatches(only, {...ready, sourceAlgorithms:[cba]})).toBe(false);
 expect(fishEmailMatches(all, {...ready, sourceAlgorithms:[]})).toBe(false);
 expect(fishEmailMatches(unrelated, {...ready, sourceAlgorithms:[cbi]})).toBe(false);
 const customized = {...ready, sourceAlgorithms:[cbi], sourceCombination:'or' as const};
 saveFishNotify(customized);
 expect(readFishNotify()).toEqual(customized);
 const label=fishEmailSourceLabel({...customized,sourceAlgorithms:[{...cbi,label:'<来源>'}]});
 const email=composeFishEmail([all],1,undefined,label);
 expect(email.message).toContain('<来源>');expect(email.message_html).toContain('&lt;来源&gt;');expect(email.message_html).not.toContain('<来源>');
});

it('来源算法与合并方式在重挂、账号切换和云端回填后沿用手动设置，自动与测试邮件使用同一来源',async()=>{
 const push=vi.spyOn(sync,'queueSimStatePush').mockImplementation(()=>{});
 const login=(id:string)=>localStorage.setItem('sb-source-test-auth-token',JSON.stringify({user:{id}}));
 const cbi=fishEmailAlgorithm(snap('cbi2','avg_CBI2_2','CBI-2'))!;
 const current=res('ONLYUSDT',1);current.fish!.hitAlgorithms=[1];
 const request=vi.fn(async()=>new Response('OK'));
 login('source-a');saveFishNotify(ready);
 const first=renderHook(()=>useFishNotify('source-a',request as any,()=>[current]));
 act(()=>first.result.current.update({...ready,sourceAlgorithms:[cbi],sourceCombination:'or'}));
 expect(push).toHaveBeenLastCalledWith('source-a','fish_notify_v1',expect.objectContaining({sourceAlgorithms:[cbi],sourceCombination:'or'}));
 first.unmount();
 const view=renderHook(({owner})=>useFishNotify(owner,request as any,()=>[current]),{initialProps:{owner:'source-a'}});
 expect(view.result.current.config.sourceAlgorithms).toEqual([cbi]);
 await act(async()=>{await view.result.current.send([current]);});
 expect(request).toHaveBeenCalledTimes(1);
 expect(JSON.parse((request.mock.calls[0] as any)[1].body).template_params.message).toContain('CBI-2·avg₂的信号 1 条');
 login('source-b');view.rerender({owner:'source-b'});
 expect(view.result.current.config.sourceAlgorithms).toBeUndefined();
 login('source-a');view.rerender({owner:'source-a'});
 expect(view.result.current.config.sourceAlgorithms).toEqual([cbi]);
 act(()=>notifyPersistedStateHydrated('sim_source-a_fish_notify_v1'));
 expect(view.result.current.config.sourceCombination).toBe('or');
 await act(async()=>{await view.result.current.test();});
 expect(JSON.parse((request.mock.calls[1] as any)[1].body).template_params.message).toContain('ONLYUSDT');
 act(()=>view.result.current.update({...view.result.current.config,sourceAlgorithms:[]}));
 await act(async()=>{await view.result.current.send([res('BLOCKEDUSDT',2)]);});
 expect(request).toHaveBeenCalledTimes(2);
 view.unmount();push.mockRestore();
});

it('来源选择界面默认折叠，手动切换交并集和算法立即保存，重开不替换为捕捞的新配置',()=>{
 const cbi=fishEmailAlgorithm(snap('cbi2','avg_CBI2_2','CBI-2'))!;
 const cda=fishEmailAlgorithm(snap('cda','CDA','CDA'))!;
 const notify:any={config:{...ready,sourceAlgorithms:[cbi],sourceCombination:'or'},status:null,sending:false,update:vi.fn((c:any)=>{notify.config=c;}),send:vi.fn(),test:vi.fn()};
 const view=render(<FishNotifySettings notify={notify} algorithms={[cda]}/>);
 expect(screen.getByTestId('fish-notify-sources')).not.toHaveAttribute('open');
 fireEvent.click(screen.getByText(/来源算法 ·/));
 expect(screen.getByRole('checkbox',{name:'邮件来源：CBI-2·avg₂'})).toBeChecked();
 fireEvent.click(screen.getByRole('checkbox',{name:'邮件来源：CDA 原值'}));
 expect(notify.update).toHaveBeenLastCalledWith(expect.objectContaining({sourceAlgorithms:[cbi,cda],sourceCombination:'or'}));
 view.rerender(<FishNotifySettings notify={{...notify}} algorithms={[]}/>);
 expect(screen.getByRole('checkbox',{name:'邮件来源：CDA 原值'})).toBeChecked();
 fireEvent.click(screen.getByRole('button',{name:'交集'}));
 expect(notify.update).toHaveBeenLastCalledWith(expect.objectContaining({sourceCombination:'and',sourceAlgorithms:[cbi,cda]}));
 view.unmount();
 render(<FishNotifySettings notify={{...notify}} algorithms={[]}/>);
 expect(screen.getByTestId('fish-notify-sources')).not.toHaveAttribute('open');
 fireEvent.click(screen.getByText(/来源算法 ·/));
 expect(screen.getByRole('button',{name:'交集'})).toHaveAttribute('aria-pressed','true');
 expect(screen.getByRole('checkbox',{name:'邮件来源：CDA 原值'})).toBeChecked();
});

it('入选邮件用原信号的实际命中类型及本轮筛选模板，纯文本和 HTML 都包含六项', () => {
 const source = res('AAAUSDT', 1);
 const capture = source.fish!;
 capture.algorithms!.push({...capture.algorithms![0], threshold: 5});
 capture.hitAlgorithms!.push(4);
 const matchedAt = source.timeMs + 120_000;
 const record = {
   sample: {id: source.id, source, basis: 'signal' as const, groups: [], enteredAt: source.timeMs, importedAt: matchedAt},
   matchedAt,
   planId: 'screening-plan',
 };
 const round = {plans: [
   {id: 'other', label: '其他模板', snapshot: capture, metric: 'raw'},
   {id: 'screening-plan', label: '<本轮模板>', snapshot: capture, metric: 'raw'},
 ]};
 const content = composeScreenedFishEmail(record, round);
 expect(content.subject).toBe('AAAUSDT · 动态筛选已入选');
 expect(content.message.split('\n').slice(1, -1)).toEqual([
   '标的名称　AAAUSDT', '算法数量　2', '算法类型　CBI-2·avg₂ · CBA·avg₂',
   '信号时间　2026-10-21 09:00:00', '筛选模板　<本轮模板>', '首次满足时间　2026-10-21 09:02:00',
 ]);
 const container = document.createElement('div');
 container.innerHTML = content.message_html;
 expect([...container.querySelectorAll('tr')].map(row => [row.querySelector('th')?.textContent, row.querySelector('td')?.textContent])).toEqual([
   ['标的名称', 'AAAUSDT'], ['算法数量', '2'], ['算法类型', 'CBI-2·avg₂ · CBA·avg₂'],
   ['信号时间', '2026-10-21 09:00:00'], ['筛选模板', '<本轮模板>'], ['首次满足时间', '2026-10-21 09:02:00'],
 ]);
 expect(content.message_html).toContain('&lt;本轮模板&gt;');
 const alert=composeScreenedFishEmail(record,round,{at:source.timeMs+600_000,value:-11.75});
 expect(alert.subject).toBe('⚠️ AAAUSDT · CDA 卖出提醒');
 expect(alert.message).toContain('CDA 低于 −10 的时间　2026-10-21 09:10:00\n卖出！（-11.75）');
 expect(alert.message.replace('CDA 低于 −10 的时间　2026-10-21 09:10:00\n卖出！（-11.75）\n','')).toBe(content.message);
 container.innerHTML = alert.message_html;
 expect(container.querySelector('tr:last-child')?.textContent).toBe('CDA 低于 −10 的时间2026-10-21 09:10:00');
 expect(container.querySelector('strong')?.textContent).toBe('卖出！（-11.75）');
 const guard=composeScreenedFishEmail(record,round,{at:source.timeMs+900_000,closePrice:93,value:-4,evidence:{
   version:'screened-first-exit-v3',reason:'guard',guardVersion:'dbl5-guard-v1-20261112',
 }});
 expect(guard.subject).toBe('⚠️ AAAUSDT · DBL-5 卖出提醒');
 const reasons=['卖出原因　DBL-5 防守线断裂', '卖出时间　2026-10-21 09:15:00','模拟成交价　93',
   '卖出时 CDA 原始值　-4', '防守线　防守线-20261112 · 5 分钟收盘红叉确认'];
 expect(guard.message).toContain(reasons.join('\n'));
 expect(guard.message).toContain('CDA 或防守线断裂在 5 分钟收盘确认后卖出余仓');
 container.innerHTML=guard.message_html;
 expect([...container.querySelectorAll('tr')].slice(-5).map(row=>row.textContent)).toEqual(reasons.map(row=>row.replace('　','')));
});
