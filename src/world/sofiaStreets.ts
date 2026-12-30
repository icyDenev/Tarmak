import type { Paving } from './ground';

export const NAMES = { liberator: 'бул. Цар Освободител', dondukov: 'бул. Княз Александър Дондуков', vitosha: 'бул. Витоша' };

/** Where the yellow glazed bricks of 1907 lie: from the Largo past the palace to the university, and round Alexander Nevsky. */
const YELLOW_AREAS: [x: number, z: number, r: number][] = [[516, -140, 118], [485, 70, 80], [-130, -300, 95]];
const inYellow = (x: number, z: number) => YELLOW_AREAS.some(([a, b, r]) => Math.hypot(x - a, z - b) < r);
export const SOFIA_PAVING: Paving = {
  red: [NAMES.vitosha],
  yellow: (name, x, z) => (name === NAMES.liberator && x < 700) || (name === NAMES.dondukov && x < -40) || name === '15-ти ноември' || name === '11-ти август' || inYellow(x, z) || (name === 'Княз Александър I' && z < -120),
  trams: ['Граф Игнатиев', 'Алабин', 'бул. Княгиня Мария Луиза', 'бул. Христо Ботев', 'бул. Македония', NAMES.dondukov, 'бул. Ген. Скобелев'],
};
