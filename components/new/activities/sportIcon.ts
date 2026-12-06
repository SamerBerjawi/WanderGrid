import { sportGroup, type SportGroup } from '../../../utils/activityStats';
import { Bicycle, Dumbbell, Football, Hiking, Kayak, Running, Swimming, TennisBall, Walking, Workout, Yoga, type Icon } from '../../ui/hugeicons';

/** Hike, Bike, Run: one icon per sport group, and a closer one for the sports that have it (Apple Health brings many). */
export const GROUP_ICON: Record<SportGroup, Icon> = { run: Running, ride: Bicycle, hike: Hiking, swim: Swimming, other: Workout };
const SPORT_ICON: Record<string, Icon> = {
    Walk: Walking, Yoga, Pilates: Yoga, WeightTraining: Dumbbell, HIIT: Dumbbell, Crossfit: Dumbbell, Workout: Dumbbell,
    Tennis: TennisBall, TableTennis: TennisBall, Badminton: TennisBall, Squash: TennisBall, Pickleball: TennisBall, Padel: TennisBall,
    Soccer: Football, Football, Rugby: Football, Kayaking: Kayak, Canoeing: Kayak, StandUpPaddling: Kayak, Rowing: Kayak,
};
export const sportIcon = (sport: string): Icon => SPORT_ICON[sport] || GROUP_ICON[sportGroup(sport)];
