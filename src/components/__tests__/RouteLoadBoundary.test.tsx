import { PAGE_CHECK_MS } from '@/lib/pageRecovery';
import { retryableRoute } from '@/lib/retryableRoute';
import { lazy, useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteLoadBoundary } from '@/components/RouteLoadBoundary';
afterEach(() => { cleanup(); vi.restoreAllMocks(); sessionStorage.clear(); });

describe('route chunk loading boundary', () => {
  it('shows a lightweight status while a route downloads and replaces it with the route', async () => {
    let resolve!: (value: { default: () => JSX.Element }) => void;
    const page = new Promise<{ default: () => JSX.Element }>(done => { resolve = done; });
    const Page = lazy(() => page);
    render(<RouteLoadBoundary><Page /></RouteLoadBoundary>);
    expect(screen.getByRole('status')).toHaveTextContent('正在打开页面');
    resolve({ default: () => <div>战役列表</div> });
    await waitFor(() => expect(screen.getByText('战役列表')).toBeInTheDocument());
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
  it('recovers a rejected React.lazy route while its trading provider stays mounted',async()=>{
    vi.useFakeTimers(); vi.spyOn(console,'error').mockImplementation(()=>{});
    let broken=true;
    const load=vi.fn(async()=>{if(broken)throw Error('chunk unavailable');return {default:()=> <p>恢复的战役列表</p>};});
    const Page=retryableRoute(load), unmount=vi.fn();
    function Provider() { useEffect(()=>unmount,[]); return <RouteLoadBoundary><Page/></RouteLoadBoundary>; }
    try {
      await act(async()=>{render(<Provider/>);});
      expect(screen.getByRole('alert')).toBeVisible();
      broken=false;
      await act(()=>vi.advanceTimersByTimeAsync(PAGE_CHECK_MS));
      expect(screen.getByText('恢复的战役列表')).toBeVisible();
      expect(load).toHaveBeenCalledTimes(2); expect(unmount).not.toHaveBeenCalled();
      await act(()=>vi.advanceTimersByTimeAsync(PAGE_CHECK_MS)); expect(load).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it('waits for browser verification, then recovers the route without unmounting the trading provider', async () => {
    vi.spyOn(console,'error').mockImplementation(()=>{});
    let blocked = true;
    vi.spyOn(globalThis,'fetch').mockImplementation(async()=>new Response(null, blocked
      ? {status:403,headers:{'x-vercel-mitigated':'challenge'}} : {status:200}));
    const load = vi.fn(async()=>{
      if (blocked) throw Error('Failed to fetch dynamically imported module: ' + location.origin + '/assets/detail-abcdefgh.js');
      return {default:()=><p>战役内容已恢复</p>};
    });
    const unmount = vi.fn(), Page = retryableRoute(load);
    function Owner() { useEffect(()=>unmount,[]); return <RouteLoadBoundary><Page/></RouteLoadBoundary>; }
    render(<Owner/>);
    expect(await screen.findByRole('link',{name:'打开站点验证'})).toHaveAttribute('target','_blank');
    expect(screen.getByRole('alert')).toHaveTextContent('本站需要浏览器验证');
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'重试页面资源'}));});
    expect(load).toHaveBeenCalledTimes(1);
    blocked=false;
    await act(async()=>{fireEvent.click(screen.getByRole('button',{name:'重试页面资源'}));});
    expect(await screen.findByText('战役内容已恢复')).toBeVisible();
    expect(unmount).not.toHaveBeenCalled();
  });
  it('offers an explicit retry rather than a blank screen when a route chunk fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const Page = lazy(async () => { throw new Error('chunk unavailable'); });
      render(<RouteLoadBoundary><Page /></RouteLoadBoundary>);
      await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('已有交易数据不会被清空'));
      expect(screen.getByRole('button', { name: '重试页面资源' })).toBeInTheDocument();
    } finally { log.mockRestore(); }
  });
  it('recovers a runtime display error without mislabelling it as a resource failure or reloading the page', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let broken = true;
    function Page() { if (broken) throw new Error('Maximum update depth exceeded'); return <p>页面已恢复</p>; }
    render(<RouteLoadBoundary><Page/></RouteLoadBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('页面显示暂时异常');
    expect(screen.queryByRole('button', { name: '重新加载页面' })).toBeNull();
    broken = false; fireEvent.click(screen.getByRole('button', { name: '恢复页面显示' }));
    expect(screen.getByText('页面已恢复')).toBeInTheDocument();
  });
});
