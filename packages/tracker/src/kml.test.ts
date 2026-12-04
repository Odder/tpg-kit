// parseKml reads text that My Maps wraps in CDATA: fast-xml-parser hands
// CDATA back under the parser's cdataPropName, and text() reads it from `__cdata`. No other test
// input has a CDATA name, folder name or value, so this is the one that would notice the option
// renamed: each of them would read as empty. The names are synthetic (D24).
import { describe, expect, it } from 'vitest';
import { parseKml } from './kml';

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml><Document>
  <Folder>
    <name><![CDATA[Round 3]]></name>
    <Placemark>
      <name><![CDATA[ player-a ]]></name>
      <Point><coordinates>20.5,10.25,0</coordinates></Point>
    </Placemark>
    <Placemark>
      <name>a label, not the player</name>
      <ExtendedData><Data name="Username"><value><![CDATA[player-b]]></value></Data></ExtendedData>
      <Point><coordinates>-3.5,40.75,0</coordinates></Point>
    </Placemark>
  </Folder>
</Document></kml>`;

describe('parseKml on CDATA', () => {
  it('reads a CDATA placemark name, folder name and ExtendedData value as their text', () => {
    expect(parseKml(KML)).toEqual([
      { type: 'guess', username: 'player-a', lat: 10.25, lng: 20.5, distance: '', rank: '1', round: 3 },
      { type: 'guess', username: 'player-b', lat: 40.75, lng: -3.5, distance: '', rank: '2', round: 3 },
    ]);
  });
});
