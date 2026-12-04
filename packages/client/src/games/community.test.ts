import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createCommunityBoards, type DirectoryStorage, type ServerLabel } from './community';

// Server membership is a permission, so a community board must say which
// community it belongs to — nothing is filed under CG by default any more.

const directory = vi.fn();
// The servers registry, as the site has it (synthetic): a label, or an alias of one, gives the
// label; anything else comes through trimmed.
const SERVERS = [
  { label: 'CG', aliases: ['cgcord'] },
  { label: 'DGG', aliases: [] },
];
const serverLabel: ServerLabel = (v) => {
  const key = v?.trim().toLowerCase();
  const known = key ? SERVERS.find((s) => s.label.toLowerCase() === key || s.aliases.includes(key)) : undefined;
  return known?.label ?? (v?.trim() || undefined);
};
const memory = new Map<string, string>();
const storage: DirectoryStorage = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v) };
const community = async () => createCommunityBoards({ directory: (token?: string | null) => directory(token) }, async () => 'my-token', serverLabel, storage);

const entry = (slug: string, server?: string) => ({
  slug,
  title: slug,
  status: 'live',
  round_count: 1,
  competitor_count: 1,
  last_updated_ms: 0,
  ...(server ? { server } : {}),
});

beforeEach(() => {
  directory.mockReset();
});

describe('community boards', () => {
  it('asks for the directory signed in — the Worker only lists your servers', async () => {
    directory.mockResolvedValue([]);
    const { fetchCommunityBoards } = await community();
    await fetchCommunityBoards();
    expect(directory).toHaveBeenCalledWith('my-token');
  });

  it('keeps the server a board was listed under, normalized', async () => {
    directory.mockResolvedValue([entry('a', 'CGCORD'), entry('b', 'DGG')]);
    const { fetchCommunityBoards } = await community();
    expect((await fetchCommunityBoards()).map((b) => b.server)).toEqual(['CG', 'DGG']);
  });

  it('gives a board with no server no community — not CG', async () => {
    directory.mockResolvedValue([entry('someone-elses-board')]);
    const { fetchCommunityBoards } = await community();
    const [board] = await fetchCommunityBoards();
    expect(board.server).toBeUndefined();
  });

  it('still knows where the pre-directory boards ran', async () => {
    // Scandinavia TPG was published before boards recorded their server.
    directory.mockResolvedValue([entry('scandinavia-tpg')]);
    const { fetchCommunityBoards } = await community();
    expect((await fetchCommunityBoards())[0].server).toBe('CG');
  });

  it('leaves boards with no community out of every group', async () => {
    const { communityBoardsByServer } = await import('./community');
    const groups = communityBoardsByServer([
      { slug: 'a', title: 'A', format: 'Standard', accent: '#000000', server: 'CG' },
      { slug: 'b', title: 'B', format: 'Standard', accent: '#000000' },
      { slug: 'c', title: 'C', format: 'Standard', accent: '#000000', server: 'DGG' },
    ]);
    expect(groups.map((g) => [g.server, g.boards.map((b) => b.slug)])).toEqual([
      ['CG', ['a']],
      ['DGG', ['c']],
    ]);
  });
});
