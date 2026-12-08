interface NominalHoliday {
    date: string;
    name: string;
    isIncluded?: boolean;
}

export type WeekendRule = 'none' | 'monday' | 'lieu';

export function observedDate(date: string, rule: WeekendRule | undefined, workingDays: readonly number[], taken?: ReadonlySet<string>): string;
export function resolveHolidayDays<T extends NominalHoliday>(
    configs: ReadonlyArray<{ id: string; countryName?: string; year?: number; holidays?: T[] }>,
    rule: WeekendRule | undefined,
    workingDays: readonly number[],
): Array<T & { configId: string; observed: string; countryName: string; calendarYear?: number; counted: boolean; inLieu?: boolean }>;
