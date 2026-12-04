// The board's shared pieces as the two Kits of board.cases.test-utils.tsx.
import type { ComboKit, TerritoryKit } from './board.cases.test-utils';
import { fmtPct, fmtStrength, PlayerCombobox, TerritoryMap } from './index';

export const comboKit: ComboKit = { PlayerCombobox };
export const territoryKit: TerritoryKit = { TerritoryMap, fmtPct, fmtStrength };
