import React from 'react';
import { ArrowLeft } from '../ui/hugeicons';
import { RpEmpty } from './ui';

/**
 * Shown in place of a page whose module an admin turned off for the workspace (WG-01). Its data is kept: it comes
 * back as it was when the module is turned on again (Settings > Features).
 */
export const ModuleOffNew: React.FC<{ label: string; isAdmin: boolean; onHome: () => void; onSettings: () => void }> = ({ label, isAdmin, onHome, onSettings }) => (
    <div className="px-3 pt-2 sm:px-6">
        <div className="mx-auto w-full max-w-[1180px] rounded-rp-card bg-rp-surface rp-shadow-rest">
            <RpEmpty
                title={`${label} is turned off`}
                action={
                    <div className="flex flex-wrap justify-center gap-2">
                        {isAdmin ? (
                            <button type="button" onClick={onSettings} className="inline-flex min-h-11 items-center rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-surface">
                                Open Features settings
                            </button>
                        ) : null}
                        <button type="button" onClick={onHome} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-surface">
                            <ArrowLeft size={16} aria-hidden /> Back to dashboard
                        </button>
                    </div>
                }
            >
                {isAdmin
                    ? `${label} is off for this workspace. Nothing was deleted: turn it on again in Settings > Features and everything is back.`
                    : `An admin turned ${label} off for this workspace. Nothing was deleted; ask them if you need it.`}
            </RpEmpty>
        </div>
    </div>
);
