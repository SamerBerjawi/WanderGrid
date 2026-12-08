import { useMemo, useState, useTransition } from 'react';
import { addDaysISO } from '../../../utils/calendarModel';
import { findTravelWindows, type TravelWindowSearch, type WindowInput } from '../../../utils/sharedTravelWindows';
import { RpDateRangePicker } from '../DateFields';
import { RP_FIELD, RpField } from '../fields';
import { RpChip, RpEmpty, RpSection, RpSheet, RpToggle } from '../ui';
import { TravelWindowCard } from './TravelWindowCard';

interface Props {
    input: WindowInput;
    initialMembers: string[];
    onClose: () => void;
}

export function TravelWindowSheet({ input, initialMembers, onClose }: Props) {
    const [selected, setSelected] = useState(initialMembers);
    const [range, setRange] = useState({ start: addDaysISO(input.today, 1), end: addDaysISO(input.today, 120) });
    const [duration, setDuration] = useState('5');
    const [leave, setLeave] = useState('2');
    const [reserve, setReserve] = useState('0');
    const [allowConditional, setAllowConditional] = useState(false);
    const [search, setSearch] = useState<{ members: string[]; constraints: TravelWindowSearch }>();
    const [pending, startTransition] = useTransition();
    const result = useMemo(() => {
        if (!search) return;
        return findTravelWindows({ ...input, members: input.members.filter(member => search.members.includes(member.id)) }, search.constraints);
    }, [input, search]);

    return (
        <RpSheet open onClose={onClose} title="Find a travel window" width={530} modal>
            <form className="flex flex-col gap-4" onSubmit={event => {
                event.preventDefault();
                if (!selected.length || !range.start || !range.end) return;
                startTransition(() => setSearch({
                    members: selected,
                    constraints: {
                        from: range.start, to: range.end, minDays: Number(duration), maxDays: Number(duration),
                        maxLeavePerTraveler: Number(leave), allowConditional,
                        reserveByMember: Object.fromEntries(selected.map(id => [id, Number(reserve)])),
                    },
                }));
            }}>
                <RpSection title="Travelers">
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Travelers">
                        {input.members.map(member => (
                            <RpChip key={member.id} selected={selected.includes(member.id)} onClick={() => setSelected(ids =>
                                ids.includes(member.id) ? ids.filter(id => id !== member.id) : [...ids, member.id]
                            )}>{member.name}</RpChip>
                        ))}
                    </div>
                </RpSection>
                <RpField label="Departure and return range">
                    {id => <RpDateRangePicker id={id} label="Departure and return range" value={range} onChange={setRange} min={input.today} max={addDaysISO(input.today, 730)} />}
                </RpField>
                <div className="grid grid-cols-2 gap-x-3">
                    <RpField label="Days away">
                        {id => <input id={id} className={RP_FIELD} type="number" min={1} max={31} required value={duration} onChange={event => setDuration(event.target.value)} />}
                    </RpField>
                    <RpField label="Max leave per traveler">
                        {id => <input id={id} className={RP_FIELD} type="number" min={0} step={0.5} required value={leave} onChange={event => setLeave(event.target.value)} />}
                    </RpField>
                    <RpField label="Leave reserve per traveler">
                        {id => <input id={id} className={RP_FIELD} type="number" min={0} step={0.5} required value={reserve} onChange={event => setReserve(event.target.value)} />}
                    </RpField>
                </div>
                <RpToggle label="Include conditional windows" checked={allowConditional} onChange={setAllowConditional} />
                <button type="submit" className="min-h-11 self-start rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink disabled:opacity-50" disabled={pending || !selected.length || !range.start || !range.end}>
                    {pending ? 'Checking availability…' : 'Search windows'}
                </button>
                {result ? (
                    <RpSection title="Results">
                        <div aria-live="polite" className="flex flex-col gap-2">
                            {result.windows.map(window => <TravelWindowCard key={window.start} window={window} includeDates />)}
                            {result.windows.length === 0 ? <RpEmpty title="No window meets these constraints" /> : null}
                            {result.nearMiss && result.windows.length === 0 ? <TravelWindowCard window={result.nearMiss} includeDates /> : null}
                        </div>
                    </RpSection>
                ) : null}
            </form>
        </RpSheet>
    );
}
