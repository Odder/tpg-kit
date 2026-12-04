// The Season Explorer's route (tool.ts imports its default): the explorer of the finished
// mystery-gauntlet season by its id. The season itself comes from the site's Worker
// (siteApi().seasons), never from the code: it names real players (D24).
import { SeasonExplorer } from './season/SeasonExplorer';

export default function SeasonExplorerPage() {
  return <SeasonExplorer seasonId="mystery-gauntlet-season-1" />;
}
