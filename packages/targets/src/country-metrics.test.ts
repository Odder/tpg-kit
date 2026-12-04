import { describe, it, expect } from 'vitest';
import { COUNTRY_METRICS, metricByKey, metricLabel } from './country-metrics';

describe('country metrics manifest', () => {
  it('has 21 metrics with unique keys', () => {
    expect(COUNTRY_METRICS).toHaveLength(21);
    const keys = COUNTRY_METRICS.map((m) => m.key);
    expect(new Set(keys).size).toBe(21);
  });

  it('covers all five themes', () => {
    const themes = new Set(COUNTRY_METRICS.map((m) => m.theme));
    expect(themes).toEqual(new Set(['Economy', 'Demographics', 'Health', 'Environment', 'Agriculture']));
  });

  it('labels known keys with their unit and echoes unknown keys', () => {
    expect(metricLabel('life_expectancy')).toBe('Life expectancy (years)');
    expect(metricByKey('gdp_per_capita')?.label).toBe('GDP per capita');
    expect(metricLabel('some_custom_field')).toBe('some_custom_field');
  });
});
