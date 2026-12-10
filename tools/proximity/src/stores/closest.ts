import { createSignal, createStore, type StoreSetter } from 'solid-js';
import type { Coordinate, PlayerData, Point, ClosestGroup, ClosestGroupMember } from '@tpg-kit/geo';
import { createEmptyPlayer } from './analysis';
import { getColor } from '@tpg-kit/base';
import { startTimer, detectExcessiveCalls } from '@tpg-kit/base';

export type { ClosestGroup, ClosestGroupMember };
export type ClosestMode = 'single' | 'multi' | 'group';

// ========== Core State ==========

// Active mode
export const [mode, setMode] = createSignal<ClosestMode>('single');

// Antipode settings
export const [antipodeRadius, setAntipodeRadius] = createSignal(5); // km, default 5km
export const [showAntipodeZone, setShowAntipodeZone] = createSignal(true);

// Loading state
export const [isLoading, setIsLoading] = createSignal(false);

// ========== Single Mode State ==========

export const [singlePlayerData, setSinglePlayerData] = createSignal<PlayerData | null>(null);

// Ignored points for single mode (stored as coordinate strings for fast lookup)
export const [singleIgnoredPoints, setSingleIgnoredPoints] = createSignal<Set<string>>(new Set());

// Helper to create a point key
function pointKey(point: Point | Coordinate): string {
  return `${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;
}

// Check if a point is ignored
export function isPointIgnored(point: Point | Coordinate): boolean {
  return singleIgnoredPoints().has(pointKey(point));
}

// Add a point to the dataset (single mode)
export function addPointToDataset(coord: Coordinate, description?: string) {
  const newPoint: Point = {
    lat: coord.lat,
    lng: coord.lng,
    description,
  };

  // The updater gets the newest value, a point added earlier in this tick included.
  setSinglePlayerData((current) =>
    current
      ? // Add to existing dataset
        { ...current, points: [...current.points, newPoint] }
      : // Create new dataset with this point
        { source: 'user', name: 'Custom Dataset', points: [newPoint] },
  );
}

// Remove a point from the dataset (single mode)
export function removePointFromDataset(point: Point) {
  const key = pointKey(point);
  let had = false;
  setSinglePlayerData((current) => {
    if (!current) return current;
    had = true;
    return { ...current, points: current.points.filter((p) => pointKey(p) !== key) };
  });
  if (!had) return;

  // Also remove from ignored if it was ignored
  setSingleIgnoredPoints((prev) => {
    if (!prev.has(key)) return prev;
    const next = new Set(prev);
    next.delete(key);
    return next;
  });
}

// Ignore a point (single mode)
export function ignorePoint(point: Point) {
  setSingleIgnoredPoints((prev) => {
    const next = new Set(prev);
    next.add(pointKey(point));
    return next;
  });
}

// Unignore a point (single mode)
export function unignorePoint(point: Point) {
  setSingleIgnoredPoints((prev) => {
    const next = new Set(prev);
    next.delete(pointKey(point));
    return next;
  });
}

// ========== Multi Mode State ==========

export interface ClosestPlayer {
  id: string;
  name: string;
  color: string;
  data: PlayerData;
}

const [players, writePlayers] = createStore<ClosestPlayer[]>([]);
export { players };

// The players as the newest write left them, in the form they are saved in: what
// savePlayersToStorage stores. It reads no store. The store shows a write at Solid's flush, and while
// Solid holds a tick (an on-screen async memo that reads the players is asking again: docs/solid.md,
// "held") only when the answer lands: a save that read the list back would store the one from before
// the edit, and nothing would save again. Only a setter's draft has every write made so far, a held
// one too, so every write to the store goes through setPlayers, which keeps what its draft holds.
// The groups below are kept the same way.
let savedPlayers: StoredPlayer[] = [];
export const setPlayers: StoreSetter<ClosestPlayer[]> = (change) =>
  writePlayers((draft) => {
    const replaced = change(draft);
    savedPlayers = toStoredPlayers(Array.isArray(replaced) ? replaced : draft);
    return replaced;
  });

// ========== Player CRUD Operations ==========

// Create a new player with empty data. `playerIndex` is its place in the list: the store shows a
// player added in this same tick only at the next flush, so a caller that has just added one passes it.
export function createPlayer(playerIndex: number = players.length): ClosestPlayer {
  return {
    id: crypto.randomUUID(),
    name: `Player ${playerIndex + 1}`,
    color: getColor(playerIndex),
    data: createEmptyPlayer(),
  };
}

// Generate player name from data name (first 8 chars)
export function generatePlayerName(data: PlayerData): string {
  const name = data.name.replace(/\.[^.]+$/, '').slice(0, 8);
  return name || '';
}

// Add a new player
export function addPlayer(player?: ClosestPlayer) {
  // One write: the draft holds the players added earlier in this tick too, so the name counts them
  // and the colours are set on the list as it will be.
  // A given player comes back with the colour of its place, as the list will show it.
  let newPlayer = player;
  setPlayers((list) => {
    newPlayer = newPlayer ? { ...newPlayer, color: getColor(list.length) } : createPlayer(list.length);
    list.push(newPlayer);
    recolor(list);
  });
  // Auto-save a microtask later, as ever (the recordings hold the order storage is written in): it
  // stores the list as this write left it
  queueMicrotask(() => savePlayersToStorage());
  return newPlayer as ClosestPlayer;
}

// Remove a player
export function removePlayer(id: string) {
  // Reassign colors in the same write, so remaining players fill gaps
  setPlayers((list) => {
    const at = list.findIndex((player) => player.id === id);
    if (at !== -1) list.splice(at, 1);
    recolor(list);
  });
  // Auto-save after state update
  queueMicrotask(() => savePlayersToStorage());
}

// Update player data
export function updatePlayer(playerId: string, data: Partial<PlayerData>) {
  let named = false;
  setPlayers((list) => {
    const player = list.find((p) => p.id === playerId);
    if (!player) return;
    player.data = { ...player.data, ...data };
    // Auto-update player name if data has a name
    const autoName = generatePlayerName(player.data);
    if (autoName) {
      player.name = autoName;
      named = true;
    }
  });
  // Save when player name changes
  if (named) queueMicrotask(() => savePlayersToStorage());
}

// Reassign colors after player removal (so colors stay sequential)
export function reassignPlayerColors() {
  setPlayers(recolor);
}

/** Each entry's colour by its place, written on the draft a setter hands over. */
function recolor(list: { color: string }[]) {
  list.forEach((entry, index) => {
    const newColor = getColor(index);
    if (entry.color !== newColor) entry.color = newColor;
  });
}

// ========== Group Mode State ==========

const [groups, writeGroups] = createStore<ClosestGroup[]>([]);
export { groups };

// The groups as the newest write left them, saved form: what saveGroupsToStorage stores (the players'
// note above says why).
let savedGroups: StoredGroup[] = [];
export const setGroups: StoreSetter<ClosestGroup[]> = (change) =>
  writeGroups((draft) => {
    const replaced = change(draft);
    savedGroups = toStoredGroups(Array.isArray(replaced) ? replaced : draft);
    return replaced;
  });

// Which group is "mine" — drives the strategy recommender. Persisted in localStorage.
const MY_GROUP_STORAGE_KEY = 'tpg_closest_my_group';
function loadMyGroupId(): string | null {
  try {
    return localStorage.getItem(MY_GROUP_STORAGE_KEY);
  } catch {
    return null;
  }
}
export const [myGroupId, setMyGroupIdSignal] = createSignal<string | null>(loadMyGroupId());

export function setMyGroupId(id: string | null) {
  setMyGroupIdSignal(id);
  storeMyGroupId(id);
}

function storeMyGroupId(id: string | null) {
  try {
    if (id === null) localStorage.removeItem(MY_GROUP_STORAGE_KEY);
    else localStorage.setItem(MY_GROUP_STORAGE_KEY, id);
  } catch {}
}

function createGroupMember(name: string = ''): ClosestGroupMember {
  return {
    id: crypto.randomUUID(),
    name,
    enabled: true,
    data: createEmptyPlayer(),
  };
}

/** A new one. `index` is its place in the list (see createPlayer). */
export function createGroup(name?: string, index: number = groups.length): ClosestGroup {
  return {
    id: crypto.randomUUID(),
    name: name ?? `Team ${index + 1}`,
    color: getColor(index),
    members: [],
  };
}

export function addGroup(group?: ClosestGroup): ClosestGroup {
  let newGroup = group;
  setGroups((list) => {
    newGroup = newGroup ? { ...newGroup, color: getColor(list.length) } : createGroup(undefined, list.length);
    list.push(newGroup);
    recolor(list);
  });
  queueMicrotask(() => saveGroupsToStorage());
  return newGroup as ClosestGroup;
}

export function removeGroup(id: string) {
  setGroups((list) => {
    const at = list.findIndex((group) => group.id === id);
    if (at !== -1) list.splice(at, 1);
    recolor(list);
  });
  // "Mine" follows by an updater, which gets the newest value (one set earlier in this tick too).
  let wasMine = false;
  setMyGroupIdSignal((mine) => {
    wasMine = mine === id;
    return wasMine ? null : mine;
  });
  if (wasMine) storeMyGroupId(null);
  queueMicrotask(() => saveGroupsToStorage());
}

/** One member, changed on the draft; an id that is gone changes nothing. */
function editMember(groupId: string, memberId: string, change: (member: ClosestGroupMember) => void) {
  setGroups((list) => {
    const member = list.find((g) => g.id === groupId)?.members.find((m) => m.id === memberId);
    if (member) change(member);
  });
  queueMicrotask(() => saveGroupsToStorage());
}

export function renameGroup(id: string, name: string) {
  setGroups((list) => {
    const group = list.find((g) => g.id === id);
    if (group) group.name = name;
  });
  queueMicrotask(() => saveGroupsToStorage());
}

export function addMemberToGroup(groupId: string, member?: ClosestGroupMember): ClosestGroupMember {
  const newMember = member ?? createGroupMember();
  setGroups((list) => {
    list.find((g) => g.id === groupId)?.members.push(newMember);
  });
  queueMicrotask(() => saveGroupsToStorage());
  return newMember;
}

export function removeMemberFromGroup(groupId: string, memberId: string) {
  setGroups((list) => {
    const members = list.find((g) => g.id === groupId)?.members;
    const at = members ? members.findIndex((m) => m.id === memberId) : -1;
    if (members && at !== -1) members.splice(at, 1);
  });
  queueMicrotask(() => saveGroupsToStorage());
}

export function toggleMemberEnabled(groupId: string, memberId: string) {
  editMember(groupId, memberId, (member) => {
    member.enabled = !member.enabled;
  });
}

export function setMemberEnabled(groupId: string, memberId: string, enabled: boolean) {
  editMember(groupId, memberId, (member) => {
    member.enabled = enabled;
  });
}

export function renameMember(groupId: string, memberId: string, name: string) {
  editMember(groupId, memberId, (member) => {
    member.name = name;
  });
}

export function updateMemberData(groupId: string, memberId: string, data: Partial<PlayerData>) {
  editMember(groupId, memberId, (member) => {
    member.data = { ...member.data, ...data };
  });
}

export function reassignGroupColors() {
  setGroups(recolor);
}

// Reset closest state
export function resetClosest() {
  setSinglePlayerData(null);
  setPlayers(() => []);
  setGroups(() => []);
  setMyGroupId(null);
}

// ========== Antipode Calculations ==========

// Calculate antipode of a coordinate (opposite side of Earth): @tpg-kit/geo's (D59, the Hashed TPG
// reads it too), which the store re-exports.
export { getAntipode } from '@tpg-kit/geo';

// ========== LocalStorage Persistence ==========

const PLAYERS_STORAGE_KEY = 'tpg_closest_players';
const GROUPS_STORAGE_KEY = 'tpg_closest_groups';
const ANTIPODE_SETTINGS_KEY = 'tpg_closest_antipode';

interface StoredPlayer {
  id: string;
  name: string;
  // Color is derived from index, not stored
  // For imported data (Discord import): save points inline
  importedPoints?: Array<{ lat: number; lng: number; description?: string }>;
  // Source type to know how to restore
  source?: 'csv' | 'user' | 'community' | null;
  sourceName?: string;
}

interface StoredAntipodeSettings {
  radius: number;
  showZone: boolean;
}

/** The players in the form they are saved in. */
function toStoredPlayers(list: readonly ClosestPlayer[]): StoredPlayer[] {
  return list.map((p) => {
    const stored: StoredPlayer = {
      id: p.id,
      name: p.name,
    };

    // If player has data from import (not loaded via DataSourcePicker), save it inline
    // DataSourcePicker handles its own persistence, so we only need to save import data
    if (p.data.points.length > 0 && p.data.source) {
      stored.importedPoints = p.data.points.map((pt) => ({
        lat: pt.lat,
        lng: pt.lng,
        description: pt.description,
      }));
      stored.source = p.data.source;
      stored.sourceName = p.data.name;
    }

    return stored;
  });
}

// Save players to localStorage: as the newest write left them (savedPlayers), shown yet or not
export function savePlayersToStorage() {
  const timer = startTimer('STORE', 'savePlayersToStorage');
  detectExcessiveCalls('savePlayersToStorage', 5);

  try {
    const serializeTimer = startTimer('STORE', 'savePlayersToStorage:serialize');
    const json = JSON.stringify(savedPlayers);
    serializeTimer.stop({ bytes: json.length });

    localStorage.setItem(PLAYERS_STORAGE_KEY, json);
    timer.stop({ players: savedPlayers.length, bytes: json.length });
  } catch (e) {
    timer.stop({ status: 'error' });
    console.warn('Failed to save players to storage:', e);
  }
}

// Load players from localStorage
export function loadPlayersFromStorage(): boolean {
  const timer = startTimer('STORE', 'loadPlayersFromStorage');

  try {
    const stored = localStorage.getItem(PLAYERS_STORAGE_KEY);
    if (!stored) {
      timer.stop({ status: 'not_found' });
      return false;
    }

    const parseTimer = startTimer('STORE', 'loadPlayersFromStorage:parse');
    const playersData: StoredPlayer[] = JSON.parse(stored);
    parseTimer.stop({ bytes: stored.length });

    if (!Array.isArray(playersData) || playersData.length === 0) {
      timer.stop({ status: 'empty' });
      return false;
    }

    // Restore players with proper structure
    const restoreTimer = startTimer('STORE', 'loadPlayersFromStorage:restore');
    const restoredPlayers: ClosestPlayer[] = playersData.map((p, index) => {
      // If player has imported data, restore it
      const hasImportedData = p.importedPoints && p.importedPoints.length > 0;

      return {
        id: p.id,
        name: p.name,
        color: getColor(index),
        data: hasImportedData
          ? {
              source: p.source || 'csv',
              name: p.sourceName || p.name,
              points: p.importedPoints!,
            }
          : createEmptyPlayer(),
      };
    });
    restoreTimer.stop({ players: restoredPlayers.length });

    setPlayers(() => restoredPlayers);
    timer.stop({ players: restoredPlayers.length, bytes: stored.length });
    return true;
  } catch (e) {
    timer.stop({ status: 'error' });
    console.warn('Failed to load players from storage:', e);
    return false;
  }
}

// Clear players from localStorage
export function clearPlayersFromStorage() {
  try {
    localStorage.removeItem(PLAYERS_STORAGE_KEY);
  } catch (e) {
    console.warn('Failed to clear players from storage:', e);
  }
}

// ---------- Groups persistence ----------

interface StoredGroupMember {
  id: string;
  name: string;
  enabled: boolean;
  source?: 'csv' | 'user' | 'community' | null;
  sourceName?: string;
  discordId?: string;
  points: Array<{ lat: number; lng: number; description?: string }>;
}

interface StoredGroup {
  id: string;
  name: string;
  members: StoredGroupMember[];
}

/** The groups in the form they are saved in. */
function toStoredGroups(list: readonly ClosestGroup[]): StoredGroup[] {
  return list.map((group) => ({
    id: group.id,
    name: group.name,
    members: group.members.map((m) => ({
      id: m.id,
      name: m.name,
      enabled: m.enabled,
      source: m.data.source,
      sourceName: m.data.name,
      discordId: m.data.discordId,
      points: m.data.points.map((p) => ({
        lat: p.lat,
        lng: p.lng,
        description: p.description,
      })),
    })),
  }));
}

// Save groups to localStorage: as the newest write left them (savedGroups), shown yet or not
export function saveGroupsToStorage() {
  const timer = startTimer('STORE', 'saveGroupsToStorage');
  detectExcessiveCalls('saveGroupsToStorage', 5);

  try {
    const json = JSON.stringify(savedGroups);
    localStorage.setItem(GROUPS_STORAGE_KEY, json);
    timer.stop({ groups: savedGroups.length, bytes: json.length });
  } catch (e) {
    timer.stop({ status: 'error' });
    console.warn('Failed to save groups to storage:', e);
  }
}

export function loadGroupsFromStorage(): boolean {
  const timer = startTimer('STORE', 'loadGroupsFromStorage');

  try {
    const stored = localStorage.getItem(GROUPS_STORAGE_KEY);
    if (!stored) {
      timer.stop({ status: 'not_found' });
      return false;
    }

    const groupsData: StoredGroup[] = JSON.parse(stored);
    if (!Array.isArray(groupsData) || groupsData.length === 0) {
      timer.stop({ status: 'empty' });
      return false;
    }

    const restored: ClosestGroup[] = groupsData.map((g, index) => ({
      id: g.id,
      name: g.name,
      color: getColor(index),
      members: (g.members ?? []).map((m) => ({
        id: m.id,
        name: m.name,
        enabled: m.enabled ?? true,
        data: {
          source: m.source ?? null,
          name: m.sourceName ?? m.name,
          discordId: m.discordId,
          points: m.points ?? [],
        },
      })),
    }));

    setGroups(() => restored);
    timer.stop({ groups: restored.length, bytes: stored.length });
    return true;
  } catch (e) {
    timer.stop({ status: 'error' });
    console.warn('Failed to load groups from storage:', e);
    return false;
  }
}

export function clearGroupsFromStorage() {
  try {
    localStorage.removeItem(GROUPS_STORAGE_KEY);
  } catch (e) {
    console.warn('Failed to clear groups from storage:', e);
  }
}

// Save antipode settings to localStorage: the ones given (an effect passes what it read), else the committed ones
export function saveAntipodeSettings(settings: StoredAntipodeSettings = { radius: antipodeRadius(), showZone: showAntipodeZone() }) {
  try {
    localStorage.setItem(ANTIPODE_SETTINGS_KEY, JSON.stringify(settings));
  } catch (e) {
    console.warn('Failed to save antipode settings:', e);
  }
}

// Load antipode settings from localStorage
export function loadAntipodeSettings(): boolean {
  try {
    const stored = localStorage.getItem(ANTIPODE_SETTINGS_KEY);
    if (!stored) return false;

    const settings: StoredAntipodeSettings = JSON.parse(stored);
    if (typeof settings.radius === 'number') {
      setAntipodeRadius(settings.radius);
    }
    if (typeof settings.showZone === 'boolean') {
      setShowAntipodeZone(settings.showZone);
    }
    return true;
  } catch (e) {
    console.warn('Failed to load antipode settings:', e);
    return false;
  }
}
