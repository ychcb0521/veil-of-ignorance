import {it,vi,expect} from 'vitest';
import {render,screen,act} from '@testing-library/react';
import PositionRadar from '../PositionRadar';
vi.mock('@/lib/fishScanner',()=>({FishScanner:class {strengthChartLoader(){return null;}}}));
vi.mock('@/lib/fish/accountSettings',()=>({readFishAccountSettings:()=>({})}));
vi.mock('@/lib/fish/positionRadar',()=>({
  tick:300000,
  mean:(xs:number[])=>xs[0],
  radarHistory:async(_p:unknown,_s:string,end:number,_l:unknown,_a:AbortSignal,preview:Function)=>{
    preview(Array.from({length:49},()=>({at:end,groups:[[{score:60},{issue:'等待排名'}],[{score:80}],[{score:70}]],axes:[undefined,80,70]})),'补齐同期排名…');
    return new Promise(()=>{});
  },
}));
it('keeps provisional polygon on ranking timeout without inventing a total',async()=>{
  vi.useFakeTimers();
  const view=render(<PositionRadar symbol="DOGEUSDT" origin="test"/>);
  try{
    expect(screen.getByText('补齐同期排名…')).toBeTruthy();
    expect(view.container.querySelector('polygon[stroke-dasharray="5 4"]')).toBeTruthy();
    await act(async()=>{await vi.advanceTimersByTimeAsync(60000);});
    expect(screen.getByText(/读取超时/)).toBeTruthy();
    expect(screen.getByText('≈60.0')).toBeTruthy();
    expect(view.container.querySelector('strong')?.textContent).toBe('—');
  }finally{view.unmount();vi.useRealTimers();}
});
