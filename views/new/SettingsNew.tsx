import React, { useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useSettingsData } from '../../hooks/useSettingsData';
import SwipeTabs from '../../components/kokonutui/swipe-tabs';
import { RpEmpty, useIsMobile } from '../../components/new/ui';
import { MobileNavBar } from '../../components/new/mobile/MobileNavBar';
import { WorkspacePane } from '../../components/new/settings/WorkspacePane';
import { MembersPane } from '../../components/new/settings/MembersPane';
import { IntegrationsPane } from '../../components/new/settings/IntegrationsPane';
import { GearPane } from '../../components/new/settings/GearPane';
import { CarriersPane } from '../../components/new/settings/CarriersPane';
import { DataPane } from '../../components/new/settings/DataPane';
import { LeavePane } from '../../components/new/settings/LeavePane';
import { FeaturesPane } from '../../components/new/settings/FeaturesPane';
import { ApiPane } from '../../components/new/settings/ApiPane';
import { card, StatTile } from '../../components/new/settings/SettingsParts';
import { Airplane, Backpack, CaretRight, Database, Gear, Key, Plugs, SquaresFour, SunHorizon, Users, type Icon } from '../../components/ui/hugeicons';
import { countKeys } from '../../utils/settingsModel';
import { cn } from '../../utils/cn';

/**
 * SettingsNew (UI_UX_DESIGN_REFERENCE.md §5.0): the redesigned settings, at /settings. Features come
 * from the data layer (workspace settings, members, backups, jobs, integrations); the layout is new:
 * three tiles, then a section list on wide screens that becomes Swipe Tabs below 1024px. Every section is
 * a Stack Panel of settings rows, with sheets for anything that needs a field. Admins change workspace-wide
 * things; everyone else gets their own preferences and a read-only view.
 */

type SectionId = 'workspace' | 'members' | 'leave' | 'features' | 'api' | 'integrations' | 'gear' | 'carriers' | 'data';
const TAB_KEY = 'wandergrid_settings_new_tab';

const SECTIONS: Array<{ id: SectionId; title: string; icon: Icon; admin?: boolean; pill: { bg: string; text: string; icon: string } }> = [
    { id: 'workspace', title: 'Workspace', icon: Gear, pill: { bg: 'bg-rp-ink', text: 'text-rp-on-ink', icon: 'text-rp-muted' } },
    { id: 'members', title: 'Members', icon: Users, pill: { bg: 'bg-rp-green', text: 'text-rp-paper', icon: 'text-rp-green' } },
    { id: 'leave', title: 'Leave', icon: SunHorizon, pill: { bg: 'bg-rp-sea', text: 'text-rp-paper', icon: 'text-rp-sea' } },
    { id: 'features', title: 'Features', icon: SquaresFour, pill: { bg: 'bg-rp-green', text: 'text-rp-paper', icon: 'text-rp-green' } },
    { id: 'api', title: 'API', icon: Key, pill: { bg: 'bg-rp-sea', text: 'text-rp-paper dark:text-rp-on-ink', icon: 'text-rp-sea' } },
    { id: 'integrations', title: 'Integrations', icon: Plugs, admin: true, pill: { bg: 'bg-rp-rust', text: 'text-rp-paper', icon: 'text-rp-rust' } },
    { id: 'gear', title: 'Gear', icon: Backpack, admin: true, pill: { bg: 'bg-rp-mustard', text: 'text-rp-on-mustard', icon: 'text-rp-ochre' } },
    { id: 'carriers', title: 'Carriers', icon: Airplane, admin: true, pill: { bg: 'bg-rp-navy', text: 'text-rp-paper dark:text-rp-on-ink', icon: 'text-rp-navy' } },
    { id: 'data', title: 'Data', icon: Database, admin: true, pill: { bg: 'bg-rp-ink', text: 'text-rp-on-ink', icon: 'text-rp-muted' } },
];

const readTab = (): SectionId => {
    try {
        const v = localStorage.getItem(TAB_KEY);
        return SECTIONS.some(s => s.id === v) ? (v as SectionId) : 'workspace';
    } catch { return 'workspace'; }
};

interface SettingsNewProps {
    theme: 'light' | 'dark' | 'auto';
    isDark: boolean;
    onThemeChange: (theme: 'light' | 'dark' | 'auto') => void;
    /** Opens a member's New page. */
    onOpenMember: (id: string) => void;
    /** Opens another New page (Flights, for importing). */
    onNavigate: (path: string) => void;
}

export const SettingsNew: React.FC<SettingsNewProps> = ({ theme, isDark, onThemeChange, onOpenMember, onNavigate }) => {
    const data = useSettingsData();
    const mobile = useIsMobile();
    const reduce = useReducedMotion();
    const scrollRef = useRef<HTMLDivElement>(null);
    const [tab, setTab] = useState<SectionId>(readTab);
    const [mobileSection, setMobileSection] = useState<SectionId | null>(null);

    const sections = useMemo(() => SECTIONS.filter(s => !s.admin || data.isAdmin), [data.isAdmin]);
    const active: SectionId = sections.some(s => s.id === tab) ? tab : 'workspace';
    const choose = (id: SectionId) => {
        setTab(id);
        try { localStorage.setItem(TAB_KEY, id); } catch { /* storage unavailable */ }
    };

    if (data.loading) {
        return (
            <div className="px-3 pt-2 sm:px-6" aria-busy="true">
                <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4">
                    <div className="h-12 w-48 animate-pulse rounded-full bg-rp-surface/70" />
                    <div className="h-20 animate-pulse rounded-rp-card bg-rp-surface/70" />
                    <div className="h-80 animate-pulse rounded-rp-card bg-rp-surface/70" />
                </div>
            </div>
        );
    }
    if (!data.settings) {
        return (
            <div className="px-3 pt-2 sm:px-6">
                <div className={cn('mx-auto w-full max-w-[1180px]', card)}>
                    <RpEmpty title="Couldn't load the settings" action={<button type="button" onClick={() => void data.reload()} className="inline-flex min-h-11 items-center rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink">Try again</button>}>
                        {data.error ?? 'Check your connection and try again.'}
                    </RpEmpty>
                </div>
            </div>
        );
    }

    const { settings, users } = data;
    const { set: keysSet, fromHost, total: keyTotal } = countKeys(settings);
    const gearCount = settings.masterPackingList?.length ?? 0;
    const carrierCount = settings.carriers?.length ?? 0;
    const admins = users.filter(u => u.role === 'Admin').length;

    const tabItems = sections.map(s => ({
        id: s.id,
        title: s.title,
        icon: s.icon,
        hideTitle: mobile && s.id !== active,
        iconClassName: active === s.id ? undefined : s.pill.icon,
    }));
    const activePill = SECTIONS.find(s => s.id === active)!.pill;

    const renderPane = (id: SectionId) => (
        <>
            {id === 'workspace' ? <WorkspacePane data={data} theme={theme} isDark={isDark} onThemeChange={onThemeChange} /> : null}
            {id === 'members' ? <MembersPane data={data} onOpenMember={onOpenMember} /> : null}
            {id === 'leave' ? <LeavePane data={data} /> : null}
            {id === 'features' ? <FeaturesPane data={data} /> : null}
            {id === 'api' ? <ApiPane /> : null}
            {id === 'integrations' && data.isAdmin ? <IntegrationsPane data={data} /> : null}
            {id === 'gear' && data.isAdmin ? <GearPane data={data} /> : null}
            {id === 'carriers' && data.isAdmin ? <CarriersPane data={data} /> : null}
            {id === 'data' && data.isAdmin ? <DataPane data={data} onNavigate={onNavigate} /> : null}
        </>
    );

    if (mobile) {
        const generalSections = sections.filter(s => !s.admin);
        const adminSections = sections.filter(s => s.admin);
        const detailOf = (id: SectionId): string | undefined => {
            if (id === 'members') return String(users.length);
            if (id === 'integrations') return `${keysSet}/${keyTotal}`;
            if (id === 'gear') return String(gearCount);
            if (id === 'carriers') return String(carrierCount);
            return undefined;
        };
        const renderGroup = (label: string, list: typeof sections) => (
            <section aria-label={label}>
                <p className="rp-mob-section-label">{label}</p>
                <div className="rp-mob-group rp-shadow-rest">
                    {list.map(s => {
                        const detail = detailOf(s.id);
                        return (
                            <button
                                key={s.id}
                                type="button"
                                onClick={() => {
                                    choose(s.id);
                                    setMobileSection(s.id);
                                    scrollRef.current?.scrollTo({ top: 0 });
                                }}
                                className="flex min-h-[52px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors active:bg-rp-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rp-muted"
                            >
                                <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', s.pill.bg, s.pill.text)}>
                                    <s.icon size={17} aria-hidden />
                                </span>
                                <span className="min-w-0 flex-1 truncate text-sm font-medium text-rp-ink">{s.title}</span>
                                {detail ? <span className="rp-tabular shrink-0 text-xs text-rp-muted">{detail}</span> : null}
                                <CaretRight size={16} className="shrink-0 text-rp-muted" aria-hidden />
                            </button>
                        );
                    })}
                </div>
            </section>
        );

        return (
            <div ref={scrollRef} className="custom-scrollbar h-full overflow-x-clip overflow-y-auto px-3 pt-0 pb-32">
                <AnimatePresence mode="wait" initial={false}>
                    {mobileSection !== null ? (() => {
                        const currentSec = sections.find(s => s.id === mobileSection) ?? sections[0];
                        return (
                            <motion.div
                                key={currentSec.id}
                                initial={reduce ? { opacity: 0 } : { opacity: 0, x: 20 }}
                                animate={{ opacity: 1, x: 0 }}
                                exit={reduce ? { opacity: 0 } : { opacity: 0, x: 16 }}
                                transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
                                className="mx-auto flex w-full max-w-[1180px] flex-col gap-4"
                            >
                                <MobileNavBar
                                    variant="pushed"
                                    title={currentSec.title}
                                    backLabel="Settings"
                                    onBack={() => {
                                        setMobileSection(null);
                                        scrollRef.current?.scrollTo({ top: 0 });
                                    }}
                                    scrollRef={scrollRef}
                                />
                                <div className="min-w-0">{renderPane(currentSec.id)}</div>
                            </motion.div>
                        );
                    })() : (
                        <motion.div
                            key="root"
                            initial={reduce ? { opacity: 0 } : { opacity: 0, x: -16 }}
                            animate={{ opacity: 1, x: 0 }}
                            exit={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
                            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
                            className="mx-auto flex w-full max-w-[1180px] flex-col gap-5"
                        >
                            <MobileNavBar variant="root" title="Settings" scrollRef={scrollRef} />
                            <div className="grid grid-cols-3 divide-x divide-rp-line/60 rounded-rp-tile bg-rp-surface py-3 text-center rp-shadow-rest">
                                <div className="flex min-w-0 flex-col items-center gap-0.5 px-2">
                                    <span className="rp-tabular text-lg font-semibold leading-tight text-rp-ink">{users.length}</span>
                                    <span className="text-2xs font-medium text-rp-muted">Members</span>
                                </div>
                                <div className="flex min-w-0 flex-col items-center gap-0.5 px-2">
                                    <span className="rp-tabular text-lg font-semibold leading-tight text-rp-ink">{keysSet}</span>
                                    <span className="text-2xs font-medium text-rp-muted">Keys</span>
                                </div>
                                <div className="flex min-w-0 flex-col items-center gap-0.5 px-2">
                                    <span className="rp-tabular text-lg font-semibold leading-tight text-rp-ink">{gearCount}</span>
                                    <span className="text-2xs font-medium text-rp-muted">Gear</span>
                                </div>
                            </div>
                            {renderGroup('General', generalSections)}
                            {data.isAdmin && adminSections.length > 0 ? renderGroup('Admin', adminSections) : null}
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
        );
    }

    return (
        <div className="custom-scrollbar h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4 lg:gap-6">
                <MobileNavBar variant="root" title="Settings" />
                <h1 className="hidden text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] sm:text-[2.34rem] md:block">Settings</h1>

                <div className="grid grid-cols-3 items-start gap-2 sm:gap-3 lg:gap-4">
                    <StatTile tone="ink" icon={Users} value={users.length} unit={users.length === 1 ? 'member' : 'members'} sub={`${admins} ${admins === 1 ? 'admin' : 'admins'}`} />
                    <StatTile tone="green" icon={Plugs} value={keysSet} unit={keysSet === 1 ? 'key' : 'keys'} sub={fromHost > 0 ? `${fromHost} from the host` : `of ${keyTotal} services`} />
                    <StatTile tone="mustard" icon={Backpack} value={gearCount} unit="gear" sub={`${carrierCount} ${carrierCount === 1 ? 'carrier' : 'carriers'}`} />
                </div>

                <div className="lg:grid lg:grid-cols-[13rem_minmax(0,1fr)] lg:items-start lg:gap-6">
                    <div className="lg:hidden">
                        <div className="-m-3 overflow-x-auto p-3 [scrollbar-width:none]">
                            <SwipeTabs
                                items={tabItems}
                                value={active}
                                onChange={id => choose(id as SectionId)}
                                panels={false}
                                label="Settings sections"
                                className="w-full sm:w-auto"
                                listClassName="bg-rp-surface rp-shadow-soft"
                                activeColor={activePill.bg}
                                activeTextColor={activePill.text}
                            />
                        </div>
                    </div>

                    <nav aria-label="Settings sections" className={cn(card, 'sticky top-2 hidden flex-col gap-1 p-2 lg:flex')}>
                        {sections.map(s => {
                            const on = s.id === active;
                            return (
                                <button
                                    key={s.id}
                                    type="button"
                                    aria-current={on ? 'page' : undefined}
                                    onClick={() => choose(s.id)}
                                    className={cn(
                                        'flex min-h-11 items-center gap-3 rounded-full px-4 text-left text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted',
                                        on ? `${s.pill.bg} ${s.pill.text}` : 'text-rp-ink hover:bg-rp-inset'
                                    )}
                                >
                                    <s.icon size={18} className={on ? undefined : s.pill.icon} aria-hidden />
                                    <span className="min-w-0 flex-1 truncate">{s.title}</span>
                                </button>
                            );
                        })}
                    </nav>

                    <div className="mt-4 min-w-0 lg:mt-0">
                        {renderPane(active)}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default SettingsNew;
