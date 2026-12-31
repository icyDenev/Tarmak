/** What a player has fitted to one car. Slots that are missing have the part that the car came with. */
export interface Build {
  /** Format of this record. A build of another version is not used. */
  version: typeof BUILD_VERSION;
  /** The preset it started from. */
  preset: string;
  /** Part in each slot. */
  parts: Record<string, string>;
}
export const BUILD_VERSION = 1;
export const STOCK: Build = { version: BUILD_VERSION, preset: 'stock', parts: {} };

/** The build of a car among those that were saved, by car. */
export const buildOf = (saved: Record<string, Build>, car: string): Build => (saved[car]?.version === BUILD_VERSION ? saved[car] : STOCK);
