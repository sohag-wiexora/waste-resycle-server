/**
 * Seeds starter demo data for local development:
 *   - Waste categories (active, with demo prices in poisha per kg)
 *   - Service areas (active)
 *   - Demo recycling centers (marked isDemoData: true)
 *
 * Idempotent: existing records are left untouched unless `--refresh` is passed.
 * Run with: `npm run seed:demo`.
 */
import { connectDatabase, disconnectDatabase } from '../src/config/database.js';
import { logger } from '../src/config/logger.js';
import { WasteCategoryModel } from '../src/modules/categories/category.model.js';
import { ServiceAreaModel } from '../src/modules/areas/area.model.js';
import { normalizeKey, seedRecyclingCenters } from './lib/seed-data.js';

const refresh = process.argv.includes('--refresh');

const DEMO_CATEGORIES = [
  {
    name: 'Plastic',
    description:
      'Recyclable plastic waste such as bottles, containers, packaging and clean plastic film. Rinse containers to remove food residue before collection.',
    pricePerKg: 4500,
    acceptedWasteExamples: ['PET bottles', 'HDPE containers', 'Plastic packaging', 'Plastic caps'],
  },
  {
    name: 'Paper',
    description:
      'Clean and dry paper waste including cardboard, newspapers, office paper and magazines. Keep paper dry and free of food contamination.',
    pricePerKg: 2500,
    acceptedWasteExamples: ['Newspapers', 'Cardboard boxes', 'Office paper', 'Magazines'],
  },
  {
    name: 'Glass',
    description:
      'Recyclable glass bottles and jars. Wrap broken glass securely and keep it separate from other waste.',
    pricePerKg: 2000,
    acceptedWasteExamples: ['Glass bottles', 'Glass jars', 'Food containers'],
  },
  {
    name: 'Metal',
    description:
      'Recyclable metal waste such as aluminium cans, steel containers and scrap metal. Rinse cans and remove leftover food.',
    pricePerKg: 6000,
    acceptedWasteExamples: ['Aluminium cans', 'Tin cans', 'Scrap metal', 'Metal lids'],
  },
  {
    name: 'E-Waste',
    description:
      'Small electronic waste including cables, chargers, circuit boards and small appliances. Remove batteries where possible.',
    pricePerKg: 3500,
    acceptedWasteExamples: ['Cables and chargers', 'Circuit boards', 'Small appliances', 'Keyboards'],
  },
] as const;

const DEMO_AREAS = [
  {
    areaName: 'Dhanmondi',
    cityOrDistrict: 'Dhaka',
    description: 'Dhanmondi residential and commercial area, Dhaka.',
  },
  {
    areaName: 'Mirpur',
    cityOrDistrict: 'Dhaka',
    description: 'Mirpur residential area, Dhaka.',
  },
  {
    areaName: 'Uttara',
    cityOrDistrict: 'Dhaka',
    description: 'Uttara residential area, Dhaka.',
  },
  {
    areaName: 'Gulshan',
    cityOrDistrict: 'Dhaka',
    description: 'Gulshan residential and commercial area, Dhaka.',
  },
  {
    areaName: 'Chattogram City',
    cityOrDistrict: 'Chattogram',
    description: 'Chattogram metropolitan area.',
  },
] as const;

async function main(): Promise<void> {
  await connectDatabase();
  try {
    let categoriesCreated = 0;
    let categoriesSkipped = 0;
    for (const [index, cat] of DEMO_CATEGORIES.entries()) {
      const normalizedName = normalizeKey(cat.name);
      const existing = await WasteCategoryModel.findOne({ normalizedName });
      if (existing && !refresh) {
        categoriesSkipped += 1;
        continue;
      }
      const slug = normalizedName.replace(/[^a-z0-9]+/g, '-');
      const data = {
        name: cat.name,
        normalizedName,
        description: cat.description,
        imageUrl: `https://placehold.co/600x400/png?text=${encodeURIComponent(cat.name)}`,
        imagePublicId: `seed/categories/${slug}-${index + 1}`,
        acceptedWasteExamples: [...cat.acceptedWasteExamples],
        pricePerKg: cat.pricePerKg,
        status: 'ACTIVE' as const,
        createdBy: 'seed-script',
      };
      if (existing) {
        await WasteCategoryModel.updateOne({ _id: existing._id }, { $set: data });
      } else {
        await WasteCategoryModel.create(data);
        categoriesCreated += 1;
      }
    }

    let areasCreated = 0;
    let areasSkipped = 0;
    for (const area of DEMO_AREAS) {
      const normalizedName = normalizeKey(area.areaName);
      const existing = await ServiceAreaModel.findOne({
        normalizedName,
        cityOrDistrict: area.cityOrDistrict,
      });
      if (existing && !refresh) {
        areasSkipped += 1;
        continue;
      }
      if (existing) {
        await ServiceAreaModel.updateOne(
          { _id: existing._id },
          { $set: { areaName: area.areaName, description: area.description, status: 'ACTIVE' } },
        );
      } else {
        await ServiceAreaModel.create({
          areaName: area.areaName,
          normalizedName,
          cityOrDistrict: area.cityOrDistrict,
          description: area.description,
          status: 'ACTIVE',
        });
        areasCreated += 1;
      }
    }

    const centers = await seedRecyclingCenters();
    logger.info(
      { categoriesCreated, categoriesSkipped, areasCreated, areasSkipped, centers, refresh },
      'Demo data seeded successfully',
    );
  } finally {
    await disconnectDatabase();
  }
}

main().catch((err) => {
  logger.error({ reason: err instanceof Error ? err.message : String(err) }, 'Demo data seeding failed');
  process.exitCode = 1;
});
