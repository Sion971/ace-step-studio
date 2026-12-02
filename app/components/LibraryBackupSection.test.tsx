// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../context/I18nContext';

vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' }, token: 'tok' }) }));
const ticket = vi.fn();
vi.mock('../services/api', () => ({ backupApi: { ticket: (...a: unknown[]) => ticket(...a) } }));

import { LibraryBackupSection } from './LibraryBackupSection';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('the library export in the Settings', () => {
  let container: HTMLDivElement;
  let root: Root;
  const assign = vi.fn();
  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    ticket.mockReset();
    assign.mockReset();
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });

  const render = () => act(() => root.render(<I18nProvider><LibraryBackupSection navigate={assign} /></I18nProvider>));
  const button = () => container.querySelector<HTMLButtonElement>('[data-testid="export-library"]')!;

  it('gets a one-time ticket with the session, then opens the download as a normal link', async () => {
    ticket.mockResolvedValue({ ticket: 'abc123' });
    render();
    await act(async () => { button().click(); });
    expect(ticket).toHaveBeenCalledWith('tok');
    expect(assign).toHaveBeenCalledWith('/api/backup/export?ticket=abc123');
  });

  it('says so when the export cannot start, and lets the user try again', async () => {
    ticket.mockRejectedValue(new Error('down'));
    render();
    await act(async () => { button().click(); });
    expect(assign).not.toHaveBeenCalled();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(button().disabled).toBe(false);
  });
});
