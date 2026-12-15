import { afterEach, expect, it, vi } from 'vitest';
import { openFishStore } from '../openFishStore';

afterEach(()=>{vi.useRealTimers(); vi.unstubAllGlobals();});
it('12e6ca47: isolated v1 stores, a delayed success after timeout or blockage always closes the unused handle',async()=>{
  vi.useFakeTimers();
  for (const label of ['捕捞库','鱼质量','监测归档','组合表','组合表运行']) {
    for (const mode of ['ok','blocked','error','timeout']) {
      const result = { close: vi.fn(), createObjectStore: vi.fn() };
      const request = { result } as unknown as Record<string,()=>void>;
      const open=vi.fn(()=>request);
      vi.stubGlobal('indexedDB',{open});
      const workspace=label.startsWith('组合');
      const db=openFishStore('db'+label,'records',label,workspace);
      expect(open).toHaveBeenCalledWith('db'+label,1);
      request.onupgradeneeded();
      expect(result.createObjectStore).toHaveBeenCalledWith('records');
      vi.advanceTimersByTime(7999);
      if(mode==='ok'){
        request.onsuccess();
        expect(await db).toBe(result);
        expect(result.close).not.toHaveBeenCalled();
      }else{
        const text=label+'存储'+(mode==='timeout'?'超时':'不可用')+(workspace?'，请重试':'');
        const failure=expect(db).rejects.toThrow(text);
        if(mode==='timeout') vi.advanceTimersByTime(1);
        else request['on'+mode]();
        await failure;
        request.onsuccess();
        expect(result.close).toHaveBeenCalledTimes(1);
      }
      expect(vi.getTimerCount()).toBe(0);
    }
  }
});
