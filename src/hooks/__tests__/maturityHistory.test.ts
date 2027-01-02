import {it,expect,vi} from 'vitest';
import {renderHook} from '@testing-library/react';
import {useTechnicalHistory} from '../useReplayIndicatorHistory';
const read=vi.hoisted(()=>vi.fn());
vi.mock('../useReplayKlines',()=>({useReplayKlines:read}));
it('requests the long prefix only for enabled 5m maturity, in background and without the visible bar',()=>{
  const before=1700000100000,step=300000;
  const candle={open:1,close:1,high:1,low:1,volume:100};
  read.mockReturnValue({klines:[{...candle,time:before-step},{...candle,time:before}],loading:false,error:null});
  const {result,rerender}=renderHook(({name,ms})=>useTechnicalHistory(name,before,ms,[],undefined,true),
    {initialProps:{name:'ABC',ms:step}});
  expect(read).toHaveBeenLastCalledWith('ABC',before-187*86400000,before-1,'5m',undefined,'background');
  expect(result.current.history?.bars.map(x=>x.timestamp)).toEqual([before-step]);
  rerender({name:'ABC',ms:900000});
  expect(read.mock.calls.at(-1)?.[0]).toBe('');
  rerender({name:'',ms:step});
  expect(read.mock.calls.at(-1)?.[0]).toBe('');
});
