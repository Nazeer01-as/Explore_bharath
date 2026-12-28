import type { TravellerProfileInput } from '../../shared/types';
import { todayIST } from '../../shared/date';

/** Trip defaults the traveller saved on this device. */
export type Preferences = Pick<
  TravellerProfileInput,
  'interests' | 'budgetInr' | 'transportMode' | 'travelPace' | 'crowdTolerance' | 'travellers'
>;

const KEY = 'eb_preferences';
export const DEFAULT_PREFERENCES: Preferences = {
  interests: ['history'],
  budgetInr: 3000,
  transportMode: 'DRIVE',
  travelPace: 'moderate',
  crowdTolerance: 'moderate',
  travellers: 2,
};

export function loadPreferences(): Preferences {
  try {
    return { ...DEFAULT_PREFERENCES, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function savePreferences(value: Preferences): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function defaultProfile(): TravellerProfileInput {
  return {
    ...loadPreferences(),
    startingLocation: '',
    city: '',
    travelDate: todayIST(1),
    startTime: '09:00',
    availableHours: 8,
    tripDays: 1,
    visitorType: 'indian',
    weatherAware: true,
    preferredAttractions: [],
    groupType: 'family',
  };
}
