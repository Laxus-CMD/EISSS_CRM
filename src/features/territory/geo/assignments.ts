/**
 * Which province belongs to which sales territory.
 *
 * This follows the Philippine Statistics Authority island-group convention (Luzon, Visayas,
 * Mindanao). It is NOT confirmed to be EISSS's own TL1/TL2/TL3 definition: the company has to
 * confirm it. The provinces in AMBIGUOUS are assigned to Luzon by that convention, yet some are
 * Visayan by geography, so a different company boundary would move them.
 *
 * Names are those of the geoBoundaries PHL ADM2 release in geo/SOURCE (see territories.generated.ts).
 * No imports here, so the build script can read this file directly.
 */
export const TERRITORY_IDS = ['TL1', 'TL2', 'TL3'] as const
export type TerritoryId = (typeof TERRITORY_IDS)[number]

export const ASSIGNMENT_VERSION = 'psa-island-groups-2026-11-unconfirmed'

export const PROVINCES: Record<TerritoryId, string[]> = {
  TL1: [
    'Abra', 'Albay', 'Apayao', 'Aurora', 'Bataan', 'Batanes', 'Batangas', 'Benguet', 'Bulacan', 'Cagayan', 'Camarines Norte', 'Camarines Sur',
    'Catanduanes', 'Cavite', 'Ifugao', 'Ilocos Norte', 'Ilocos Sur', 'Isabela', 'Kalinga', 'La Union', 'Laguna', 'Marinduque', 'Masbate',
    'Mountain Province', 'NCR, City of Manila, First District', 'NCR, Fourth District', 'NCR, Second District', 'NCR, Third District',
    'Nueva Ecija', 'Nueva Vizcaya', 'Occidental Mindoro', 'Oriental Mindoro', 'Palawan', 'Pampanga', 'Pangasinan', 'Quezon', 'Quirino', 'Rizal',
    'Romblon', 'Sorsogon', 'Tarlac', 'Zambales',
  ],
  TL2: [
    'Aklan', 'Antique', 'Biliran', 'Bohol', 'Capiz', 'Cebu', 'Eastern Samar', 'Guimaras', 'Iloilo', 'Leyte', 'Negros Occidental',
    'Negros Oriental', 'Northern Samar', 'Samar', 'Siquijor', 'Southern Leyte',
  ],
  TL3: [
    'Agusan del Norte', 'Agusan del Sur', 'Basilan', 'Bukidnon', 'Camiguin', 'City of Isabela', 'Compostela Valley', 'Cotabato', 'Cotabato City',
    'Davao Occidental', 'Davao Oriental', 'Davao del Norte', 'Davao del Sur', 'Dinagat Islands', 'Lanao del Norte', 'Lanao del Sur', 'Maguindanao',
    'Misamis Occidental', 'Misamis Oriental', 'Sarangani', 'South Cotabato', 'Sultan Kudarat', 'Sulu', 'Surigao del Norte', 'Surigao del Sur',
    'Tawi-Tawi', 'Zamboanga Sibugay', 'Zamboanga del Norte', 'Zamboanga del Sur',
  ],
}

/** Luzon by the PSA convention, but arguable. Confirm before the company treats this map as its own. */
export const AMBIGUOUS: string[] = ['Masbate', 'Occidental Mindoro', 'Oriental Mindoro', 'Marinduque', 'Palawan', 'Romblon']
