import { describe, expect, it } from 'vitest';
import { parseImport, toCsv, tableFromPoints } from './import';
import { tokenize, sniffDelimiter } from './tokenize';
import { coordinateQuery, parseCoordCell, parseNum } from './coords';

const EIFFEL = { lat: 48.8584, lng: 2.2945 };

/** First row's position + name under the detected roles. */
function firstPoint(csv: string, filename = '') {
  const p = parseImport(csv, filename);
  const lat = p.positions.lat[0];
  const lng = p.positions.lng[0];
  const name = p.roles.name !== null ? p.cols[p.roles.name][0] : undefined;
  return { p, lat, lng, name };
}

function expectEiffel(csv: string, opts: { name?: string | RegExp; sure?: boolean; filename?: string } = {}) {
  const { p, lat, lng, name } = firstPoint(csv, opts.filename);
  expect(lat, 'lat').toBeCloseTo(EIFFEL.lat, 3);
  expect(lng, 'lng').toBeCloseTo(EIFFEL.lng, 3);
  if (opts.name !== undefined) expect(name).toMatch(opts.name);
  if (opts.sure !== undefined) expect(p.report.confidence).toBe(opts.sure ? 'sure' : 'unsure');
  return p;
}

describe('real-world corpus (the 21 shapes from the design study)', () => {
  it('lat,lng,name headers', () => {
    expectEiffel(`lat,lng,name\n48.8584,2.2945,Eiffel Tower\n41.89,12.49,Colosseum`, { name: 'Eiffel Tower', sure: true });
  });
  it('id, Name, Latitude, Longitude', () => {
    expectEiffel(`id,Name,Latitude,Longitude\n1,Eiffel Tower,48.8584,2.2945\n2,Colosseum,41.89,12.49`, { name: 'Eiffel Tower', sure: true });
  });
  it('no header, id column first', () => {
    expectEiffel(`1,48.8584,2.2945,Eiffel Tower\n2,41.89,12.49,Colosseum\n3,52.52,13.40,Berlin`, { name: 'Eiffel Tower' });
  });
  it('x,y headers (longitude first)', () => {
    expectEiffel(`x,y,title\n2.2945,48.8584,Eiffel Tower\n12.49,41.89,Colosseum`, { name: 'Eiffel Tower', sure: true });
  });
  it('no header, longitude first — flagged as ambiguous for the land check', () => {
    const { p } = firstPoint(`2.2945,48.8584,Eiffel Tower\n12.49,41.89,Colosseum`);
    expect(p.report.orderAmbiguous).toBe(true);
    expect(p.report.confidence).toBe('unsure');
  });
  it('no header, longitude first with a value past ±90 settles it', () => {
    expectEiffel(`2.2945,48.8584,Eiffel Tower\n-122.42,37.77,Golden Gate`, { name: 'Eiffel Tower', sure: true });
  });
  it('BOM before the header', () => {
    expectEiffel(`﻿lat,lng,name\n48.8584,2.2945,Eiffel Tower\n41.89,12.49,Colosseum`, { name: 'Eiffel Tower', sure: true });
  });
  it('headers with units', () => {
    expectEiffel(`Name,Latitude (deg),Longitude (deg)\nEiffel Tower,48.8584,2.2945\nColosseum,41.89,12.49`, { name: 'Eiffel Tower', sure: true });
  });
  it('European Excel: semicolons + decimal commas', () => {
    const p = expectEiffel(`Name;Latitude;Longitude\nEiffel Tower;48,8584;2,2945\nColosseum;41,89;12,49`, { name: 'Eiffel Tower', sure: true });
    expect(p.report.delimiter).toBe(';');
  });
  it('tab separated (pasted from Google Sheets)', () => {
    const p = expectEiffel(`name\tlat\tlng\nEiffel Tower\t48.8584\t2.2945\nColosseum\t41.89\t12.49`, { name: 'Eiffel Tower', sure: true });
    expect(p.report.delimiter).toBe('\t');
  });
  it('one Coordinates column', () => {
    expectEiffel(`Name,Coordinates\nEiffel Tower,"48.8584, 2.2945"\nColosseum,"41.89, 12.49"`, { name: 'Eiffel Tower', sure: true });
  });
  it('quoted names with commas', () => {
    expectEiffel(`lat,lng,name,notes\n48.8584,2.2945,"Eiffel Tower, Paris",trip\n41.89,12.49,"Colosseum, Rome",trip`, { name: 'Eiffel Tower, Paris' });
  });
  it('escaped quotes', () => {
    expectEiffel(`lat,lng,name\n48.8584,2.2945,"The ""Iron Lady"" Eiffel Tower"\n41.89,12.49,Colosseum`, { name: 'The "Iron Lady" Eiffel Tower' });
  });
  it('long notes column beside the name', () => {
    expectEiffel(
      `name,lat,lng,notes\nEiffel Tower,48.8584,2.2945,Went there in summer with the whole family\nColosseum,41.89,12.49,"Very hot day, lots of tourists"`,
      { name: 'Eiffel Tower' },
    );
  });
  it('photo URL beside the name', () => {
    expectEiffel(
      `title,latitude,longitude,photo\nEiffel Tower,48.8584,2.2945,https://example.invalid/a/1.jpg\nColosseum,41.89,12.49,https://example.invalid/a/2.jpg`,
      { name: 'Eiffel Tower' },
    );
  });
  it('Google My Maps export (WKT)', () => {
    expectEiffel(`WKT,name,description\n"POINT (2.2945 48.8584)",Eiffel Tower,\n"POINT (12.49 41.89)",Colosseum,`, { name: 'Eiffel Tower', sure: true });
  });
  it('Google Maps links', () => {
    expectEiffel(`Title,URL\nEiffel Tower,"https://www.google.com/maps/@48.8584,2.2945,17z"\nColosseum,"https://maps.google.com/?q=41.89,12.49"`, {
      name: 'Eiffel Tower',
      sure: true,
    });
  });
  it('Lat/Lon beside year and radius', () => {
    expectEiffel(`year,radius,Lat,Lon,Place\n2019,5,48.8584,2.2945,Eiffel Tower\n2021,5,41.89,12.49,Colosseum`, { name: 'Eiffel Tower', sure: true });
  });
  it('no header, id + score before the coordinates', () => {
    expectEiffel(`17,3,48.8584,2.2945,Eiffel Tower\n18,4,41.89,12.49,Colosseum\n19,2,-33.86,151.21,Opera House`, { name: 'Eiffel Tower', sure: true });
  });
  it('GPS Latitude / GPS Longitude', () => {
    expectEiffel(`FileName,GPS Latitude,GPS Longitude\nEiffel Tower,48.8584,2.2945\nColosseum,41.89,12.49`, { name: 'Eiffel Tower', sure: true });
  });
  it('DMS values', () => {
    expectEiffel(`name,lat,lng\nEiffel Tower,48°51'30.2"N,2°17'40.2"E\nColosseum,41°53'24"N,12°29'24"E`, { name: 'Eiffel Tower', sure: true });
  });
  it('name beats country', () => {
    expectEiffel(`name,lat,lng,country,notes\nEiffel Tower,48.8584,2.2945,France,x\nColosseum,41.89,12.49,Italy,y`, { name: 'Eiffel Tower' });
  });
});

describe('more shapes', () => {
  it('single column of coordinate pairs', () => {
    const p = expectEiffel(`48.8584 2.2945\n41.89 12.49`);
    expect(p.cols.length).toBe(1);
  });
  it('pasted "lat, lng" lines split into two columns', () => {
    expectEiffel(`48.8584, 2.2945\n41.89, 12.49\n-33.86, 151.21`, { sure: true });
  });
  it('keeps every column and names synthesized ones', () => {
    const p = parseImport(`17,3,48.8584,2.2945,Eiffel Tower\n18,4,41.89,12.49,Colosseum\n19,2,-33.86,151.21,Opera`);
    expect(p.headers).toEqual(['Column 1', 'Column 2', 'latitude', 'longitude', 'name']);
    expect(p.cols[0]).toEqual(['17', '18', '19']);
  });
  it('rows without a location make it unsure', () => {
    const rows = Array.from({ length: 10 }, (_, i) => (i < 8 ? `P${i},48.${i},2.${i}` : `P${i},,`));
    const p = parseImport(`name,lat,lng\n${rows.join('\n')}`);
    expect(p.report.confidence).toBe('unsure');
    expect(p.report.reason).toMatch(/2 of 10/);
    expect(p.cols[0].length).toBe(10); // unplaced rows are kept
  });
  it('no coordinates at all', () => {
    const p = parseImport(`name,city\nA,Paris\nB,Rome`);
    expect(p.report.confidence).toBe('unsure');
    expect(p.positions.placed).toBe(0);
  });
  it('quoted newline inside a cell', () => {
    const p = parseImport(`name,lat,lng\n"Line one\nline two",48.8584,2.2945\nB,41.89,12.49`);
    expect(p.cols[0][0]).toBe('Line one\nline two');
    expect(p.positions.placed).toBe(2);
  });
  it('CRLF and blank lines', () => {
    const p = parseImport(`name,lat,lng\r\n\r\nA,48.8584,2.2945\r\n\r\nB,41.89,12.49\r\n`);
    expect(p.cols[0]).toEqual(['A', 'B']);
  });
});

describe('KML and GeoJSON', () => {
  it('My Maps KML with folders and extended data', () => {
    const kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Trip</name>
<Folder><name>Paris</name>
<Placemark><name>Eiffel Tower</name><description><![CDATA[Great<br>view]]></description>
<ExtendedData><Data name="Photo"><value>IMG_1.jpg</value></Data></ExtendedData>
<Point><coordinates>2.2945,48.8584,0</coordinates></Point></Placemark>
<Placemark><name>A line</name><LineString><coordinates>1,2,0 3,4,0</coordinates></LineString></Placemark>
</Folder></Document></kml>`;
    const p = expectEiffel(kml, { name: 'Eiffel Tower', sure: true, filename: 'trip.kml' });
    expect(p.report.format).toBe('kml');
    expect(p.report.skipped).toBe(1);
    expect(p.headers).toEqual(['name', 'description', 'folder', 'Photo', 'latitude', 'longitude']);
    expect(p.cols[1][0]).toBe('Great · view');
    expect(p.cols[2][0]).toBe('Paris');
  });
  it('GeoJSON FeatureCollection', () => {
    const gj = JSON.stringify({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: { type: 'Point', coordinates: [2.2945, 48.8584] }, properties: { Title: 'Eiffel Tower', year: 2024 } },
        { type: 'Feature', geometry: { type: 'Polygon', coordinates: [] }, properties: {} },
      ],
    });
    const p = expectEiffel(gj, { name: 'Eiffel Tower', sure: true, filename: 'x.geojson' });
    expect(p.report.skipped).toBe(1);
    expect(p.headers).toEqual(['Title', 'year', 'latitude', 'longitude']);
  });
});

describe('export', () => {
  it('round-trips every column', () => {
    const csv = `Title,Latitude,Longitude,Notes\n"Eiffel Tower, Paris",48.8584,2.2945,"said ""wow"""\nColosseum,41.89,12.49,`;
    const a = parseImport(csv);
    const out = toCsv(a.headers, a.cols);
    const b = parseImport(out);
    expect(b.headers).toEqual(a.headers);
    expect(b.cols).toEqual(a.cols);
    expect(b.roles).toEqual(a.roles);
  });
  it('points from elsewhere become a table without the invented radius', () => {
    const t = tableFromPoints([{ lat: 48.8584, lng: 2.2945, radius: 10, description: 'Eiffel', metadata: { photo: 'a.jpg' } }]);
    expect(t.headers).toEqual(['name', 'photo', 'latitude', 'longitude']);
    expect(t.roles).toEqual({ lat: 2, lng: 3, coord: null, name: 0 });
  });
});

describe('primitives', () => {
  it('parseNum', () => {
    expect(parseNum('48,8584')).toBeCloseTo(48.8584);
    expect(parseNum('48.85 S')).toBeCloseTo(-48.85);
    expect(parseNum('48.85°')).toBeCloseTo(48.85);
    expect(parseNum('   ')).toBeNaN();
    expect(parseNum('0x1A')).toBeNaN();
    expect(parseNum('1,234,567')).toBeNaN();
  });
  it('parseCoordCell refuses names with numbers', () => {
    expect(parseCoordCell('Route 66 12')).toBeNull();
    expect(parseCoordCell('Area 51')).toBeNull();
    expect(parseCoordCell('48.8584,2.2945')).toEqual([48.8584, 2.2945]);
  });
  it('sniffs', () => {
    expect(sniffDelimiter('a|b|c\n1|2|3')).toBe('|');
    expect(sniffDelimiter('just one column\nanother')).toBe('');
    expect(tokenize('a, "b, c" ,d', ',')).toEqual([['a'], ['b, c'], ['d']]);
  });
});

describe('scale', () => {
  it('parses 200k rows', () => {
    const lines = ['name,lat,lng,country,notes,photo'];
    for (let i = 0; i < 200_000; i++) {
      lines.push(
        `"Place ${i}, somewhere",${(Math.random() * 130 - 60).toFixed(6)},${(Math.random() * 360 - 180).toFixed(6)},Country ${i % 200},Note ${i},https://cdn.example.com/p/${i}.jpg`,
      );
    }
    const text = lines.join('\n');
    const t = performance.now();
    const p = parseImport(text);
    const ms = performance.now() - t;
    console.log(`200k rows × 6 columns (${(text.length / 1e6).toFixed(1)} MB): ${ms.toFixed(0)} ms in the worker`);
    expect(p.positions.placed).toBe(200_000);
    expect(p.roles.name).toBe(0);
  }, 30_000);
});

describe('search queries that are places', () => {
  it('reads a whole-query coordinate, in any format', () => {
    expect(coordinateQuery('59.3293, 18.0686')).toEqual({ lat: 59.3293, lng: 18.0686 });
    expect(coordinateQuery('  59.3293 18.0686 ')).toEqual({ lat: 59.3293, lng: 18.0686 });
    expect(coordinateQuery('https://www.google.com/maps/@59.3293,18.0686,17z')).toMatchObject({ lat: 59.3293 });
    expect(coordinateQuery(`59°19'45"N 18°04'07"E`)?.lat).toBeCloseTo(59.3292, 3);
  });

  it('leaves name searches alone', () => {
    expect(coordinateQuery('Pin 59 18')).toBeNull();
    expect(coordinateQuery('Stockholm')).toBeNull();
    expect(coordinateQuery('IMG_2024 0001')).toBeNull();
    expect(coordinateQuery('')).toBeNull();
    expect(coordinateQuery('200, 400')).toBeNull(); // out of range
  });
});
