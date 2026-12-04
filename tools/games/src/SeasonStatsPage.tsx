// The season's stats route (tool.ts imports its default): the stat book of the finished
// mystery-gauntlet season by its id. The season and its downloads come from the site's Worker
// (siteApi().seasons), never from the code (D24).
import { SeasonStats } from './season/stats/SeasonStats';

export default function SeasonStatsPage() {
  return <SeasonStats seasonId="mystery-gauntlet-season-1" />;
}
