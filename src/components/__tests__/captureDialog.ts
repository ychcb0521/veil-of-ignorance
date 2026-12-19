import { fireEvent, screen, within } from '@testing-library/react';

export function closeCaptureDialog() {
  const card = screen.queryByRole('dialog', { name: /^递进捕捞 · / });
  if (card) fireEvent.click(within(card).getByRole('button', { name: '关闭' }));
}

export function openCaptureDialog(channel = '趋势指南针') {
  fireEvent.click(screen.getByRole('button', { name: '递进捕捞条件设置' }));
  const menu = screen.getByRole('dialog', { name: '递进捕捞设置' });
  fireEvent.click(within(menu).getByRole('button', { name: channel }));
}

export function startCapture() {
  closeCaptureDialog();
  fireEvent.click(screen.getByRole('button', { name: '开始捕捞' }));
}
