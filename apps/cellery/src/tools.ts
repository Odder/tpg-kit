import type { ToolManifest } from '@tpg-kit/shell';
import boards from '@tpg-kit/tool-boards';
import csv from '@tpg-kit/tool-csv';
import dataLab from '@tpg-kit/tool-data-lab';
import games from '@tpg-kit/tool-games';
import guide from '@tpg-kit/tool-guide';
import host from '@tpg-kit/tool-host';
import lineHeat from '@tpg-kit/tool-line-heat';
import pinpoint from '@tpg-kit/tool-pinpoint';
import proximity from '@tpg-kit/tool-proximity';
import starPinpoint from '@tpg-kit/tool-star-pinpoint';
import tracker from '@tpg-kit/tool-tracker';
import verify from '@tpg-kit/tool-verify';
import worldcup from '@tpg-kit/tool-worldcup';

/**
 * The public tools this site ships, in nav order: Analysis (Proximity and its classic pages, then
 * Pinpoint), CSV, Tracker, Games and Host, then the unlisted ones. A package exports one manifest or
 * a list (proximity: Proximity and the Hashed TPG; worldcup: the World Cup and the Tournament, D59).
 */
export const publicTools: ToolManifest[] = [
  proximity,
  pinpoint,
  csv,
  tracker,
  games,
  host,
  starPinpoint,
  lineHeat,
  worldcup,
  dataLab,
  boards,
  verify,
  guide,
].flat();
