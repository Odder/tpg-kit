/**
 * Generic simulation result for a participant (team or player)
 */
export interface SimulationParticipant {
  id: string;
  name: string;
  color: string;
}

/**
 * TPG simulation result
 */
export interface TPGResult {
  participant: SimulationParticipant;
  configurationsPlayed: number;
  avgPosition: number;
  avgPoints: number;
  winRate: number;
  podiumRate: number;
  positionDistribution: number[];
}

/**
 * Coverage simulation result
 */
export interface CoverageResult {
  participant: SimulationParticipant;
  totalWins: number;
  landWins: number;
  totalPercent: number;
  landPercent: number;
}

/**
 * Distance simulation result
 */
export interface DistanceResult {
  participant: SimulationParticipant;
  avgDistance: number;
  avgLandDistance: number;
}

/**
 * Gauntlet simulation result
 */
export interface GauntletResult {
  participant: SimulationParticipant;
  gauntletsPlayed: number;
  avgRank: number;
  winRate: number;
  avgRoundsLasted: number;
  rankDistribution: number[];
}
