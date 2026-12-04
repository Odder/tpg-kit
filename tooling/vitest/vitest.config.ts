import { defineProject, mergeConfig } from 'vitest/config';
import { solidTests } from './solid';

// The shared test tooling's own tests (goldens.test.ts: the goldens' record mode), on the preset its
// users run on: Solid's browser build and jsdom, so equiv.test-utils.ts loads as theirs does.
export default defineProject(mergeConfig(solidTests(import.meta.url, { build: 'dev', dom: true }), { test: { name: 'vitest-tooling' } }));
