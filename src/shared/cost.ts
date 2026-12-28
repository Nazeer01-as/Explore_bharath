import type { TransportMode } from './types.ts';

/**
 * Single cost model shared by the optimizer, the validator and the budget summary,
 * so a route that is "within budget" in one place is within budget everywhere.
 * All rates are planning estimates, not quoted fares.
 */
export function transportCost(mode: TransportMode, distanceKm: number, travellers: number): number {
  const intercity = distanceKm > 90;
  switch (mode) {
    case 'WALK':
      return 0;
    case 'TRANSIT':
      return Math.round(distanceKm * (intercity ? 1.5 : 2.5) * travellers);
    case 'TWO_WHEELER':
      return Math.round(distanceKm * (intercity ? 4 : 6) * Math.ceil(travellers / 2));
    default:
      return Math.round(distanceKm * (intercity ? 13 : 20) * Math.ceil(travellers / 4));
  }
}

export function mealsPerPerson(availableHours: number): number {
  return availableHours >= 6 ? 520 : availableHours >= 4 ? 300 : 180;
}

export function dayCost(options: {
  ticketsPerPerson: number;
  distanceKm: number;
  mode: TransportMode;
  travellers: number;
  availableHours: number;
}) {
  const tickets = options.ticketsPerPerson * options.travellers;
  const transport = transportCost(options.mode, options.distanceKm, options.travellers);
  const meals = mealsPerPerson(options.availableHours) * options.travellers;
  const buffer = Math.round((tickets + transport + meals) * 0.1);
  return { tickets, transport, meals, buffer, total: tickets + transport + meals + buffer };
}
