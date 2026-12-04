// The cloud backup's status line in the user chip's menu (BackupStatus.tsx), over lib/backup/status.ts: nothing
// until this tab's scheduler has run, then what it's doing, in its words and colours.
import { render } from 'solid-js/web';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BackupStatus from './BackupStatus';
import { setBackupError, setBackupStatus, setLastBackupAt } from './lib/backup/status';

const NOW = 1_767_225_600_000;

function shown(): { text: string; dot: string | null } {
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => <BackupStatus />, root);
  const out = { text: (root.textContent ?? '').trim(), dot: root.querySelector('span')?.getAttribute('class') ?? null };
  dispose();
  root.remove();
  return out;
}

afterEach(() => {
  setBackupStatus('idle');
  setLastBackupAt(null);
  setBackupError(null);
  vi.useRealTimers();
});

describe("the cloud backup's status line", () => {
  it('shows nothing until the scheduler has run', () => {
    expect(shown()).toEqual({ text: '', dot: null });
  });

  it('says it is backing up, with a pulsing blue dot', () => {
    setBackupStatus('syncing');
    const { text, dot } = shown();
    expect(text).toBe('Backing up…');
    expect(dot).toContain('bg-accent-blue animate-pulse');
  });

  it('says a failing backup will retry, with a red dot, whatever the error was', () => {
    setBackupStatus('error');
    setBackupError('500 — the Worker fell over');
    const { text, dot } = shown();
    expect(text).toBe('Cloud backup failing — will retry');
    expect(dot).toContain('bg-accent-red');
  });

  it('says up to date before this tab has uploaded anything, then how long ago it did', () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    setBackupStatus('ok');
    expect(shown()).toMatchObject({ text: 'Cloud backup: up to date' });
    expect(shown().dot).toContain('bg-accent-green');
    const ago: [number, string][] = [
      [59_000, 'just now'],
      [60_000, '1 min ago'],
      [59 * 60_000, '59 min ago'],
      [2 * 3_600_000, '2h ago'],
      [23 * 3_600_000 + 59 * 60_000, '23h ago'],
      [3 * 86_400_000, '3d ago'],
    ];
    for (const [ms, words] of ago) {
      setLastBackupAt(NOW - ms);
      expect(shown().text).toBe(`Cloud backup: ${words}`);
    }
  });
});
