import React, { useMemo, useState } from 'react';
import { Check, Compass, Globe, MapPin, Plus, Sparkle, Trash } from '../../ui/hugeicons';
import type { VisitedItem } from '../../../types';
import type { AtlasData } from '../../../hooks/useAtlasData';
import type { PlacesData } from '../../../hooks/usePlaces';
import {
    CURATED_COLLECTIONS,
    createDefaultSmartRules,
    evaluateCuratedCollection,
    evaluateSmartCollection,
    type SmartCollectionRule,
    type SmartRuleCondition,
    type SmartRuleField,
} from '../../../utils/atlasCollections';
import { RpChip, RpEmpty } from '../ui';
import { cn } from '../../../utils/cn';

const SMART_RULES_KEY = 'wandergrid_atlas_smart_collections';

const readSmartRules = (): SmartCollectionRule[] => {
    try {
        const raw = localStorage.getItem(SMART_RULES_KEY);
        if (!raw) return createDefaultSmartRules();
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) && parsed.length > 0 ? parsed : createDefaultSmartRules();
    } catch {
        return createDefaultSmartRules();
    }
};

export interface CollectionsExplorerProps {
    data: AtlasData;
    places: PlacesData;
    query: string;
    onOpenCountryCode: (code: string, name: string) => void;
    onOpenCity: (city: VisitedItem) => void;
    onOpenPlaceId: (placeId: string) => void;
}

export const CollectionsExplorer: React.FC<CollectionsExplorerProps> = ({
    data,
    places,
    query,
    onOpenCountryCode,
    onOpenCity,
    onOpenPlaceId,
}) => {
    const [section, setSection] = useState<'curated' | 'smart' | 'library'>('curated');
    const [activeCuratedId, setActiveCuratedId] = useState<string>(CURATED_COLLECTIONS[0].id);
    const [memberFilter, setMemberFilter] = useState<'all' | 'visited' | 'remaining'>('all');

    const [smartRules, setSmartRules] = useState<SmartCollectionRule[]>(readSmartRules);
    const [activeSmartId, setActiveSmartId] = useState<string>(smartRules[0]?.id || 'smart_favorites');
    const [creatingSmart, setCreatingSmart] = useState(false);
    const [ruleName, setRuleName] = useState('');
    const [ruleLogic, setRuleLogic] = useState<'AND' | 'OR'>('AND');
    const [ruleField, setRuleField] = useState<SmartRuleField>('tag');
    const [ruleValue, setRuleValue] = useState('');

    const trackedAll = useMemo(() => [...data.countries, ...data.cities], [data.countries, data.cities]);

    const curatedEvaluations = useMemo(
        () => CURATED_COLLECTIONS.map(col => ({
            col,
            evalResult: evaluateCuratedCollection(col, trackedAll),
        })),
        [trackedAll],
    );

    const activeCurated = curatedEvaluations.find(x => x.col.id === activeCuratedId) || curatedEvaluations[0];

    const smartEvaluations = useMemo(
        () => smartRules.map(rule => ({
            rule,
            evalResult: evaluateSmartCollection(rule, trackedAll),
        })),
        [smartRules, trackedAll],
    );

    const activeSmart = smartEvaluations.find(x => x.rule.id === activeSmartId) || smartEvaluations[0];

    const persistRules = (next: SmartCollectionRule[]) => {
        setSmartRules(next);
        try { localStorage.setItem(SMART_RULES_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    };

    const createSmartRule = () => {
        const cleanName = ruleName.trim();
        if (!cleanName) return;
        const parsedVal: string | number | boolean =
            ruleField === 'minRating' ? Number(ruleValue || 4)
                : ruleField === 'favorite' ? true
                    : ruleValue.trim() || 'Europe';
        const cond: SmartRuleCondition = {
            id: `cond_${Date.now().toString(36)}`,
            field: ruleField,
            value: parsedVal,
        };
        const created: SmartCollectionRule = {
            id: `smart_${Date.now().toString(36)}`,
            name: cleanName,
            logic: ruleLogic,
            conditions: [cond],
            createdAt: new Date().toISOString().slice(0, 10),
        };
        const next = [created, ...smartRules];
        persistRules(next);
        setActiveSmartId(created.id);
        setCreatingSmart(false);
        setRuleName('');
        setRuleValue('');
    };

    const deleteSmartRule = (id: string) => {
        const next = smartRules.filter(r => r.id !== id);
        const safe = next.length > 0 ? next : createDefaultSmartRules();
        persistRules(safe);
        setActiveSmartId(safe[0].id);
    };

    const needle = query.trim().toLowerCase();

    return (
        <div className="space-y-4">
            {/* Sub-section selector */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Collection types">
                    <RpChip selected={section === 'curated'} onClick={() => setSection('curated')}>
                        <Globe size={13} className="inline mr-1" /> Curated Sets ({CURATED_COLLECTIONS.length})
                    </RpChip>
                    <RpChip selected={section === 'smart'} onClick={() => setSection('smart')}>
                        <Sparkle size={13} className="inline mr-1" /> Country/City Smart Sets ({smartRules.length})
                    </RpChip>
                    <RpChip selected={section === 'library'} onClick={() => setSection('library')}>
                        <Compass size={13} className="inline mr-1" /> Places Lists ({places.collections.length})
                    </RpChip>
                </div>
                {section === 'smart' ? (
                    <button
                        type="button"
                        onClick={() => setCreatingSmart(v => !v)}
                        className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rp-ink px-3.5 text-xs font-semibold text-rp-on-ink"
                    >
                        <Plus size={13} /> New smart collection
                    </button>
                ) : null}
            </div>

            {section === 'curated' && activeCurated ? (
                <div className="grid gap-4 lg:grid-cols-12">
                    <div className="lg:col-span-4 space-y-2.5">
                        {curatedEvaluations.map(({ col, evalResult }) => (
                            <button
                                key={col.id}
                                type="button"
                                onClick={() => setActiveCuratedId(col.id)}
                                className={cn(
                                    'w-full text-left rounded-rp-tile border p-3.5 transition-colors space-y-2',
                                    activeCurated.col.id === col.id
                                        ? 'border-at-emerald bg-at-emerald/10'
                                        : 'border-rp-line bg-rp-surface hover:bg-rp-inset/60',
                                )}
                            >
                                <div className="flex items-start justify-between gap-2">
                                    <span className="font-semibold text-sm text-rp-ink">{col.title}</span>
                                    <span className="text-xs font-semibold text-at-emerald rp-tabular">
                                        {evalResult.visitedCount}/{evalResult.totalEligible}
                                    </span>
                                </div>
                                <div className="h-1.5 w-full overflow-hidden rounded-full bg-rp-inset">
                                    <div className="h-full rounded-full bg-at-emerald transition-all" style={{ width: `${evalResult.percentage}%` }} />
                                </div>
                                <p className="text-xs text-rp-muted">{col.source}</p>
                            </button>
                        ))}
                    </div>

                    <div className="lg:col-span-8 rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-4">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                                <div className="flex items-center gap-2">
                                    <h3 className="text-base font-semibold text-rp-ink">{activeCurated.col.title}</h3>
                                    <span className="rounded-full border border-rp-line bg-rp-inset px-2 py-0.5 text-xs text-rp-muted">
                                        v{activeCurated.col.version}
                                    </span>
                                </div>
                                <p className="text-xs text-rp-muted mt-0.5">{activeCurated.col.disclaimer}</p>
                            </div>
                            <div className="flex items-center gap-1.5">
                                {(['all', 'visited', 'remaining'] as const).map(f => (
                                    <RpChip key={f} selected={memberFilter === f} onClick={() => setMemberFilter(f)}>
                                        {f === 'all' ? 'All' : f === 'visited' ? 'Visited' : 'To go'}
                                    </RpChip>
                                ))}
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {activeCurated.evalResult.entries
                                .filter(e =>
                                    (memberFilter === 'all' || (memberFilter === 'visited' ? e.visited : !e.visited))
                                    && (!needle || e.member.name.toLowerCase().includes(needle) || e.member.countryCode.toLowerCase().includes(needle)),
                                )
                                .map(({ member, visited, matchedItem }) => (
                                    <button
                                        key={member.key}
                                        type="button"
                                        onClick={() => {
                                            if (matchedItem) onOpenCity(matchedItem);
                                            else onOpenCountryCode(member.countryCode, member.name);
                                        }}
                                        className={cn(
                                            'flex min-h-12 items-center justify-between gap-2 rounded-rp-inset border px-3 py-2 text-left transition-colors',
                                            visited
                                                ? 'border-at-emerald/40 bg-at-emerald/10 text-rp-ink'
                                                : 'border-rp-line bg-rp-inset/40 text-rp-ink hover:border-rp-ink/40',
                                        )}
                                    >
                                        <div className="min-w-0">
                                            <p className="text-sm font-medium truncate">{member.name}</p>
                                            <p className="text-xs text-rp-muted truncate">
                                                {member.countryCode}{member.designation ? ` · ${member.designation}` : ''}
                                            </p>
                                        </div>
                                        {visited ? (
                                            <span className="shrink-0 inline-flex items-center gap-1 rounded-full bg-at-emerald/20 px-2 py-0.5 text-xs font-semibold text-at-emerald">
                                                <Check size={12} /> Visited
                                            </span>
                                        ) : (
                                            <span className="shrink-0 text-xs text-rp-muted">Open</span>
                                        )}
                                    </button>
                                ))}
                        </div>
                    </div>
                </div>
            ) : null}

            {section === 'smart' ? (
                <div className="space-y-4">
                    {creatingSmart ? (
                        <div className="rounded-rp-card bg-rp-surface p-4 rp-shadow-rest space-y-3 border border-rp-line">
                            <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">New Typed Smart Rule (no arbitrary scripts)</p>
                            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                                <input
                                    type="text"
                                    value={ruleName}
                                    onChange={e => setRuleName(e.target.value)}
                                    placeholder="Collection name (e.g. Alpine Rails)"
                                    className="h-10 sm:col-span-2 rounded-rp-inset border border-rp-line bg-rp-inset px-3 text-sm text-rp-ink"
                                />
                                <select value={ruleField} onChange={e => setRuleField(e.target.value as SmartRuleField)} className="h-10 rounded-rp-inset border border-rp-line bg-rp-inset px-2.5 text-sm text-rp-ink">
                                    <option value="tag">Tag equals</option>
                                    <option value="continent">Continent equals</option>
                                    <option value="country">Country code (ISO)</option>
                                    <option value="status">Status equals</option>
                                    <option value="minRating">Min star rating (1-5)</option>
                                    <option value="year">Visited in year (YYYY)</option>
                                    <option value="favorite">Is Favorite</option>
                                </select>
                                {ruleField !== 'favorite' ? (
                                    <input
                                        type="text"
                                        value={ruleValue}
                                        onChange={e => setRuleValue(e.target.value)}
                                        placeholder={ruleField === 'minRating' ? '4' : ruleField === 'year' ? '2024' : 'Europe / rail / visited'}
                                        className="h-10 rounded-rp-inset border border-rp-line bg-rp-inset px-3 text-sm text-rp-ink"
                                    />
                                ) : (
                                    <select value={ruleLogic} onChange={e => setRuleLogic(e.target.value as 'AND' | 'OR')} className="h-10 rounded-rp-inset border border-rp-line bg-rp-inset px-2.5 text-sm text-rp-ink">
                                        <option value="AND">Match all</option>
                                        <option value="OR">Match any</option>
                                    </select>
                                )}
                            </div>
                            <div className="flex justify-end gap-2">
                                <button type="button" onClick={() => setCreatingSmart(false)} className="px-3 py-1.5 text-xs text-rp-muted">Cancel</button>
                                <button type="button" disabled={!ruleName.trim()} onClick={createSmartRule} className="rounded-full bg-at-emerald px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-40">Save collection</button>
                            </div>
                        </div>
                    ) : null}

                    <div className="grid gap-4 lg:grid-cols-12">
                        <div className="lg:col-span-4 space-y-2">
                            {smartEvaluations.map(({ rule, evalResult }) => (
                                <div
                                    key={rule.id}
                                    className={cn(
                                        'rounded-rp-tile border p-3.5 transition-colors flex items-start justify-between gap-2',
                                        activeSmart?.rule.id === rule.id
                                            ? 'border-rp-ink bg-rp-surface rp-shadow-rest'
                                            : 'border-rp-line bg-rp-surface/70 hover:bg-rp-surface',
                                    )}
                                >
                                    <button type="button" onClick={() => setActiveSmartId(rule.id)} className="text-left flex-1 min-w-0">
                                        <p className="font-semibold text-sm text-rp-ink truncate">{rule.name}</p>
                                        <p className="text-xs text-rp-muted rp-tabular">
                                            {evalResult.totalEligible} matches ({evalResult.visitedCount} visited)
                                        </p>
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`Delete smart rule ${rule.name}`}
                                        onClick={() => deleteSmartRule(rule.id)}
                                        className="p-1.5 text-rp-muted hover:text-rp-terra"
                                    >
                                        <Trash size={14} />
                                    </button>
                                </div>
                            ))}
                        </div>

                        <div className="lg:col-span-8 rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-3">
                            {activeSmart ? (
                                <>
                                    <div className="flex items-center justify-between gap-2">
                                        <div>
                                            <h3 className="text-base font-semibold text-rp-ink">{activeSmart.rule.name}</h3>
                                            <p className="text-xs text-rp-muted">
                                                Browser-local rules for countries &amp; cities ({activeSmart.rule.logic}) · Unique identities (transit excluded unless requested)
                                            </p>
                                        </div>
                                        <span className="text-sm font-semibold text-at-emerald rp-tabular">
                                            {activeSmart.evalResult.visitedCount}/{activeSmart.evalResult.totalEligible} ({activeSmart.evalResult.percentage}%)
                                        </span>
                                    </div>
                                    {activeSmart.evalResult.entries.length === 0 ? (
                                        <RpEmpty title="No matching places yet">
                                            Rate places, add tags, or adjust smart rule criteria to populate this collection dynamically.
                                        </RpEmpty>
                                    ) : (
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                            {activeSmart.evalResult.entries.map(({ member, visited }) => (
                                                <button
                                                    key={member.id}
                                                    type="button"
                                                    onClick={() => member.type === 'country' ? onOpenCountryCode(member.code, member.name) : onOpenCity(member)}
                                                    className="flex min-h-11 items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-inset/40 px-3 py-2 text-left hover:border-rp-ink"
                                                >
                                                    <div className="min-w-0">
                                                        <p className="text-sm font-medium text-rp-ink truncate">{member.name}</p>
                                                        <p className="text-xs text-rp-muted truncate">
                                                            {member.type === 'country' ? member.code : member.countryName || member.countryCode}
                                                            {member.rating ? ` · ★${member.rating}` : ''}
                                                        </p>
                                                    </div>
                                                    <span className={cn('text-xs font-medium', visited ? 'text-at-emerald' : 'text-rp-muted')}>
                                                        {visited ? 'Visited' : 'Saved'}
                                                    </span>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </>
                            ) : null}
                        </div>
                    </div>
                </div>
            ) : null}

            {section === 'library' ? (
                <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-4">
                    {places.loading ? (
                        <p className="text-sm text-rp-muted">Loading Places Library collections...</p>
                    ) : places.collections.length === 0 ? (
                        <RpEmpty title="No Places Library collections yet">
                            Open the Places tab → Collections to create curated lists of restaurants, sights, and stays that sync across your workspace.
                        </RpEmpty>
                    ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {places.collections.map(col => (
                                <div key={col.id} className="rounded-rp-inset border border-rp-line bg-rp-inset/40 p-4 space-y-2">
                                    <div className="flex items-center justify-between gap-2">
                                        <p className="font-semibold text-sm text-rp-ink">{col.name}</p>
                                        <span className="text-xs text-rp-muted rp-tabular">
                                            {(col.placeIds || []).length} places
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {(col.placeIds || []).slice(0, 6).map(pid => {
                                            const p = places.byId.get(pid);
                                            if (!p) return null;
                                            return (
                                                <button
                                                    key={pid}
                                                    type="button"
                                                    onClick={() => onOpenPlaceId(pid)}
                                                    className="inline-flex items-center gap-1 rounded-full bg-rp-surface border border-rp-line px-2.5 py-0.5 text-xs text-rp-ink hover:border-rp-ink"
                                                >
                                                    <MapPin size={10} /> {p.name}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            ) : null}
        </div>
    );
};
