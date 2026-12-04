// Characterisation tests: they pin what the writer does today. Where the output looks wrong, the
// test says so ("noted") and pins it as it is: fixing it is a change of its own.
import { describe, expect, it } from 'vitest';
import { competitionKML, type KmlFinisher, type RoundKML } from './writer';

const PIN = 'https://www.gstatic.com/mapspro/images/stock/503-wht-blank_maps.png';
const HOTSPOT = '<hotSpot x="32" xunits="pixels" y="64" yunits="insetPixels"/>';

// The shared styles every document carries, in this order: the black location pin (no hotspot),
// the black line target, then the finisher pins for 1st, 2nd and 3rd place and for the rest.
const STYLES = [
  `    <Style id="icon-1502-000000-normal"><IconStyle><color>ff000000</color><scale>1</scale><Icon><href>${PIN}</href></Icon></IconStyle><LabelStyle><scale>0</scale></LabelStyle></Style>`,
  `    <Style id="icon-1502-000000-highlight"><IconStyle><color>ff000000</color><scale>1</scale><Icon><href>${PIN}</href></Icon></IconStyle><LabelStyle><scale>1</scale></LabelStyle></Style>`,
  `    <StyleMap id="icon-1502-000000"><Pair><key>normal</key><styleUrl>#icon-1502-000000-normal</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#icon-1502-000000-highlight</styleUrl></Pair></StyleMap>`,
  `    <Style id="line-1521-000000-normal"><LineStyle><color>ff000000</color><width>3</width></LineStyle></Style>`,
  `    <Style id="line-1521-000000-highlight"><LineStyle><color>ff000000</color><width>4.5</width></LineStyle></Style>`,
  `    <StyleMap id="line-1521-000000"><Pair><key>normal</key><styleUrl>#line-1521-000000-normal</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#line-1521-000000-highlight</styleUrl></Pair></StyleMap>`,
  `    <Style id="icon-1899-FBC02D-normal"><IconStyle><color>ff2dc0fb</color><scale>1</scale><Icon><href>${PIN}</href></Icon>${HOTSPOT}</IconStyle><LabelStyle><scale>0</scale></LabelStyle></Style>`,
  `    <Style id="icon-1899-FBC02D-highlight"><IconStyle><color>ff2dc0fb</color><scale>1</scale><Icon><href>${PIN}</href></Icon>${HOTSPOT}</IconStyle><LabelStyle><scale>1</scale></LabelStyle></Style>`,
  `    <StyleMap id="icon-1899-FBC02D"><Pair><key>normal</key><styleUrl>#icon-1899-FBC02D-normal</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#icon-1899-FBC02D-highlight</styleUrl></Pair></StyleMap>`,
  `    <Style id="icon-1899-757575-normal"><IconStyle><color>ff757575</color><scale>1</scale><Icon><href>${PIN}</href></Icon>${HOTSPOT}</IconStyle><LabelStyle><scale>0</scale></LabelStyle></Style>`,
  `    <Style id="icon-1899-757575-highlight"><IconStyle><color>ff757575</color><scale>1</scale><Icon><href>${PIN}</href></Icon>${HOTSPOT}</IconStyle><LabelStyle><scale>1</scale></LabelStyle></Style>`,
  `    <StyleMap id="icon-1899-757575"><Pair><key>normal</key><styleUrl>#icon-1899-757575-normal</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#icon-1899-757575-highlight</styleUrl></Pair></StyleMap>`,
  `    <Style id="icon-1899-795548-normal"><IconStyle><color>ff485579</color><scale>1</scale><Icon><href>${PIN}</href></Icon>${HOTSPOT}</IconStyle><LabelStyle><scale>0</scale></LabelStyle></Style>`,
  `    <Style id="icon-1899-795548-highlight"><IconStyle><color>ff485579</color><scale>1</scale><Icon><href>${PIN}</href></Icon>${HOTSPOT}</IconStyle><LabelStyle><scale>1</scale></LabelStyle></Style>`,
  `    <StyleMap id="icon-1899-795548"><Pair><key>normal</key><styleUrl>#icon-1899-795548-normal</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#icon-1899-795548-highlight</styleUrl></Pair></StyleMap>`,
  `    <Style id="icon-1899-0288D1-normal"><IconStyle><color>ffd18802</color><scale>1</scale><Icon><href>${PIN}</href></Icon>${HOTSPOT}</IconStyle><LabelStyle><scale>0</scale></LabelStyle></Style>`,
  `    <Style id="icon-1899-0288D1-highlight"><IconStyle><color>ffd18802</color><scale>1</scale><Icon><href>${PIN}</href></Icon>${HOTSPOT}</IconStyle><LabelStyle><scale>1</scale></LabelStyle></Style>`,
  `    <StyleMap id="icon-1899-0288D1"><Pair><key>normal</key><styleUrl>#icon-1899-0288D1-normal</styleUrl></Pair><Pair><key>highlight</key><styleUrl>#icon-1899-0288D1-highlight</styleUrl></Pair></StyleMap>`,
];

/** The whole document the writer makes, given its (already escaped) name and its body lines. */
function documentOf(name: string, body: string[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${name}</name>`,
    ...STYLES,
    ...body,
    '  </Document>',
    '</kml>',
  ].join('\n');
}

/** A one-round document's body: its folder's lines. */
function bodyOf(kml: string): string[] {
  const lines = kml.split('\n');
  return lines.slice(4 + STYLES.length, -2);
}

/** "Round 1": point mode, no targets unless `extra` gives some, and these rows. */
function round(rows: KmlFinisher[], extra: Partial<RoundKML> = {}): RoundKML {
  return { label: 'Round 1', mode: 'point', targets: [], rows, ...extra };
}

/** One finisher's placemark lines, as the writer writes them without images. */
function finisherLines(name: string, description: string, style: string, coordinates: string): string[] {
  return [
    '    <Placemark>',
    `      <name>${name}</name>`,
    `      <description><![CDATA[${description}]]></description>`,
    `      <styleUrl>${style}</styleUrl>`,
    `      <Point><coordinates>${coordinates}</coordinates></Point>`,
    '    </Placemark>',
  ];
}

/** The numbers in every <coordinates> element: [element][point] = [lng, lat, alt]. */
function coordinatesIn(kml: string): number[][][] {
  return [...kml.matchAll(/<coordinates>([^<]*)<\/coordinates>/g)].map((m) => m[1].split(' ').map((point) => point.split(',').map(Number)));
}

const FIRST = '#icon-1899-FBC02D';
const SECOND = '#icon-1899-757575';
const THIRD = '#icon-1899-795548';
const OTHERS = '#icon-1899-0288D1';
const LOCATION = '#icon-1502-000000';
const LINE = '#line-1521-000000';

describe('competitionKML', () => {
  it('writes a small document exactly', () => {
    const kml = competitionKML('Game 1', [
      {
        label: 'Round 1',
        mode: 'point',
        targets: [{ coord: { lat: 10, lng: 20 } }],
        rows: [
          { name: 'player-a', coord: { lat: 10.5, lng: 20.25 }, distanceKm: 61.7, rank: 1 },
          { name: 'player-b', coord: { lat: -1.25, lng: 30 }, distanceKm: 1512.49, rank: 2 },
        ],
      },
    ]);
    expect(kml).toBe(
      [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<kml xmlns="http://www.opengis.net/kml/2.2">',
        '  <Document>',
        '    <name>Game 1</name>',
        ...STYLES,
        '    <Folder><name>Round 1</name>',
        '    <Placemark>',
        '      <name>10.00000, 20.00000</name>',
        '      <description><![CDATA[10.00000, 20.00000]]></description>',
        '      <styleUrl>#icon-1502-000000</styleUrl>',
        '      <Point><coordinates>20,10,0</coordinates></Point>',
        '    </Placemark>',
        '    <Placemark>',
        '      <name>player-a</name>',
        '      <description><![CDATA[10.500000, 20.250000 | 62 km]]></description>',
        '      <styleUrl>#icon-1899-FBC02D</styleUrl>',
        '      <Point><coordinates>20.25,10.5,0</coordinates></Point>',
        '    </Placemark>',
        '    <Placemark>',
        '      <name>player-b</name>',
        '      <description><![CDATA[-1.250000, 30.000000 | 1512 km]]></description>',
        '      <styleUrl>#icon-1899-757575</styleUrl>',
        '      <Point><coordinates>30,-1.25,0</coordinates></Point>',
        '    </Placemark>',
        '    </Folder>',
        '  </Document>',
        '</kml>',
      ].join('\n'),
    );
  });

  it('writes one folder per round, in order, each with its targets before its finishers', () => {
    const kml = competitionKML('Game 1', [
      round([{ name: 'player-a', coord: { lat: 1, lng: 2 }, distanceKm: 3, rank: 1 }], {
        label: 'Round 1',
        targets: [{ coord: { lat: 5, lng: 6 } }, { coord: { lat: 7, lng: 8 } }],
      }),
      round([], { label: 'Round 2', targets: [{ coord: { lat: -5, lng: -6 } }] }),
    ]);
    expect(kml).toBe(
      documentOf('Game 1', [
        '    <Folder><name>Round 1</name>',
        ...finisherLines('5.00000, 6.00000', '5.00000, 6.00000', LOCATION, '6,5,0'),
        ...finisherLines('7.00000, 8.00000', '7.00000, 8.00000', LOCATION, '8,7,0'),
        ...finisherLines('player-a', '1.000000, 2.000000 | 3 km', FIRST, '2,1,0'),
        '    </Folder>',
        '    <Folder><name>Round 2</name>',
        ...finisherLines('-5.00000, -6.00000', '-5.00000, -6.00000', LOCATION, '-6,-5,0'),
        '    </Folder>',
      ]),
    );
  });

  describe('finishers', () => {
    it('get the pins for 1st, 2nd and 3rd place for ranks 1 to 3, and the blue pin for any other rank', () => {
      const ranks = [1, 2, 3, 4, 17, 0, -1];
      const rows = ranks.map((rank, i) => ({ name: `player-${i}`, coord: { lat: 0, lng: 0 }, distanceKm: 0, rank }));
      const kml = competitionKML('Game 1', [round(rows)]);
      // A placemark's styleUrl is on a line of its own (the StyleMaps' are inline).
      const styles = [...kml.matchAll(/\n {6}<styleUrl>([^<]+)<\/styleUrl>/g)].map((m) => m[1]);
      expect(styles).toEqual([FIRST, SECOND, THIRD, OTHERS, OTHERS, OTHERS, OTHERS]);
    });

    it('are written in the order given: the writer does not sort them by rank', () => {
      const kml = competitionKML('Game 1', [
        round([
          { name: 'player-c', coord: { lat: 0, lng: 0 }, distanceKm: 30, rank: 3 },
          { name: 'player-a', coord: { lat: 0, lng: 0 }, distanceKm: 10, rank: 1 },
          { name: 'player-b', coord: { lat: 0, lng: 0 }, distanceKm: 20, rank: 2 },
        ]),
      ]);
      const names = [...kml.matchAll(/<Placemark>\n {6}<name>([^<]*)<\/name>/g)].map((m) => m[1]);
      expect(names).toEqual(['player-c', 'player-a', 'player-b']);
    });

    it('are described as "lat, lng | N km": 6 decimals, the distance rounded to whole km', () => {
      const distances = [0, 0.49, 0.5, 2.5, 1234.5, 20015.1];
      const kml = competitionKML('Game 1', [
        round(
          distances.map((distanceKm) => ({
            name: 'player-a',
            coord: { lat: 12.3456789, lng: -98.7654321 },
            distanceKm,
            rank: 1,
          })),
        ),
      ]);
      const descriptions = [...kml.matchAll(/<description><!\[CDATA\[([^\]]*)\]\]><\/description>/g)].map((m) => m[1]);
      expect(descriptions).toEqual([
        '12.345679, -98.765432 | 0 km',
        '12.345679, -98.765432 | 0 km',
        '12.345679, -98.765432 | 1 km',
        '12.345679, -98.765432 | 3 km',
        '12.345679, -98.765432 | 1235 km',
        '12.345679, -98.765432 | 20015 km',
      ]);
    });
  });

  describe('coordinates', () => {
    it('name a target by its coordinates to 5 decimals', () => {
      const kml = competitionKML('Game 1', [round([], { targets: [{ coord: { lat: 51.123456789, lng: -0.5 } }] })]);
      expect(bodyOf(kml)).toEqual([
        '    <Folder><name>Round 1</name>',
        ...finisherLines('51.12346, -0.50000', '51.12346, -0.50000', LOCATION, '-0.5,51.123456789,0'),
        '    </Folder>',
      ]);
    });

    it('are written in <coordinates> as JavaScript prints the number, exponent form included (noted)', () => {
      // A tiny value comes out as "1e-7". xsd:double allows that, but it's not how other KML
      // writers print it.
      const kml = competitionKML('Game 1', [round([{ name: 'player-a', coord: { lat: 0.25, lng: 1e-7 }, distanceKm: 0, rank: 1 }])]);
      expect(kml).toContain('<Point><coordinates>1e-7,0.25,0</coordinates></Point>');
      expect(kml).toContain('<description><![CDATA[0.250000, 0.000000 | 0 km]]></description>');
    });
  });

  describe('empty inputs', () => {
    it('no rounds: the styles, then an empty line where the folders would be', () => {
      expect(competitionKML('Game 1', [])).toBe(documentOf('Game 1', ['']));
    });

    it('an empty name, label and finisher name: empty <name> elements', () => {
      const kml = competitionKML('', [round([{ name: '', coord: { lat: 0, lng: 0 }, distanceKm: 0, rank: 1 }], { label: '' })]);
      expect(kml).toBe(documentOf('', ['    <Folder><name></name>', ...finisherLines('', '0.000000, 0.000000 | 0 km', FIRST, '0,0,0'), '    </Folder>']));
    });

    it('a round without targets or finishers: an empty folder', () => {
      const kml = competitionKML('Game 1', [round([])]);
      expect(bodyOf(kml)).toEqual(['    <Folder><name>Round 1</name>', '    </Folder>']);
    });

    it('empty data and no image URLs: no ExtendedData, no images', () => {
      const kml = competitionKML('Game 1', [round([{ name: 'player-a', coord: { lat: 0, lng: 0 }, distanceKm: 0, rank: 1, imageUrls: [], data: {} }])], true);
      expect(bodyOf(kml)).toEqual([
        '    <Folder><name>Round 1</name>',
        ...finisherLines('player-a', '0.000000, 0.000000 | 0 km', FIRST, '0,0,0'),
        '    </Folder>',
      ]);
    });
  });

  describe('XML-special characters', () => {
    it('escapes & < > and " in names, labels and ExtendedData; \' is left as it is', () => {
      const kml = competitionKML(`Game & <1> "A" 'b'`, [
        round(
          [
            {
              name: `player-a & <b> "c" 'd'`,
              coord: { lat: 0, lng: 0 },
              distanceKm: 0,
              rank: 1,
              data: { [`Team & "1"`]: `<A> & 'B'` },
            },
          ],
          { label: `Round <1> & "2" 'c'` },
        ),
      ]);
      expect(kml).toBe(
        documentOf(`Game &amp; &lt;1&gt; &quot;A&quot; 'b'`, [
          `    <Folder><name>Round &lt;1&gt; &amp; &quot;2&quot; 'c'</name>`,
          '    <Placemark>',
          `      <name>player-a &amp; &lt;b&gt; &quot;c&quot; 'd'</name>`,
          '      <description><![CDATA[0.000000, 0.000000 | 0 km]]></description>',
          `      <ExtendedData><Data name="Team &amp; &quot;1&quot;"><value>&lt;A&gt; &amp; 'B'</value></Data></ExtendedData>`,
          '      <styleUrl>#icon-1899-FBC02D</styleUrl>',
          '      <Point><coordinates>0,0,0</coordinates></Point>',
          '    </Placemark>',
          '    </Folder>',
        ]),
      );
    });

    it('descriptions are CDATA: an image URL goes in raw, only "]]>" is broken up', () => {
      // A description is made from coordinates and the distance; the only caller text in one is
      // an image URL. In gx_media_links the same URL is XML-escaped.
      const url = `https://example.invalid/a.png?x=1&y=<2>'3'&z=]]>`;
      const kml = competitionKML('Game 1', [round([{ name: 'player-a', coord: { lat: 0, lng: 0 }, distanceKm: 0, rank: 1, imageUrls: [url] }])], true);
      expect(kml).toContain(
        `<description><![CDATA[0.000000, 0.000000 | 0 km<br/><img src="https://example.invalid/a.png?x=1&y=<2>'3'&z=]]&gt;" width="400"/>]]></description>`,
      );
      expect(kml).toContain(`<Data name="gx_media_links"><value>https://example.invalid/a.png?x=1&amp;y=&lt;2&gt;'3'&amp;z=]]&gt;</value></Data>`);
    });

    it('a " in an image URL ends the balloon HTML\'s src attribute early (noted; the KML stays well-formed)', () => {
      const kml = competitionKML(
        'Game 1',
        [
          round([
            {
              name: 'player-a',
              coord: { lat: 0, lng: 0 },
              distanceKm: 0,
              rank: 1,
              imageUrls: ['https://example.invalid/a"b.png'],
            },
          ]),
        ],
        true,
      );
      expect(kml).toContain('<img src="https://example.invalid/a"b.png" width="400"/>');
      expect(kml).toContain('<value>https://example.invalid/a&quot;b.png</value>');
    });

    it('control characters pass through as they are (noted: not allowed in XML 1.0)', () => {
      const bell = String.fromCharCode(7);
      const kml = competitionKML(`Game${bell}1`, []);
      expect(kml).toContain(`    <name>Game${bell}1</name>`);
    });
  });

  it('writes Unicode as it is (the document says UTF-8)', () => {
    const kml = competitionKML('Spiel 1 — 東京', [
      round([{ name: 'player-ä 🏁', coord: { lat: 0, lng: 0 }, distanceKm: 0, rank: 1, data: { Ort: 'Zürich 🗺️' } }], { label: 'Round 1 — Place 1 ✓' }),
    ]);
    expect(kml).toBe(
      documentOf('Spiel 1 — 東京', [
        '    <Folder><name>Round 1 — Place 1 ✓</name>',
        '    <Placemark>',
        '      <name>player-ä 🏁</name>',
        '      <description><![CDATA[0.000000, 0.000000 | 0 km]]></description>',
        '      <ExtendedData><Data name="Ort"><value>Zürich 🗺️</value></Data></ExtendedData>',
        '      <styleUrl>#icon-1899-FBC02D</styleUrl>',
        '      <Point><coordinates>0,0,0</coordinates></Point>',
        '    </Placemark>',
        '    </Folder>',
      ]),
    );
  });

  describe('images and ExtendedData', () => {
    const finisher: KmlFinisher = {
      name: 'player-a',
      coord: { lat: 1, lng: 2 },
      distanceKm: 3,
      rank: 1,
      imageUrls: ['https://example.invalid/1.png', 'https://example.invalid/2.png'],
      data: { Round: '1', Target: 'Place 1' },
    };

    it('leaves the images out by default, and keeps the data', () => {
      expect(bodyOf(competitionKML('Game 1', [round([finisher])]))).toEqual([
        '    <Folder><name>Round 1</name>',
        '    <Placemark>',
        '      <name>player-a</name>',
        '      <description><![CDATA[1.000000, 2.000000 | 3 km]]></description>',
        '      <ExtendedData><Data name="Round"><value>1</value></Data><Data name="Target"><value>Place 1</value></Data></ExtendedData>',
        '      <styleUrl>#icon-1899-FBC02D</styleUrl>',
        '      <Point><coordinates>2,1,0</coordinates></Point>',
        '    </Placemark>',
        '    </Folder>',
      ]);
    });

    it('with images: <img> tags in the description, and the URLs in gx_media_links, joined by spaces', () => {
      // Joined by spaces, so a URL with a space in it would read as two (noted).
      expect(bodyOf(competitionKML('Game 1', [round([finisher])], true))).toEqual([
        '    <Folder><name>Round 1</name>',
        '    <Placemark>',
        '      <name>player-a</name>',
        '      <description><![CDATA[1.000000, 2.000000 | 3 km<br/><img src="https://example.invalid/1.png" width="400"/><br/><img src="https://example.invalid/2.png" width="400"/>]]></description>',
        '      <ExtendedData><Data name="Round"><value>1</value></Data><Data name="Target"><value>Place 1</value></Data><Data name="gx_media_links"><value>https://example.invalid/1.png https://example.invalid/2.png</value></Data></ExtendedData>',
        '      <styleUrl>#icon-1899-FBC02D</styleUrl>',
        '      <Point><coordinates>2,1,0</coordinates></Point>',
        '    </Placemark>',
        '    </Folder>',
      ]);
    });

    it('with images but a finisher without imageUrls: nothing extra', () => {
      const { imageUrls: _, ...plain } = finisher;
      expect(competitionKML('Game 1', [round([plain])], true)).toBe(competitionKML('Game 1', [round([plain])]));
    });
  });

  describe('targets by mode', () => {
    const a = { lat: 0, lng: 0 };
    const b = { lat: 0, lng: 1 };
    const targetIn = (mode: RoundKML['mode'], target: RoundKML['targets'][number], circleRadius?: number) =>
      bodyOf(competitionKML('Game 1', [round([], { mode, targets: [target], circleRadius })]));
    const pin = ['    <Folder><name>Round 1</name>', ...finisherLines('0.00000, 0.00000', '0.00000, 0.00000', LOCATION, '0,0,0'), '    </Folder>'];

    it("'point': a black pin, even when the target has a lineEnd", () => {
      expect(targetIn('point', { coord: a, lineEnd: b })).toEqual(pin);
    });

    it("'circle': a black pin; the radius isn't written", () => {
      expect(targetIn('circle', { coord: a }, 50)).toEqual(pin);
    });

    it("'line' without a lineEnd (missing or null): a black pin", () => {
      expect(targetIn('line', { coord: a })).toEqual(pin);
      expect(targetIn('line', { coord: a, lineEnd: null })).toEqual(pin);
    });

    it("'line' with a lineEnd: a black line named and described by both ends", () => {
      const lines = targetIn('line', { coord: a, lineEnd: b });
      expect(lines.slice(0, 5)).toEqual([
        '    <Folder><name>Round 1</name>',
        '    <Placemark>',
        '      <name>0.00000, 0.00000 → 0.00000, 1.00000</name>',
        '      <description><![CDATA[0.00000, 0.00000 → 0.00000, 1.00000]]></description>',
        `      <styleUrl>${LINE}</styleUrl>`,
      ]);
      expect(lines[5]).toMatch(/^ {6}<LineString><tessellate>1<\/tessellate><coordinates>[^<]+<\/coordinates><\/LineString>$/);
      expect(lines.slice(6)).toEqual(['    </Placemark>', '    </Folder>']);
    });
  });

  describe('line geometry (the great circle between the ends)', () => {
    const line = (coord: { lat: number; lng: number }, lineEnd: { lat: number; lng: number }) =>
      competitionKML('Game 1', [round([], { mode: 'line', targets: [{ coord, lineEnd }] })]);

    it('has at least 17 points, evenly spaced along the arc', () => {
      const [points] = coordinatesIn(line({ lat: 0, lng: 0 }, { lat: 0, lng: 1 }));
      expect(points).toHaveLength(17);
      points.forEach(([lng, lat, alt], i) => {
        expect(lng).toBeCloseTo(i / 16, 12);
        expect(lat).toBe(0);
        expect(alt).toBe(0);
      });
      expect(points[0]).toEqual([0, 0, 0]);
      expect(points[16]).toEqual([1, 0, 0]);
    });

    it('has about one point per 100 km of arc, and at most 129', () => {
      expect(coordinatesIn(line({ lat: 0, lng: 0 }, { lat: 0, lng: 90 }))[0]).toHaveLength(101); // 10,008 km
      expect(coordinatesIn(line({ lat: 0, lng: 0 }, { lat: 0, lng: 120 }))[0]).toHaveLength(129); // 13,343 km
    });

    it('follows the great circle, not the parallel', () => {
      // 10°N 0° → 10°N 90°E bulges towards the pole: its midpoint is at atan(√2 · tan 10°) ≈ 14°N.
      const [points] = coordinatesIn(line({ lat: 10, lng: 0 }, { lat: 10, lng: 90 }));
      expect(points).toHaveLength(99);
      const [lng, lat] = points[49];
      expect(lng).toBeCloseTo(45, 9);
      expect(lat).toBeCloseTo((Math.atan(Math.SQRT2 * Math.tan(Math.PI / 18)) * 180) / Math.PI, 9);
    });

    it('two equal ends: a two-point line', () => {
      expect(line({ lat: 10, lng: 20 }, { lat: 10, lng: 20 })).toContain(
        '      <LineString><tessellate>1</tessellate><coordinates>20,10,0 20,10,0</coordinates></LineString>',
      );
    });

    it('is split at the antimeridian into a MultiGeometry, leaving a gap after it (noted)', () => {
      // The first part ends on 180°, the second starts at the next point, -179.875°: the 0.125°
      // between -180° and that point isn't drawn.
      const kml = line({ lat: 0, lng: 179 }, { lat: 0, lng: -179 });
      expect(kml).toMatch(
        /\n {6}<MultiGeometry><LineString><tessellate>1<\/tessellate><coordinates>[^<]+<\/coordinates><\/LineString><LineString><tessellate>1<\/tessellate><coordinates>[^<]+<\/coordinates><\/LineString><\/MultiGeometry>\n/,
      );
      const [east, west] = coordinatesIn(kml);
      const near = (values: number[]) => values.map((x) => expect.closeTo(x, 9));
      expect(east.map(([lng]) => lng)).toEqual(near([179, 179.125, 179.25, 179.375, 179.5, 179.625, 179.75, 179.875, 180]));
      expect(west.map(([lng]) => lng)).toEqual(near([-179.875, -179.75, -179.625, -179.5, -179.375, -179.25, -179.125, -179]));
      expect([...east, ...west].every(([, lat]) => lat === 0)).toBe(true);
    });

    it('between antipodal ends is numerical noise (noted)', () => {
      // sin(delta) is ~1e-16 there, so the interpolation divides by almost nothing: the
      // longitudes jump about instead of following one great circle.
      const [points] = coordinatesIn(line({ lat: 0, lng: 0 }, { lat: 0, lng: 180 }));
      expect(points).toHaveLength(129);
      expect(points[0]).toEqual([0, 0, 0]);
      expect(points[128]).toEqual([180, 0, 0]);
      const lngs = points.map(([lng]) => lng);
      expect(lngs.some((lng, i) => i > 0 && lng < lngs[i - 1])).toBe(true);
    });
  });
});
