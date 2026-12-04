import fs from 'node:fs';

const INPUT = new URL('../data/geocoding.geojson', import.meta.url);
const geo = JSON.parse(fs.readFileSync(INPUT, 'utf8'));

// Map country names (including typos) to ISO 3166-1 alpha-2 codes
const nameToCode = {
  Afghanistan: 'AF',
  Albania: 'AL',
  Algeria: 'DZ',
  Andorra: 'AD',
  Angola: 'AO',
  Antarctica: 'AQ',
  'Antigua and Barbuda': 'AG',
  Argentina: 'AR',
  Armenia: 'AM',
  Australia: 'AU',
  Austria: 'AT',
  Azeribaijan: 'AZ',
  Bahrain: 'BH',
  Bangladesh: 'BD',
  Barbados: 'BB',
  Belarus: 'BY',
  Belgium: 'BE',
  Belize: 'BZ',
  Benin: 'BJ',
  Bhutan: 'BT',
  Bolivia: 'BO',
  Bosnia: 'BA',
  Botswana: 'BW',
  Brazil: 'BR',
  Brunei: 'BN',
  Bulgaria: 'BG',
  'Burkina Faso': 'BF',
  Burundi: 'BI',
  Cambodia: 'KH',
  Cameroon: 'CM',
  Canada: 'CA',
  'Cape Verde': 'CV',
  'Central African Republic': 'CF',
  Chad: 'TD',
  Chile: 'CL',
  China: 'CN',
  Colombia: 'CO',
  Comorros: 'KM',
  Congo: 'CG',
  'Costa Rica': 'CR',
  Croatia: 'HR',
  Cuba: 'CU',
  Cyprus: 'CY',
  Czechia: 'CZ',
  'DR Congo': 'CD',
  Denmark: 'DK',
  Djibouti: 'DJ',
  Dominica: 'DM',
  'Dominican Republic': 'DO',
  Egypt: 'EG',
  'El Salvador': 'SV',
  Equador: 'EC',
  'Equatorial Guinea': 'GQ',
  Eritrea: 'ER',
  Estonia: 'EE',
  Ethiopia: 'ET',
  Fiji: 'FJ',
  Finland: 'FI',
  France: 'FR',
  Gabon: 'GA',
  Georgia: 'GE',
  Germany: 'DE',
  Ghana: 'GH',
  Greece: 'GR',
  Grenada: 'GD',
  Guatemala: 'GT',
  Guinea: 'GN',
  'Guinea-Bissau': 'GW',
  Guyana: 'GY',
  Haiti: 'HT',
  Honduras: 'HN',
  Hungary: 'HU',
  Iceland: 'IS',
  India: 'IN',
  Ireland: 'IE',
  Indonesia: 'ID',
  Iran: 'IR',
  Iraq: 'IQ',
  Israel: 'IL',
  Italy: 'IT',
  'Ivory Coast': 'CI',
  Jamaica: 'JM',
  Japan: 'JP',
  Jordan: 'JO',
  Kazakhstan: 'KZ',
  Kenya: 'KE',
  Kosovo: 'XK',
  Kuwait: 'KW',
  Kyrgyzstan: 'KG',
  Laos: 'LA',
  Latvia: 'LV',
  Lebanon: 'LB',
  Lesotho: 'LS',
  Liberia: 'LR',
  Libya: 'LY',
  Liechtenstein: 'LI',
  Lithuania: 'LT',
  Luxembourg: 'LU',
  Madagascar: 'MG',
  Malawi: 'MW',
  Malaysia: 'MY',
  Mali: 'ML',
  Malta: 'MT',
  Mauritania: 'MR',
  Mauritius: 'MU',
  Mexico: 'MX',
  Moldova: 'MD',
  Monaco: 'MC',
  Mongolia: 'MN',
  Montenegro: 'ME',
  Morocco: 'MA',
  Mozambique: 'MZ',
  Myanmar: 'MM',
  Namibia: 'NA',
  Nauru: 'NR',
  Nepal: 'NP',
  Netherlands: 'NL',
  'New Zealand': 'NZ',
  Nicaragua: 'NI',
  Niger: 'NE',
  Nigeria: 'NG',
  'North Korea': 'KP',
  'North Macedonia': 'MK',
  Norway: 'NO',
  Oman: 'OM',
  Pakistan: 'PK',
  Panama: 'PA',
  'Papua New Guinea': 'PG',
  Paraguay: 'PY',
  Peru: 'PE',
  Philippines: 'PH',
  Poland: 'PL',
  Portugal: 'PT',
  Qatar: 'QA',
  Romania: 'RO',
  Russia: 'RU',
  Rwanda: 'RW',
  'Saint Kitts and Nevis': 'KN',
  'Saint Lucia': 'LC',
  'Saint Vincent and the Grenadines': 'VC',
  Samoa: 'WS',
  'San Marino': 'SM',
  'Sauidi Arabia': 'SA',
  Senegal: 'SN',
  Serbia: 'RS',
  Seychelles: 'SC',
  'Sierra Leone': 'SL',
  Singapore: 'SG',
  Slovakia: 'SK',
  Slovenia: 'SI',
  'Solomon Islands': 'SB',
  Somalia: 'SO',
  'South Africa': 'ZA',
  'South Korea': 'KR',
  'South Sudan': 'SS',
  Spain: 'ES',
  'Sri Lanka': 'LK',
  Sudan: 'SD',
  Suriname: 'SR',
  Sweden: 'SE',
  Switzerland: 'CH',
  Syria: 'SY',
  Taiwan: 'TW',
  Tajikistan: 'TJ',
  Tanzania: 'TZ',
  Thailand: 'TH',
  'The Bahamas': 'BS',
  'The Gambia': 'GM',
  Togo: 'TG',
  Tonga: 'TO',
  'Trinidad and Tobago': 'TT',
  Tunisia: 'TN',
  Turkey: 'TR',
  Turkmenistan: 'TM',
  Tuvalu: 'TV',
  UAE: 'AE',
  USA: 'US',
  Uganda: 'UG',
  Ukraine: 'UA',
  'United Kingdom': 'GB',
  Uruguay: 'UY',
  Uzbekistan: 'UZ',
  Vanuatu: 'VU',
  'Vatican State': 'VA',
  Venezuela: 'VE',
  Vietnam: 'VN',
  Yemen: 'YE',
  Zambia: 'ZM',
  Zimbabwe: 'ZW',
  eSwatini: 'SZ',
};

const PRECISION = 7;

// Detect if already converted (properties.c) or original (properties.name)
const isConverted = geo.features[0].properties.c && !geo.features[0].properties.name;

if (isConverted) {
  console.log('File already has country codes. Re-rounding coordinates to', PRECISION, 'decimals...');

  function roundCoords(coords) {
    if (typeof coords[0] === 'number') return [+coords[0].toFixed(PRECISION), +coords[1].toFixed(PRECISION)];
    return coords.map(roundCoords);
  }

  function dedup(arr) {
    if (!Array.isArray(arr[0]) || typeof arr[0][0] !== 'number') return arr.map(dedup);
    const result = [arr[0]];
    for (let i = 1; i < arr.length; i++) {
      const prev = result[result.length - 1];
      if (arr[i][0] !== prev[0] || arr[i][1] !== prev[1]) result.push(arr[i]);
    }
    if (result.length > 1 && (result[0][0] !== result[result.length - 1][0] || result[0][1] !== result[result.length - 1][1])) {
      result.push([...result[0]]);
    }
    return result;
  }

  for (const f of geo.features) {
    f.geometry.coordinates = dedup(roundCoords(f.geometry.coordinates));
  }

  const json = JSON.stringify(geo);
  fs.writeFileSync(INPUT, json);
  console.log('Size:', json.length, 'bytes');
  console.log('Features:', geo.features.length);
} else {
  console.log('Converting country names to codes and rounding to', PRECISION, 'decimals...');

  const unmapped = geo.features.filter((f) => !nameToCode[f.properties.name]).map((f) => f.properties.name);
  if (unmapped.length) {
    console.error('UNMAPPED:', [...new Set(unmapped)]);
    process.exit(1);
  }

  function roundCoords(coords) {
    if (typeof coords[0] === 'number') return [+coords[0].toFixed(PRECISION), +coords[1].toFixed(PRECISION)];
    return coords.map(roundCoords);
  }

  function dedup(arr) {
    if (!Array.isArray(arr[0]) || typeof arr[0][0] !== 'number') return arr.map(dedup);
    const result = [arr[0]];
    for (let i = 1; i < arr.length; i++) {
      const prev = result[result.length - 1];
      if (arr[i][0] !== prev[0] || arr[i][1] !== prev[1]) result.push(arr[i]);
    }
    if (result.length > 1 && (result[0][0] !== result[result.length - 1][0] || result[0][1] !== result[result.length - 1][1])) {
      result.push([...result[0]]);
    }
    return result;
  }

  // Merge duplicate country codes (India x3, Lebanon x2)
  const merged = {};
  for (const f of geo.features) {
    const code = nameToCode[f.properties.name];
    const rounded = roundCoords(f.geometry.coordinates);
    const deduped = dedup(rounded);
    if (!merged[code]) {
      merged[code] = { polys: deduped, polygonNames: f.properties.polygonNames };
    } else {
      merged[code].polys = merged[code].polys.concat(deduped);
    }
  }

  const output = {
    type: 'FeatureCollection',
    features: Object.entries(merged).map(([code, data]) => {
      const feat = {
        type: 'Feature',
        properties: { c: code },
        geometry: { type: 'MultiPolygon', coordinates: data.polys },
      };
      if (data.polygonNames) feat.properties.p = data.polygonNames;
      return feat;
    }),
  };

  const json = JSON.stringify(output);
  fs.writeFileSync(INPUT, json);
  console.log('Size:', json.length, 'bytes');
  console.log('Features:', output.features.length, '(was', geo.features.length, ')');
}

console.log('Done!');
