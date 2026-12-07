import {cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, expect, it, vi} from 'vitest';
import {FishQualityMirrorEditor} from '../FishQualityMirrorEditor';
import {LIVE_FEE_MIRROR, MIRROR_CATCHUP_LABEL, MIRROR_CATCHUP_V1} from '@/lib/fish/qualityMirror';
import {TooltipProvider} from '../ui/tooltip';
afterEach(cleanup);
// 【用户要求】2026-12-07 勾选「币安实盘按手续费保本量减仓」时，补卖勾选框也能点。
it('补卖可与实盘手续费保本量减仓同时勾选', () => {
  const setDraft = vi.fn();
  render(<TooltipProvider><FishQualityMirrorEditor draft={{enabled:true,gainPct:'2.5',sellPct:'58.3',liveSizing:LIVE_FEE_MIRROR}} setDraft={setDraft}/></TooltipProvider>);
  const box = screen.getByRole('checkbox',{name:MIRROR_CATCHUP_LABEL});
  expect(box).toBeEnabled();
  fireEvent.click(box);
  expect(setDraft).toHaveBeenCalledWith(expect.objectContaining({liveSizing:LIVE_FEE_MIRROR,catchUp:MIRROR_CATCHUP_V1}));
});
