import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { InstantPositionsContext } from '@/contexts/FishQualityContext';
import { PaperWatchdogPanel } from '../PaperWatchdogPanel';

describe('PaperWatchdogPanel', () => {
  it('defaults to off, validates recipient email, and toggles on/off', async () => {
    const toggle = vi.fn(async () => {});
    const renderPanel = (enabled: boolean, recipient = '') =>
      render(
        <InstantPositionsContext.Provider
          value={{
            positions: [],
            paperWatchdog: {
              cloud: {
                enabled,
                recipient,
                last_beat_at: enabled ? '2026-12-08T07:00:00Z' : null,
                notified_state: 'ok',
                notified_detail: null,
                notified_at: null,
                last_mail_error: null,
              },
              busy: false,
              issue: '',
              lastBeatAt: enabled ? Date.parse('2026-12-08T07:00:00Z') : undefined,
              toggle,
              refresh: async () => {},
            },
          } as never}
        >
          <PaperWatchdogPanel defaultRecipient="fallback@example.com" />
        </InstantPositionsContext.Provider>,
      );

    const view = renderPanel(false);
    expect(screen.getByText('模拟盘看门狗')).toBeInTheDocument();
    expect(screen.getByText('未开启')).toBeInTheDocument();
    const input = screen.getByLabelText('模拟盘看门狗收件邮箱') as HTMLInputElement;
    expect(input.value).toBe('fallback@example.com');
    fireEvent.click(screen.getByRole('button', { name: '开启' }));
    await waitFor(() => expect(toggle).toHaveBeenCalledWith(true, 'fallback@example.com'));

    view.rerender(
      <InstantPositionsContext.Provider
        value={{
          positions: [],
          paperWatchdog: {
            cloud: {
              enabled: true,
              recipient: 'user@example.com',
              last_beat_at: '2026-12-08T07:00:00Z',
              notified_state: 'ok',
              notified_detail: null,
              notified_at: null,
              last_mail_error: null,
            },
            busy: false,
            issue: '',
            lastBeatAt: Date.parse('2026-12-08T07:00:00Z'),
            toggle,
            refresh: async () => {},
          },
        } as never}
      >
        <PaperWatchdogPanel />
      </InstantPositionsContext.Provider>,
    );
    expect(screen.getByText('已开启')).toBeInTheDocument();
    expect(screen.getByText(/网页上报/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(toggle).toHaveBeenCalledWith(false, 'fallback@example.com'));
  });
});
