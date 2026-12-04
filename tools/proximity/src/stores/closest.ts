import { createSignal } from 'solid-js';
import { createStore } from 'solid-js/store';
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

  const current = singlePlayerData();
  if (!current) {
    // Create new dataset with this point
    setSinglePlayerData({
      source: 'user',
      name: 'Custom Dataset',
      points: [newPoint],
    });
  } else {
    // Add to existing dataset
    setSinglePlayerData({
      ...current,
      points: [...current.points, newPoint],
    });
  }
}

// Remove a point from the dataset (single mode)
export function removePointFromDataset(point: Point) {
  const current = singlePlayerData();
  if (!current) return;

  const key = pointKey(point);
  setSinglePlayerData({
    ...current,
    points: current.points.filter((p) => pointKey(p) !== key),
  });

  // Also remove from ignored if it was ignored
  if (singleIgnoredPoints().has(key)) {
    setSingleIgnoredPoints((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  }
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

export const [players, setPlayers] = createStore<ClosestPlayer[]>([]);

// ========== Player CRUD Operations ==========

// Create a new player with empty data
export function createPlayer(): ClosestPlayer {
  const playerIndex = players.length;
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
  const newPlayer = player || createPlayer();
  setPlayers((p) => [...p, newPlayer]);
  // Reassign colors to ensure consistency
  reassignPlayerColors();
  // Auto-save after state update
  queueMicrotask(() => savePlayersToStorage());
  return newPlayer;
}

// Remove a player
export function removePlayer(id: string) {
  setPlayers((p) => p.filter((player) => player.id !== id));
  // Reassign colors so remaining players fill gaps
  reassignPlayerColors();
  // Auto-save after state update
  queueMicrotask(() => savePlayersToStorage());
}

// Update player data
export function updatePlayer(playerId: string, data: Partial<PlayerData>) {
  setPlayers(
    (player) => player.id === playerId,
    'data',
    (prev) => ({ ...prev, ...data }),
  );

  // Auto-update player name if data has a name
  const player = players.find((p) => p.id === playerId);
  if (player) {
    const updatedData = { ...player.data, ...data };
    const autoName = generatePlayerName(updatedData);
    if (autoName) {
      setPlayers((p) => p.id === playerId, 'name', autoName);
      // Save when player name changes
      queueMicrotask(() => savePlayersToStorage());
    }
  }
}

// Reassign colors after player removal (so colors stay sequential)
export function reassignPlayerColors() {
  players.forEach((player, index) => {
    const newColor = getColor(index);
    if (player.color !== newColor) {
      setPlayers((p) => p.id === player.id, 'color', newColor);
    }
  });
}

// ========== Group Mode State ==========

export const [groups, setGroups] = createStore<ClosestGroup[]>([]);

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

export function createGroup(name?: string): ClosestGroup {
  const index = groups.length;
  return {
    id: crypto.randomUUID(),
    name: name ?? `Team ${index + 1}`,
    color: getColor(index),
    members: [],
  };
}

export function addGroup(group?: ClosestGroup): ClosestGroup {
  const newGroup = group ?? createGroup();
  setGroups((g) => [...g, newGroup]);
  reassignGroupColors();
  queueMicrotask(() => saveGroupsToStorage());
  return newGroup;
}

export function removeGroup(id: string) {
  setGroups((g) => g.filter((group) => group.id !== id));
  if (myGroupId() === id) setMyGroupId(null);
  reassignGroupColors();
  queueMicrotask(() => saveGroupsToStorage());
}

export function renameGroup(id: string, name: string) {
  setGroups((g) => g.id === id, 'name', name);
  queueMicrotask(() => saveGroupsToStorage());
}

export function addMemberToGroup(groupId: string, member?: ClosestGroupMember): ClosestGroupMember {
  const newMember = member ?? createGroupMember();
  setGroups(
    (g) => g.id === groupId,
    'members',
    (ms) => [...ms, newMember],
  );
  queueMicrotask(() => saveGroupsToStorage());
  return newMember;
}

export function removeMemberFromGroup(groupId: string, memberId: string) {
  setGroups(
    (g) => g.id === groupId,
    'members',
    (ms) => ms.filter((m) => m.id !== memberId),
  );
  queueMicrotask(() => saveGroupsToStorage());
}

export function toggleMemberEnabled(groupId: string, memberId: string) {
  setGroups(
    (g) => g.id === groupId,
    'members',
    (m) => m.id === memberId,
    'enabled',
    (prev) => !prev,
  );
  queueMicrotask(() => saveGroupsToStorage());
}

export function setMemberEnabled(groupId: string, memberId: string, enabled: boolean) {
  setGroups(
    (g) => g.id === groupId,
    'members',
    (m) => m.id === memberId,
    'enabled',
    enabled,
  );
  queueMicrotask(() => saveGroupsToStorage());
}

export function renameMember(groupId: string, memberId: string, name: string) {
  setGroups(
    (g) => g.id === groupId,
    'members',
    (m) => m.id === memberId,
    'name',
    name,
  );
  queueMicrotask(() => saveGroupsToStorage());
}

export function updateMemberData(groupId: string, memberId: string, data: Partial<PlayerData>) {
  setGroups(
    (g) => g.id === groupId,
    'members',
    (m) => m.id === memberId,
    'data',
    (prev) => ({ ...prev, ...data }),
  );
  queueMicrotask(() => saveGroupsToStorage());
}

export function reassignGroupColors() {
  groups.forEach((group, index) => {
    const newColor = getColor(index);
    if (group.color !== newColor) {
      setGroups((g) => g.id === group.id, 'color', newColor);
    }
  });
}

// Reset closest state
export function resetClosest() {
  setSinglePlayerData(null);
  setPlayers([]);
  setGroups([]);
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

// Save players to localStorage
export function savePlayersToStorage() {
  const timer = startTimer('STORE', 'savePlayersToStorage');
  detectExcessiveCalls('savePlayersToStorage', 5);

  try {
    const playersData: StoredPlayer[] = players.map((p) => {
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

    const serializeTimer = startTimer('STORE', 'savePlayersToStorage:serialize');
    const json = JSON.stringify(playersData);
    serializeTimer.stop({ bytes: json.length });

    localStorage.setItem(PLAYERS_STORAGE_KEY, json);
    timer.stop({ players: players.length, bytes: json.length });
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

    setPlayers(restoredPlayers);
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

export function saveGroupsToStorage() {
  const timer = startTimer('STORE', 'saveGroupsToStorage');
  detectExcessiveCalls('saveGroupsToStorage', 5);

  try {
    const groupsData: StoredGroup[] = groups.map((group) => ({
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

    const json = JSON.stringify(groupsData);
    localStorage.setItem(GROUPS_STORAGE_KEY, json);
    timer.stop({ groups: groups.length, bytes: json.length });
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

    setGroups(restored);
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

// Save antipode settings to localStorage
export function saveAntipodeSettings() {
  try {
    const settings: StoredAntipodeSettings = {
      radius: antipodeRadius(),
      showZone: showAntipodeZone(),
    };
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
