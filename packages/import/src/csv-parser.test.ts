import { describe, expect, it } from 'vitest';
import { parseCSV, parseLine } from './csv-parser';

const names = (csv: string) => parseCSV(csv).map((p) => p.description);

describe('parseCSV quoting', () => {
  it('reads "" inside a quoted field as one quote', () => {
    expect(names('lat,lng,name\n1,2,"The ""Big"" Tree"\n3,4,"""Quoted"" first"\n5,6,"last ""word"""')).toEqual([
      'The "Big" Tree',
      '"Quoted" first',
      'last "word"',
    ]);
  });

  it('keeps the columns apart when two quoted fields sit side by side', () => {
    const [p] = parseCSV('lat,lng,note,name\n1,2,"say ""hi""","The ""Big"" Tree"');
    expect(p.description).toBe('The "Big" Tree');
    expect(p.metadata).toEqual({ note: 'say "hi"' });
  });

  it('keeps commas inside quotes and the quoted text exactly', () => {
    expect(names('lat,lng,name\n1,2,"  Lisbon, Portugal "')).toEqual(['  Lisbon, Portugal ']);
  });

  it('stays lenient with hand-written files', () => {
    expect(names('lat,lng,name\n1,2,5" tall\n3,4, "spaced"\n5,6,"tail"end\n7,8,"never closed, really')).toEqual([
      '5" tall',
      'spaced',
      'tailend',
      'never closed, really',
    ]);
  });

  it('reads quoted headers and numbers', () => {
    const [p] = parseCSV('"lat","lng","name"\n"48.85","2.29","Eiffel"');
    expect(p).toMatchObject({ lat: 48.85, lng: 2.29, description: 'Eiffel' });
  });
});

describe('parseLine', () => {
  it('takes a quoted field as the name even when it looks like a number, and unescapes it', () => {
    expect(parseLine('1,2,"123",5')).toMatchObject({ description: '123', radius: 5 });
    expect(parseLine('1,2,"a ""b"""')).toMatchObject({ description: 'a "b"' });
  });
});
