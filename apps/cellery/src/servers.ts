// The community Discord servers this site knows (D47, D49), which @tpg-kit/base's
// createServerRegistry takes. The site uses it on the Worker; on the mock, the mock's
// servers. One server's public name is also a name in the alias map: it stays here, in this one
// file, as the owner approved (D49). The guild ids are
// public infrastructure ids, allowed in this file only (D18).

import type { TpgServer } from '@tpg-kit/base';

export const TPG_SERVERS: TpgServer[] = [
  {
    id: '730647011497607220',
    label: 'CG',
    name: 'Chicago Geographer (CGcord)',
    aliases: ['cg', 'cgcord', 'cg cord', 'chicago geographer', 'chicago geographer (cgcord)'],
  },
  {
    id: '851583874768044052',
    label: 'US',
    name: 'USA GeoGuessr Community',
    aliases: ['us', 'usa', 'us tpg', 'ustpg', 'tpg us', 'usa geoguessr community'],
  },
  {
    id: '1010515507373420595',
    label: 'AU',
    name: 'Australian GeoGuessr Community',
    aliases: ['au', 'aus', 'australia', 'au tpg', 'aus tpg', 'austpg', 'tpg au'],
  },
  {
    id: '1031527809266495549',
    label: 'DGG',
    name: 'Deutschsprachiger GeoGuessr',
    aliases: ['dgg', 'dgg tpg', 'dggtpg', 'tpg dgg', 'deutschsprachiger geoguessr'],
  },
  {
    // Where the TPG bot is tried out. Pickers only list servers you're in, so
    // nobody else sees it.
    id: '1476896846239633642',
    label: 'TPG Bot Test',
    aliases: ['tpg bot test'],
  },
];
