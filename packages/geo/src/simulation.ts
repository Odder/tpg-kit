/**
 * Shared Monte Carlo simulation utilities for coverage and distance analysis
 */

import { Delaunay } from 'd3-delaunay';
import type { Coordinate } from './types';
import { startTimer, logBatch } from '@tpg-kit/base';
// Land is an injected capability (D31): the app installs its coastline loader with
// setLandLoader(), and loadLandPolygon() below calls it. None installed: land unknown.

/** A synchronous land test: true on land (the geocoder's LandCheck). */
export type LandCheck = (lat: number, lng: number) => boolean;

const noLand = async (): Promise<LandCheck | null> => null;
let landLoader: () => Promise<LandCheck | null> = noLand;

/** Install the loader the simulations get land from (null: none, so land is unknown). */
export function setLandLoader(load: (() => Promise<LandCheck | null>) | null): void {
  landLoader = load ?? noLand;
}

const loadLandCheck = (): Promise<LandCheck | null> => landLoader();

/**
 * Land for the simulations: the app's own coastline (OpenStreetMap, see
 * lib/geo/land.ts) — precise where a tile is loaded, within 500 m elsewhere.
 * Returns null if it can't be loaded: callers treat that as "land unknown",
 * never as "everywhere is land".
 */
export async function loadLandPolygon(): Promise<LandCheck | null> {
  const timer = startTimer('SIMULATION', 'loadLand');
  const land = await loadLandCheck();
  if (!land) console.error('[Simulation] The coastline failed to load — land/sea detection unavailable.');
  timer.stop({ status: land ? 'ok' : 'failed' });
  return land;
}

/** Is the point on land? (false when land is unknown) */
export function isPointOnLand(lat: number, lng: number, land: LandCheck | null): boolean {
  return land ? land(lat, lng) : false;
}

/**
 * Generate a uniformly distributed random point on a sphere
 */
export function randomSpherePoint(): Coordinate {
  const lng = Math.random() * 360 - 180;
  const lat = Math.asin(Math.random() * 2 - 1) * (180 / Math.PI);
  return { lat, lng };
}

/**
 * Calculate haversine distance between two points in km
 */
export function haversineDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Midpoint with associated team/group ID
 */
export interface MidpointWithId {
  lat: number;
  lng: number;
  id: string;
}

/**
 * Result of coverage simulation for a single team
 */
export interface CoverageSimulationResult {
  id: string;
  totalWins: number;
  landWins: number;
  totalPercent: number;
  landPercent: number;
}

/**
 * Result of distance simulation for a single team
 */
export interface DistanceSimulationResult {
  id: string;
  avgDistance: number;
  avgLandDistance: number;
  minDistance: number;
  maxDistance: number;
  samples: number;
  landSamples: number;
}

/**
 * Progress callback type
 */
export type ProgressCallback = (percent: number) => void;

/**
 * Run coverage simulation - determines what % of random points each team "wins"
 * A team wins a point if their nearest midpoint is closer than any other team's nearest midpoint
 */
export async function runCoverageSimulation(
  midpoints: MidpointWithId[],
  sampleCount: number,
  onProgress?: ProgressCallback,
  includeLand: boolean = true,
): Promise<{ results: CoverageSimulationResult[]; totalLandSamples: number }> {
  const timer = startTimer('SIMULATION', 'runCoverageSimulation');

  if (midpoints.length === 0) {
    timer.stop({ status: 'empty' });
    return { results: [], totalLandSamples: 0 };
  }

  // Build Delaunay triangulation for nearest neighbor queries
  const delaunayTimer = startTimer('SIMULATION', 'runCoverageSimulation:delaunay');
  const delaunay = Delaunay.from(
    midpoints,
    (p) => p.lng,
    (p) => p.lat,
  );
  delaunayTimer.stop({ points: midpoints.length });

  // Load land polygon if needed
  onProgress?.(5);
  const landFeats = includeLand ? await loadLandPolygon() : null;

  // Get unique team IDs
  const teamIds = [...new Set(midpoints.map((p) => p.id))];

  // Initialize counters
  const teamStats: Record<string, { totalWins: number; landWins: number }> = {};
  for (const id of teamIds) {
    teamStats[id] = { totalWins: 0, landWins: 0 };
  }

  let landSamplesCount = 0;
  const batchSize = 1000;
  const progressInterval = Math.max(1, Math.floor(sampleCount / 50));

  // Run simulation in batches
  for (let i = 0; i < sampleCount; i += batchSize) {
    const batchEnd = Math.min(i + batchSize, sampleCount);

    for (let j = i; j < batchEnd; j++) {
      const point = randomSpherePoint();

      // Find nearest midpoint (winner)
      const nearestIdx = delaunay.find(point.lng, point.lat);
      const winner = midpoints[nearestIdx];

      if (winner) {
        const stats = teamStats[winner.id];
        if (stats) {
          stats.totalWins++;

          // Check if on land
          if (includeLand && isPointOnLand(point.lat, point.lng, landFeats)) {
            landSamplesCount++;
            stats.landWins++;
          }
        }
      }
    }

    // Update progress
    if (i % progressInterval === 0 || batchEnd === sampleCount) {
      onProgress?.(5 + Math.floor((batchEnd / sampleCount) * 95));
      // Yield to UI thread
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Calculate results
  const results: CoverageSimulationResult[] = [];
  for (const id of teamIds) {
    const stats = teamStats[id];
    results.push({
      id,
      totalWins: stats.totalWins,
      landWins: stats.landWins,
      totalPercent: (stats.totalWins / sampleCount) * 100,
      landPercent: landSamplesCount > 0 ? (stats.landWins / landSamplesCount) * 100 : 0,
    });
  }

  // Sort by total coverage descending
  results.sort((a, b) => b.totalPercent - a.totalPercent);

  logBatch('runCoverageSimulation', sampleCount, timer.elapsed(), { teams: teamIds.length, midpoints: midpoints.length, landSamples: landSamplesCount });
  timer.stop({ samples: sampleCount, teams: teamIds.length, midpoints: midpoints.length, landSamples: landSamplesCount });

  return { results, totalLandSamples: landSamplesCount };
}

/**
 * Run distance simulation - measures average distance from random points to nearest midpoint
 * Lower average = better coverage quality
 */
export async function runDistanceSimulation(
  midpoints: Coordinate[],
  sampleCount: number,
  onProgress?: ProgressCallback,
  includeLand: boolean = true,
): Promise<{
  avgDistance: number;
  avgLandDistance: number;
  minDistance: number;
  maxDistance: number;
  samples: number;
  landSamples: number;
}> {
  const timer = startTimer('SIMULATION', 'runDistanceSimulation');

  if (midpoints.length === 0) {
    timer.stop({ status: 'empty' });
    return {
      avgDistance: Infinity,
      avgLandDistance: Infinity,
      minDistance: Infinity,
      maxDistance: 0,
      samples: 0,
      landSamples: 0,
    };
  }

  // Build Delaunay triangulation
  const delaunayTimer = startTimer('SIMULATION', 'runDistanceSimulation:delaunay');
  const delaunay = Delaunay.from(
    midpoints,
    (p) => p.lng,
    (p) => p.lat,
  );
  delaunayTimer.stop({ points: midpoints.length });

  // Load land polygon if needed
  onProgress?.(5);
  const landFeats = includeLand ? await loadLandPolygon() : null;

  let totalDistance = 0;
  let totalLandDistance = 0;
  let minDistance = Infinity;
  let maxDistance = 0;
  let landSamplesCount = 0;

  const batchSize = 1000;
  const progressInterval = Math.max(1, Math.floor(sampleCount / 50));

  for (let i = 0; i < sampleCount; i += batchSize) {
    const batchEnd = Math.min(i + batchSize, sampleCount);

    for (let j = i; j < batchEnd; j++) {
      const point = randomSpherePoint();

      // Find nearest midpoint
      const nearestIdx = delaunay.find(point.lng, point.lat);
      const nearest = midpoints[nearestIdx];

      if (nearest) {
        const distance = haversineDistance(point.lat, point.lng, nearest.lat, nearest.lng);
        totalDistance += distance;
        minDistance = Math.min(minDistance, distance);
        maxDistance = Math.max(maxDistance, distance);

        // Track land-only stats
        if (includeLand && isPointOnLand(point.lat, point.lng, landFeats)) {
          landSamplesCount++;
          totalLandDistance += distance;
        }
      }
    }

    // Update progress
    if (i % progressInterval === 0 || batchEnd === sampleCount) {
      onProgress?.(5 + Math.floor((batchEnd / sampleCount) * 95));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  logBatch('runDistanceSimulation', sampleCount, timer.elapsed(), { midpoints: midpoints.length, landSamples: landSamplesCount });
  timer.stop({ samples: sampleCount, midpoints: midpoints.length, landSamples: landSamplesCount });

  return {
    avgDistance: totalDistance / sampleCount,
    avgLandDistance: landSamplesCount > 0 ? totalLandDistance / landSamplesCount : Infinity,
    minDistance,
    maxDistance,
    samples: sampleCount,
    landSamples: landSamplesCount,
  };
}

/**
 * Run distance simulation per team - measures average distance for each team's midpoints
 */
export async function runDistanceSimulationPerTeam(
  midpointsByTeam: Map<string, Coordinate[]>,
  sampleCount: number,
  onProgress?: ProgressCallback,
  includeLand: boolean = true,
): Promise<{ results: DistanceSimulationResult[]; landSamples: number }> {
  const teamIds = [...midpointsByTeam.keys()];
  if (teamIds.length === 0) {
    return { results: [], landSamples: 0 };
  }

  // Generate sample points once (shared across all teams)
  onProgress?.(2);
  const samplePoints: Coordinate[] = [];
  for (let i = 0; i < sampleCount; i++) {
    samplePoints.push(randomSpherePoint());
  }

  // Load land polygon
  onProgress?.(5);
  const landFeats = includeLand ? await loadLandPolygon() : null;

  // Pre-calculate which samples are on land
  const landMask: boolean[] = [];
  if (includeLand) {
    for (const point of samplePoints) {
      landMask.push(isPointOnLand(point.lat, point.lng, landFeats));
    }
  }
  const totalLandSamples = landMask.filter(Boolean).length;

  // Build Delaunay for each team and calculate distances
  const results: DistanceSimulationResult[] = [];
  const progressPerTeam = 90 / teamIds.length;

  for (let t = 0; t < teamIds.length; t++) {
    const teamId = teamIds[t];
    const teamMidpoints = midpointsByTeam.get(teamId)!;

    if (teamMidpoints.length === 0) {
      results.push({
        id: teamId,
        avgDistance: Infinity,
        avgLandDistance: Infinity,
        minDistance: Infinity,
        maxDistance: 0,
        samples: sampleCount,
        landSamples: totalLandSamples,
      });
      continue;
    }

    const delaunay = Delaunay.from(
      teamMidpoints,
      (p) => p.lng,
      (p) => p.lat,
    );

    let totalDistance = 0;
    let totalLandDistance = 0;
    let minDistance = Infinity;
    let maxDistance = 0;

    for (let i = 0; i < samplePoints.length; i++) {
      const point = samplePoints[i];
      const nearestIdx = delaunay.find(point.lng, point.lat);
      const nearest = teamMidpoints[nearestIdx];

      if (nearest) {
        const distance = haversineDistance(point.lat, point.lng, nearest.lat, nearest.lng);
        totalDistance += distance;
        minDistance = Math.min(minDistance, distance);
        maxDistance = Math.max(maxDistance, distance);

        if (includeLand && landMask[i]) {
          totalLandDistance += distance;
        }
      }
    }

    results.push({
      id: teamId,
      avgDistance: totalDistance / sampleCount,
      avgLandDistance: totalLandSamples > 0 ? totalLandDistance / totalLandSamples : Infinity,
      minDistance,
      maxDistance,
      samples: sampleCount,
      landSamples: totalLandSamples,
    });

    onProgress?.(5 + Math.floor((t + 1) * progressPerTeam));
    await new Promise((r) => setTimeout(r, 0));
  }

  // Sort by average land distance (lower is better)
  results.sort((a, b) => a.avgLandDistance - b.avgLandDistance);

  return { results, landSamples: totalLandSamples };
}

// ============================================================================
// Team TPG Simulation - Monte Carlo simulation of TPG game configurations
// ============================================================================

/**
 * Team TPG Game Constants
 */
const TPG_EARTH_CIRCUMFERENCE = 40_000; // km
const TPG_PERFECT_THRESHOLD = 0.1; // 100m = 0.1km
const TPG_TIE_THRESHOLD = 0.1; // 100m for ties
const TPG_PERFECT_BONUS = 15_000;
const TPG_PODIUM_BONUSES = [3_000, 2_000, 1_000]; // 1st, 2nd, 3rd
const TPG_ROUNDS_PER_CONFIG = 5;
const TPG_LAND_ROUNDS = 4;
const TPG_WATER_ROUNDS = 1;

/**
 * Aggregated simulation results for a team
 */
export interface TPGSimulationResult {
  teamId: string;
  configurationsPlayed: number;
  avgPosition: number; // Average final position across configurations
  avgPoints: number; // Average total points per configuration
  winRate: number; // % of configurations won (1st place)
  podiumRate: number; // % of configurations in top 3
  avgDistanceToTarget: number; // Average distance to target across all rounds
  totalWins: number;
  totalPodiums: number;
  positionDistribution: number[]; // Count of each position [1st, 2nd, 3rd, ...]
}

/**
 * Calculate distance points according to TPG rules
 * Points = 0.25 * ((C/2) - x) where C = 40,000km, x = distance
 * Max = 5,000 points (at 0km), Min = 0 points (at 20,000km+)
 */
function calculateDistancePoints(distanceKm: number): number {
  const halfCircumference = TPG_EARTH_CIRCUMFERENCE / 2;
  const points = 0.25 * (halfCircumference - distanceKm);
  return Math.max(0, points); // Can't go negative
}

/**
 * Calculate ranking points according to TPG rules
 * Points = 5000 * (p / (T-1)) where p = teams beaten, T = total teams
 */
function calculateRankingPoints(teamsBeaten: number, totalTeams: number): number {
  if (totalTeams <= 1) return 5000; // Only one team, max points
  return 5000 * (teamsBeaten / (totalTeams - 1));
}

/**
 * Calculate bonus points for a position
 * 1st = 3000, 2nd = 2000, 3rd = 1000
 * Ties get full bonus, next position gets next bonus
 */
function calculateBonusPoints(position: number): number {
  if (position <= 0 || position > 3) return 0;
  return TPG_PODIUM_BONUSES[position - 1] || 0;
}

/**
 * Pre-generate pools of land and water points for efficient sampling
 */
function generatePointPools(landFeats: LandCheck | null, landCount: number, waterCount: number): { landPoints: Coordinate[]; waterPoints: Coordinate[] } {
  const landPoints: Coordinate[] = [];
  const waterPoints: Coordinate[] = [];

  // Generate with some buffer since rejection sampling isn't perfect
  const maxAttempts = (landCount + waterCount) * 10;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (landPoints.length >= landCount && waterPoints.length >= waterCount) break;

    const point = randomSpherePoint();
    const isLand = isPointOnLand(point.lat, point.lng, landFeats);

    if (isLand && landPoints.length < landCount) {
      landPoints.push(point);
    } else if (!isLand && waterPoints.length < waterCount) {
      waterPoints.push(point);
    }
  }

  // Fill any remaining slots with random points as fallback
  while (landPoints.length < landCount) {
    landPoints.push(randomSpherePoint());
  }
  while (waterPoints.length < waterCount) {
    waterPoints.push(randomSpherePoint());
  }

  return { landPoints, waterPoints };
}

/**
 * Optimized TPG simulation data structures
 */
interface TeamDelaunayData {
  delaunay: Delaunay<Coordinate>;
  midpoints: Coordinate[];
}

/**
 * Run a single TPG configuration (5 rounds) - optimized version
 * Uses pre-built Delaunay structures and pre-generated target points
 */
function runTPGConfigurationFast(
  teamIds: string[],
  teamDelaunays: Map<string, TeamDelaunayData>,
  targets: Coordinate[], // Pre-generated 5 targets for this config
  totalTeams: number,
): { finalPositions: number[]; totalPoints: number[]; totalDistances: number[] } {
  // Track totals per team (indexed by position in teamIds array for speed)
  const teamTotalPoints = new Array(totalTeams).fill(0);
  const teamTotalDistances = new Array(totalTeams).fill(0);

  // Temporary arrays for each round (reused)
  const distances = new Array(totalTeams);

  // Run each round
  for (let round = 0; round < TPG_ROUNDS_PER_CONFIG; round++) {
    const target = targets[round];

    // Calculate each team's distance to target
    for (let t = 0; t < totalTeams; t++) {
      const teamData = teamDelaunays.get(teamIds[t]);

      if (!teamData) {
        distances[t] = TPG_EARTH_CIRCUMFERENCE / 2;
      } else {
        const nearestIdx = teamData.delaunay.find(target.lng, target.lat);
        const nearest = teamData.midpoints[nearestIdx];
        distances[t] = haversineDistance(target.lat, target.lng, nearest.lat, nearest.lng);
      }
      teamTotalDistances[t] += distances[t];
    }

    // Create sorted indices for ranking
    const sortedIndices = Array.from({ length: totalTeams }, (_, i) => i);
    sortedIndices.sort((a, b) => distances[a] - distances[b]);

    // Calculate positions with tie handling
    const positions = new Array(totalTeams);
    let currentPosition = 1;
    for (let i = 0; i < totalTeams; i++) {
      const idx = sortedIndices[i];
      if (i > 0) {
        const prevIdx = sortedIndices[i - 1];
        if (Math.abs(distances[idx] - distances[prevIdx]) <= TPG_TIE_THRESHOLD) {
          positions[idx] = positions[prevIdx]; // Tie
        } else {
          positions[idx] = currentPosition;
        }
      } else {
        positions[idx] = 1;
      }
      currentPosition++;
    }

    // Score each team
    for (let t = 0; t < totalTeams; t++) {
      const distance = distances[t];
      const position = positions[t];
      const teamsBeaten = totalTeams - position;

      const isPerfect = distance <= TPG_PERFECT_THRESHOLD;
      const distancePoints = calculateDistancePoints(distance);
      const rankingPoints = calculateRankingPoints(teamsBeaten, totalTeams);
      const bonusPoints = isPerfect ? TPG_PERFECT_BONUS : calculateBonusPoints(position);

      teamTotalPoints[t] += distancePoints + rankingPoints + bonusPoints;
    }
  }

  // Calculate final positions based on total points
  const sortedByPoints = Array.from({ length: totalTeams }, (_, i) => i);
  sortedByPoints.sort((a, b) => teamTotalPoints[b] - teamTotalPoints[a]);

  const finalPositions = new Array(totalTeams);
  let currentPos = 1;
  for (let i = 0; i < totalTeams; i++) {
    const idx = sortedByPoints[i];
    if (i > 0) {
      const prevIdx = sortedByPoints[i - 1];
      if (teamTotalPoints[idx] === teamTotalPoints[prevIdx]) {
        finalPositions[idx] = finalPositions[prevIdx]; // Tie
      } else {
        finalPositions[idx] = currentPos;
      }
    } else {
      finalPositions[idx] = 1;
    }
    currentPos++;
  }

  return { finalPositions, totalPoints: teamTotalPoints, totalDistances: teamTotalDistances };
}

/**
 * Run Team TPG Monte Carlo simulation
 * Simulates many configurations (games) and tracks average performance
 */
export async function runTPGSimulation(
  teamMidpoints: Map<string, Coordinate[]>,
  configurationCount: number,
  onProgress?: ProgressCallback,
): Promise<{ results: TPGSimulationResult[]; configurationsRun: number }> {
  const teamIds = [...teamMidpoints.keys()];
  const totalTeams = teamIds.length;

  if (totalTeams < 2) {
    return { results: [], configurationsRun: 0 };
  }

  // Load land polygon
  onProgress?.(2);
  const landFeats = await loadLandPolygon();

  // Build Delaunay triangulations ONCE for all teams
  onProgress?.(5);
  const teamDelaunays = new Map<string, TeamDelaunayData>();
  for (const [teamId, midpoints] of teamMidpoints) {
    if (midpoints.length > 0) {
      teamDelaunays.set(teamId, {
        delaunay: Delaunay.from(
          midpoints,
          (p) => p.lng,
          (p) => p.lat,
        ),
        midpoints,
      });
    }
  }

  // Pre-generate all target points needed
  // Each config needs 4 land + 1 water = 5 points
  onProgress?.(10);
  const totalLandNeeded = configurationCount * TPG_LAND_ROUNDS;
  const totalWaterNeeded = configurationCount * TPG_WATER_ROUNDS;
  const { landPoints, waterPoints } = generatePointPools(landFeats, totalLandNeeded, totalWaterNeeded);

  // Initialize tracking per team
  const teamStats = new Array(totalTeams);
  for (let t = 0; t < totalTeams; t++) {
    teamStats[t] = {
      totalPoints: 0,
      totalPosition: 0,
      totalDistance: 0,
      wins: 0,
      podiums: 0,
      positionCounts: new Array(totalTeams).fill(0),
    };
  }

  // Pre-generate round type patterns (which rounds are land vs water)
  // and shuffle them per configuration
  let landIdx = 0;
  let waterIdx = 0;

  // Run configurations in batches
  const batchSize = 50; // Larger batch for fewer UI updates
  const progressInterval = Math.max(1, Math.floor(configurationCount / 20));

  for (let i = 0; i < configurationCount; i += batchSize) {
    const batchEnd = Math.min(i + batchSize, configurationCount);

    for (let j = i; j < batchEnd; j++) {
      // Generate shuffled round types for this configuration
      const roundTypes: boolean[] = [true, true, true, true, false]; // 4 land, 1 water
      // Fisher-Yates shuffle
      for (let k = roundTypes.length - 1; k > 0; k--) {
        const m = Math.floor(Math.random() * (k + 1));
        [roundTypes[k], roundTypes[m]] = [roundTypes[m], roundTypes[k]];
      }

      // Pick targets for this configuration from pre-generated pools
      const targets: Coordinate[] = [];
      for (let r = 0; r < TPG_ROUNDS_PER_CONFIG; r++) {
        if (roundTypes[r]) {
          targets.push(landPoints[landIdx++ % landPoints.length]);
        } else {
          targets.push(waterPoints[waterIdx++ % waterPoints.length]);
        }
      }

      // Run the configuration
      const { finalPositions, totalPoints, totalDistances } = runTPGConfigurationFast(teamIds, teamDelaunays, targets, totalTeams);

      // Update stats
      for (let t = 0; t < totalTeams; t++) {
        const stats = teamStats[t];
        stats.totalPoints += totalPoints[t];
        stats.totalPosition += finalPositions[t];
        stats.totalDistance += totalDistances[t];

        if (finalPositions[t] <= totalTeams) {
          stats.positionCounts[finalPositions[t] - 1]++;
        }
        if (finalPositions[t] === 1) stats.wins++;
        if (finalPositions[t] <= 3) stats.podiums++;
      }
    }

    // Progress update
    if ((i % progressInterval === 0 || batchEnd === configurationCount) && onProgress) {
      onProgress(10 + Math.floor((batchEnd / configurationCount) * 90));
      await new Promise((r) => setTimeout(r, 0)); // Yield to UI
    }
  }

  // Build results
  const roundsPerConfig = TPG_ROUNDS_PER_CONFIG;
  const results: TPGSimulationResult[] = teamIds.map((teamId, t) => {
    const stats = teamStats[t];
    return {
      teamId,
      configurationsPlayed: configurationCount,
      avgPosition: stats.totalPosition / configurationCount,
      avgPoints: stats.totalPoints / configurationCount,
      winRate: (stats.wins / configurationCount) * 100,
      podiumRate: (stats.podiums / configurationCount) * 100,
      avgDistanceToTarget: stats.totalDistance / (configurationCount * roundsPerConfig),
      totalWins: stats.wins,
      totalPodiums: stats.podiums,
      positionDistribution: stats.positionCounts,
    };
  });

  // Sort by average position (lower is better)
  results.sort((a, b) => a.avgPosition - b.avgPosition);

  return { results, configurationsRun: configurationCount };
}

// ============================================================================
// Closest Point Simulations - For player closest point mode (not midpoints)
// ============================================================================

/**
 * Point with associated participant ID
 */
export interface PointWithId {
  lat: number;
  lng: number;
  id: string;
}

/**
 * Run a single TPG round for closest point mode
 * Each participant's closest point to the target is used
 */
function runClosestTPGRoundFast(
  participantIds: string[],
  participantDelaunays: Map<string, TeamDelaunayData>,
  target: Coordinate,
  totalParticipants: number,
): { positions: number[]; points: number[]; distances: number[] } {
  const distances = new Array(totalParticipants);
  const roundPoints = new Array(totalParticipants).fill(0);

  // Calculate each participant's distance to target (their closest point)
  for (let p = 0; p < totalParticipants; p++) {
    const data = participantDelaunays.get(participantIds[p]);

    if (!data) {
      distances[p] = TPG_EARTH_CIRCUMFERENCE / 2;
    } else {
      const nearestIdx = data.delaunay.find(target.lng, target.lat);
      const nearest = data.midpoints[nearestIdx];
      distances[p] = haversineDistance(target.lat, target.lng, nearest.lat, nearest.lng);
    }
  }

  // Create sorted indices for ranking
  const sortedIndices = Array.from({ length: totalParticipants }, (_, i) => i);
  sortedIndices.sort((a, b) => distances[a] - distances[b]);

  // Calculate positions with tie handling
  const positions = new Array(totalParticipants);
  let currentPosition = 1;
  for (let i = 0; i < totalParticipants; i++) {
    const idx = sortedIndices[i];
    if (i > 0) {
      const prevIdx = sortedIndices[i - 1];
      if (Math.abs(distances[idx] - distances[prevIdx]) <= TPG_TIE_THRESHOLD) {
        positions[idx] = positions[prevIdx]; // Tie
      } else {
        positions[idx] = currentPosition;
      }
    } else {
      positions[idx] = 1;
    }
    currentPosition++;
  }

  // Score each participant
  for (let p = 0; p < totalParticipants; p++) {
    const distance = distances[p];
    const position = positions[p];
    const participantsBeaten = totalParticipants - position;

    const isPerfect = distance <= TPG_PERFECT_THRESHOLD;
    const distancePoints = calculateDistancePoints(distance);
    const rankingPoints = calculateRankingPoints(participantsBeaten, totalParticipants);
    const bonusPoints = isPerfect ? TPG_PERFECT_BONUS : calculateBonusPoints(position);

    roundPoints[p] = distancePoints + rankingPoints + bonusPoints;
  }

  return { positions, points: roundPoints, distances };
}

/**
 * Run TPG simulation for closest point mode
 * 1 round per game, always land, uses each participant's closest point to target
 */
export async function runClosestTPGSimulation(
  participantPoints: Map<string, Coordinate[]>,
  gameCount: number,
  onProgress?: ProgressCallback,
): Promise<{ results: TPGSimulationResult[]; gamesRun: number }> {
  const participantIds = [...participantPoints.keys()];
  const totalParticipants = participantIds.length;

  if (totalParticipants < 2) {
    return { results: [], gamesRun: 0 };
  }

  // Load land polygon
  onProgress?.(2);
  const landFeats = await loadLandPolygon();

  // Build Delaunay triangulations for all participants
  onProgress?.(5);
  const participantDelaunays = new Map<string, TeamDelaunayData>();
  for (const [id, points] of participantPoints) {
    if (points.length > 0) {
      participantDelaunays.set(id, {
        delaunay: Delaunay.from(
          points,
          (p) => p.lng,
          (p) => p.lat,
        ),
        midpoints: points, // Reusing the structure, but these are direct points
      });
    }
  }

  // Pre-generate land points for all games
  onProgress?.(10);
  const { landPoints } = generatePointPools(landFeats, gameCount, 0);

  // Initialize tracking per participant
  const participantStats = new Array(totalParticipants);
  for (let p = 0; p < totalParticipants; p++) {
    participantStats[p] = {
      totalPoints: 0,
      totalPosition: 0,
      totalDistance: 0,
      wins: 0,
      podiums: 0,
      positionCounts: new Array(totalParticipants).fill(0),
    };
  }

  // Run games in batches
  const batchSize = 100;
  const progressInterval = Math.max(1, Math.floor(gameCount / 20));

  for (let i = 0; i < gameCount; i += batchSize) {
    const batchEnd = Math.min(i + batchSize, gameCount);

    for (let j = i; j < batchEnd; j++) {
      const target = landPoints[j % landPoints.length];

      const { positions, points, distances } = runClosestTPGRoundFast(participantIds, participantDelaunays, target, totalParticipants);

      // Update stats - positions are final positions since it's 1 round
      for (let p = 0; p < totalParticipants; p++) {
        const stats = participantStats[p];
        stats.totalPoints += points[p];
        stats.totalPosition += positions[p];
        stats.totalDistance += distances[p];

        if (positions[p] <= totalParticipants) {
          stats.positionCounts[positions[p] - 1]++;
        }
        if (positions[p] === 1) stats.wins++;
        if (positions[p] <= 3) stats.podiums++;
      }
    }

    // Progress update
    if ((i % progressInterval === 0 || batchEnd === gameCount) && onProgress) {
      onProgress(10 + Math.floor((batchEnd / gameCount) * 90));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Build results
  const results: TPGSimulationResult[] = participantIds.map((id, p) => {
    const stats = participantStats[p];
    return {
      teamId: id,
      configurationsPlayed: gameCount,
      avgPosition: stats.totalPosition / gameCount,
      avgPoints: stats.totalPoints / gameCount,
      winRate: (stats.wins / gameCount) * 100,
      podiumRate: (stats.podiums / gameCount) * 100,
      avgDistanceToTarget: stats.totalDistance / gameCount,
      totalWins: stats.wins,
      totalPodiums: stats.podiums,
      positionDistribution: stats.positionCounts,
    };
  });

  // Sort by average position (lower is better)
  results.sort((a, b) => a.avgPosition - b.avgPosition);

  return { results, gamesRun: gameCount };
}

/**
 * Run coverage simulation for closest point mode
 * Uses direct points instead of midpoints
 */
export async function runClosestCoverageSimulation(
  points: PointWithId[],
  sampleCount: number,
  onProgress?: ProgressCallback,
  includeLand: boolean = true,
): Promise<{ results: CoverageSimulationResult[]; totalLandSamples: number }> {
  // Delegate to the existing coverage simulation - it's point-agnostic
  return runCoverageSimulation(
    points.map((p) => ({ lat: p.lat, lng: p.lng, id: p.id })),
    sampleCount,
    onProgress,
    includeLand,
  );
}

/**
 * Run distance simulation for closest point mode (per participant)
 */
export async function runClosestDistanceSimulation(
  pointsByParticipant: Map<string, Coordinate[]>,
  sampleCount: number,
  onProgress?: ProgressCallback,
  includeLand: boolean = true,
): Promise<{ results: DistanceSimulationResult[]; landSamples: number }> {
  // Delegate to existing per-team distance simulation
  return runDistanceSimulationPerTeam(pointsByParticipant, sampleCount, onProgress, includeLand);
}

// ============================================================================
// Gauntlet Simulation - Elimination-based tournament mode
// ============================================================================

/**
 * Gauntlet simulation result
 */
export interface GauntletSimulationResult {
  id: string;
  gauntletsPlayed: number;
  avgRank: number; // Average final rank (1 = best)
  winRate: number; // % of gauntlets won (last standing)
  avgRoundsLasted: number; // Average rounds survived
  rankDistribution: number[]; // Count of each final rank [1st, 2nd, 3rd, ...]
}

/**
 * Run a single gauntlet round - returns index of eliminated participant
 */
function runGauntletRound(activeIndices: number[], participantDelaunays: Map<string, TeamDelaunayData>, participantIds: string[], target: Coordinate): number {
  let worstIdx = activeIndices[0];
  let worstDistance = -1;

  for (const idx of activeIndices) {
    const data = participantDelaunays.get(participantIds[idx]);
    let distance: number;

    if (!data) {
      distance = TPG_EARTH_CIRCUMFERENCE / 2;
    } else {
      const nearestPointIdx = data.delaunay.find(target.lng, target.lat);
      const nearest = data.midpoints[nearestPointIdx];
      distance = haversineDistance(target.lat, target.lng, nearest.lat, nearest.lng);
    }

    if (distance > worstDistance) {
      worstDistance = distance;
      worstIdx = idx;
    }
  }

  return worstIdx;
}

/**
 * Run a single gauntlet tournament
 * Pattern: 4 land rounds, 1 water round, repeat
 * Each round eliminates 1 participant (worst distance)
 * Returns array of ranks (1 = last standing, 2 = second to last, etc.)
 */
function runSingleGauntlet(
  participantIds: string[],
  participantDelaunays: Map<string, TeamDelaunayData>,
  landPoints: Coordinate[],
  waterPoints: Coordinate[],
  landStartIdx: number,
  waterStartIdx: number,
): { ranks: number[]; roundsLasted: number[] } {
  const totalParticipants = participantIds.length;
  const ranks = new Array(totalParticipants).fill(0);
  const roundsLasted = new Array(totalParticipants).fill(0);

  // Track active participants
  const activeIndices = Array.from({ length: totalParticipants }, (_, i) => i);

  let roundNumber = 0;
  let landIdx = landStartIdx;
  let waterIdx = waterStartIdx;
  let eliminationRank = totalParticipants; // Start from last place

  while (activeIndices.length > 1) {
    // Determine if this round is land or water (4 land, 1 water pattern)
    const roundInCycle = roundNumber % 5;
    const isLand = roundInCycle < 4;

    // Get target point
    const target = isLand ? landPoints[landIdx++ % landPoints.length] : waterPoints[waterIdx++ % waterPoints.length];

    // Find and eliminate worst performer
    const eliminatedIdx = runGauntletRound(activeIndices, participantDelaunays, participantIds, target);

    // Record rounds lasted for all still-active participants
    for (const idx of activeIndices) {
      roundsLasted[idx] = roundNumber + 1;
    }

    // Remove eliminated participant and assign rank
    const eliminatedArrayIdx = activeIndices.indexOf(eliminatedIdx);
    activeIndices.splice(eliminatedArrayIdx, 1);
    ranks[eliminatedIdx] = eliminationRank--;

    roundNumber++;
  }

  // Last standing gets 1st place
  if (activeIndices.length === 1) {
    ranks[activeIndices[0]] = 1;
    roundsLasted[activeIndices[0]] = roundNumber;
  }

  return { ranks, roundsLasted };
}

/**
 * Run Gauntlet simulation for midpoint mode (Team TPG)
 * Uses team midpoints for distance calculation
 */
export async function runGauntletSimulation(
  teamMidpoints: Map<string, Coordinate[]>,
  gauntletCount: number,
  onProgress?: ProgressCallback,
): Promise<{ results: GauntletSimulationResult[]; gauntletsRun: number }> {
  const teamIds = [...teamMidpoints.keys()];
  const totalTeams = teamIds.length;

  if (totalTeams < 2) {
    return { results: [], gauntletsRun: 0 };
  }

  // Load land polygon
  onProgress?.(2);
  const landFeats = await loadLandPolygon();

  // Build Delaunay triangulations for all teams
  onProgress?.(5);
  const teamDelaunays = new Map<string, TeamDelaunayData>();
  for (const [teamId, midpoints] of teamMidpoints) {
    if (midpoints.length > 0) {
      teamDelaunays.set(teamId, {
        delaunay: Delaunay.from(
          midpoints,
          (p) => p.lng,
          (p) => p.lat,
        ),
        midpoints,
      });
    }
  }

  // Pre-generate points
  // Max rounds per gauntlet = totalTeams - 1
  // Need roughly 80% land, 20% water based on 4:1 pattern
  const maxRoundsPerGauntlet = totalTeams - 1;
  const totalRoundsNeeded = gauntletCount * maxRoundsPerGauntlet;
  const landNeeded = Math.ceil(totalRoundsNeeded * 0.85); // Buffer
  const waterNeeded = Math.ceil(totalRoundsNeeded * 0.25);

  onProgress?.(10);
  const { landPoints, waterPoints } = generatePointPools(landFeats, landNeeded, waterNeeded);

  // Initialize stats per team
  const teamStats = new Array(totalTeams);
  for (let t = 0; t < totalTeams; t++) {
    teamStats[t] = {
      totalRank: 0,
      totalRoundsLasted: 0,
      wins: 0,
      rankCounts: new Array(totalTeams).fill(0),
    };
  }

  // Run gauntlets
  const batchSize = 50;
  const progressInterval = Math.max(1, Math.floor(gauntletCount / 20));
  let landIdx = 0;
  let waterIdx = 0;

  for (let i = 0; i < gauntletCount; i += batchSize) {
    const batchEnd = Math.min(i + batchSize, gauntletCount);

    for (let j = i; j < batchEnd; j++) {
      const { ranks, roundsLasted } = runSingleGauntlet(teamIds, teamDelaunays, landPoints, waterPoints, landIdx, waterIdx);

      // Update indices for next gauntlet
      landIdx += Math.ceil((totalTeams - 1) * 0.8);
      waterIdx += Math.ceil((totalTeams - 1) * 0.2);

      // Update stats
      for (let t = 0; t < totalTeams; t++) {
        const stats = teamStats[t];
        stats.totalRank += ranks[t];
        stats.totalRoundsLasted += roundsLasted[t];
        if (ranks[t] === 1) stats.wins++;
        if (ranks[t] >= 1 && ranks[t] <= totalTeams) {
          stats.rankCounts[ranks[t] - 1]++;
        }
      }
    }

    // Progress update
    if ((i % progressInterval === 0 || batchEnd === gauntletCount) && onProgress) {
      onProgress(10 + Math.floor((batchEnd / gauntletCount) * 90));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Build results
  const results: GauntletSimulationResult[] = teamIds.map((teamId, t) => {
    const stats = teamStats[t];
    return {
      id: teamId,
      gauntletsPlayed: gauntletCount,
      avgRank: stats.totalRank / gauntletCount,
      winRate: (stats.wins / gauntletCount) * 100,
      avgRoundsLasted: stats.totalRoundsLasted / gauntletCount,
      rankDistribution: stats.rankCounts,
    };
  });

  // Sort by average rank (lower is better)
  results.sort((a, b) => a.avgRank - b.avgRank);

  return { results, gauntletsRun: gauntletCount };
}

/**
 * Run Gauntlet simulation for closest point mode
 * Uses each participant's closest point for distance calculation
 */
export async function runClosestGauntletSimulation(
  participantPoints: Map<string, Coordinate[]>,
  gauntletCount: number,
  onProgress?: ProgressCallback,
): Promise<{ results: GauntletSimulationResult[]; gauntletsRun: number }> {
  // Uses the same logic as team gauntlet, just with direct points
  return runGauntletSimulation(participantPoints, gauntletCount, onProgress);
}
