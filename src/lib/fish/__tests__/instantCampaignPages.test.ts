// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { instantCampaignPages } from '../instantCampaignPages';

const request = vi.hoisted(() => vi.fn<typeof fetch>());
vi.mock('@/integrations/supabase/client', async () => {
  const { PostgrestClient } = await import('@supabase/postgrest-js');
  return { supabase: new PostgrestClient('https://archive.test', {fetch: request}) };
});

it('returns the newest ten before requesting older records, continuing through equal timestamps by key', async () => {
  const rows = Array.from({length: 52}, (_, i) => ({key: 'row' + i.toString().padStart(2, '0'), operationAt: 100, value: {}}));
  const reply = (batch: typeof rows) => Response.json(batch);
  request.mockResolvedValueOnce(reply(rows.slice(0, 10))).mockResolvedValueOnce(reply(rows.slice(10, 50))).mockResolvedValueOnce(reply(rows.slice(50)));
  const pages = instantCampaignPages('owner', 'row', 'rp', 'value->sell->at');
  expect((await pages.next()).value).toEqual(rows.slice(0, 10));
  expect(request).toHaveBeenCalledTimes(1);
  const url = (index: number) => new URL(String(request.mock.calls[index][0])).searchParams;
  expect(url(0).get('limit')).toBe('10');
  expect(url(0).get('order')).toBe('value->sell->at.desc.nullslast,key.asc');
  expect(url(0).get('user_id')).toBe('eq.owner');
  expect((await pages.next()).value).toEqual(rows.slice(10, 50));
  expect(url(1).get('or')).toContain('and(value->sell->at.eq.100,key.gt."row09")');
  expect((await pages.next()).value).toEqual(rows.slice(50));
  expect(url(2).get('or')).toContain('key.gt."row49"');
  expect((await pages.next()).done).toBe(true);
});

it.each([99,100,101,null])('checks the newest sale before downloading cooldown evidence (%s)',async operationAt=>{
  request.mockReset();
  const row={key:'row1',operationAt};
  request.mockResolvedValueOnce(Response.json([row]));
  const details={...row,value:{sale:true}};
  request.mockResolvedValueOnce(Response.json([details]));
  const pages=instantCampaignPages('owner','row','rp','value->sell->at',undefined,100);
  const first=await pages.next();
  const url=new URL(String(request.mock.calls[0][0])).searchParams;
  expect(url.get('select')).toBe('key,operationAt:value->sell->at');
  expect(url.get('limit')).toBe('1');
  expect(url.get('user_id')).toBe('eq.owner');
  const expired=operationAt!==null && operationAt<=100;
  expect(request).toHaveBeenCalledTimes(expired?1:2);
  expect(first.value).toEqual(expired?undefined:[details]);
});
