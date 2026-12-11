import type { FloorFeature, TableShape } from './floor';

/** What the server read from a layout picture, for the business to review. */
export type ImportedFloorPlan = {
  tables: { name: string; x: number; y: number; shape: TableShape; seats: number }[];
  features: FloorFeature[];
  notes: string;
};
