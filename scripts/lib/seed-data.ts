import type { AnyBulkWriteOperation } from 'mongoose';
import { RecyclingCenterModel } from '../../src/modules/recycling-centers/recycling-center.model.js';

/**
 * Minimal seeded demo recycling-center records. They are explicitly marked
 * `isDemoData: true` and must never be presented as verified business partners.
 */
export const DEMO_RECYCLING_CENTERS = [
  {
    name: 'Mirpur Demo Recycling Hub',
    location: 'Mirpur, Dhaka',
    description: 'Seeded demonstration recycling center used for sample processing records.',
  },
  {
    name: 'Dhanmondi Demo Material Recovery Point',
    location: 'Dhanmondi, Dhaka',
    description: 'Seeded demonstration material recovery facility for sample data.',
  },
  {
    name: 'Uttara Demo Recycling Depot',
    location: 'Uttara, Dhaka',
    description: 'Seeded demonstration depot for recyclable material processing.',
  },
] as const;

export function normalizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Idempotently seeds the demo recycling centers (matched by normalized name). */
export async function seedRecyclingCenters(): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  for (const center of DEMO_RECYCLING_CENTERS) {
    const normalizedName = normalizeKey(center.name);
    const existing = await RecyclingCenterModel.findOne({ normalizedName });
    if (existing) {
      existing.location = center.location;
      existing.description = center.description;
      existing.isDemoData = true;
      await existing.save();
      updated += 1;
    } else {
      await RecyclingCenterModel.create({
        name: center.name,
        normalizedName,
        location: center.location,
        description: center.description,
        status: 'ACTIVE',
        isDemoData: true,
      });
      inserted += 1;
    }
  }
  return { inserted, updated };
}

export type RecyclingCenterSeedDoc = (typeof DEMO_RECYCLING_CENTERS)[number] & {
  normalizedName: string;
};

export type RecyclingCenterBulkOp = AnyBulkWriteOperation<any>;
