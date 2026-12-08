import React, { useCallback, useEffect, useState } from 'react';
import { API_SCOPES, TOKEN_LIMITS, tokenState, type ApiScope } from '../../../backend_files/platform/apiCore.mjs';
import { createApiToken, fetchOpenApi, listApiTokens, revokeApiToken, type ApiTokenInfo, type NewApiToken } from '../../../services/apiTokens';
import { dataService } from '../../../services/mockDb';
import { errorMessage, toast } from '../../../services/toast';
import { formatDate } from '../../../utils/formatters';
import { RpEmpty, RpSection, RpSheet, RpToggle } from '../ui';
import { RpField } from '../fields';
import { Copy, DownloadSimple, Key, Plus, Trash, Warning } from '../../ui/hugeicons';
import { CANCEL_BTN, FIELD, GHOST_BTN, HoldSheet, PaneHeader, StatusChip, card } from './SettingsParts';
import { cn } from '../../../utils/cn';

/**
 * Settings > API (WG-01, D-20; UI decision 364): each member's own API tokens for scripts and other apps. A token acts
 * as its member, limited to the scopes picked here, and its secret is shown once. Revoking is immediate.
 */

const day = (iso?: string | null) => (iso ? formatDate(iso.slice(0, 10), 'short-with-year') : '');

const download = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
};

const NewTokenSheet: React.FC<{ open: boolean; onClose: () => void; onMade: () => void }> = ({ open, onClose, onMade }) => {
    const [name, setName] = useState('');
    const [scopes, setScopes] = useState<ApiScope[]>(['trips:read']);
    const [days, setDays] = useState<number>(TOKEN_LIMITS.defaultExpiryDays);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const [made, setMade] = useState<NewApiToken | null>(null);
    useEffect(() => { if (open) { setName(''); setScopes(['trips:read']); setDays(TOKEN_LIMITS.defaultExpiryDays); setError(''); setMade(null); } }, [open]);

    const toggle = (id: ApiScope, on: boolean) => setScopes(s => (on ? [...s, id] : s.filter(x => x !== id)));
    const create = async () => {
        setBusy(true);
        setError('');
        try {
            const res = await createApiToken(name.trim(), scopes, days);
            setMade(res);
            onMade();
        } catch (e) {
            setError(errorMessage(e, "The token couldn't be made."));
        } finally { setBusy(false); }
    };
    const copy = async () => {
        if (!made) return;
        try { await navigator.clipboard.writeText(made.token); toast.success('Token copied'); } catch { toast.error('Copy failed: select the token and copy it by hand.'); }
    };

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title={made ? 'Copy your token now' : 'New API token'}
            subtitle={made ? "This is the only time it is shown. Keep it like a password." : 'It acts as you, limited to what you pick.'}
            width={460}
            footer={made ? (
                <button type="button" onClick={onClose} className="inline-flex min-h-11 items-center rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted">Done</button>
            ) : (
                <>
                    <button type="button" onClick={onClose} className={CANCEL_BTN}>Cancel</button>
                    <button type="button" disabled={busy || !name.trim() || !scopes.length} onClick={() => void create()} className="inline-flex min-h-11 items-center rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50">
                        {busy ? 'Making…' : 'Make token'}
                    </button>
                </>
            )}
        >
            {made ? (
                <div className="flex flex-col gap-3">
                    <div className="flex items-center gap-2 rounded-rp-inset bg-rp-inset p-3">
                        <code className="min-w-0 flex-1 break-all font-mono text-sm text-rp-ink" data-testid="new-api-token">{made.token}</code>
                        <button type="button" onClick={() => void copy()} aria-label="Copy token" className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-rp-surface text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"><Copy size={18} aria-hidden /></button>
                    </div>
                    <p className="text-sm text-rp-muted">Send it as <code className="font-mono">Authorization: Bearer …</code> to <code className="font-mono">{window.location.origin}/api/v1</code>. Never put it in a link.</p>
                </div>
            ) : (
                <div className="flex flex-col gap-4">
                    <RpField label="Name" icon={Key} error={error}>
                        {id => (
                            <input id={id} value={name} maxLength={TOKEN_LIMITS.nameLength} placeholder="e.g. Home dashboard" autoFocus autoComplete="off"
                                onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.preventDefault(); }} className={FIELD} />
                        )}
                    </RpField>
                    <RpSection title="What it may do">
                        {API_SCOPES.map(s => (
                            <RpToggle key={s.id} label={s.label} hint={s.description} checked={scopes.includes(s.id)} onChange={on => toggle(s.id, on)} />
                        ))}
                    </RpSection>
                    <fieldset className="flex flex-col gap-2">
                        <legend className="mb-2 px-1 text-xs font-medium text-rp-muted">Expires after</legend>
                        <div className="flex flex-wrap gap-2">
                            {TOKEN_LIMITS.expiryDays.map(d => (
                                <label key={d} className={cn('inline-flex min-h-11 cursor-pointer items-center rounded-full px-4 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-rp-muted', days === d ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-ink')}>
                                    <input type="radio" name="api-token-expiry" className="sr-only" checked={days === d} onChange={() => setDays(d)} />
                                    {d === 365 ? '1 year' : `${d} days`}
                                </label>
                            ))}
                        </div>
                    </fieldset>
                </div>
            )}
        </RpSheet>
    );
};

export const ApiPane: React.FC = () => {
    const server = import.meta.env.PROD || dataService.isDatabaseMode();
    const [tokens, setTokens] = useState<ApiTokenInfo[] | null>(null);
    const [failed, setFailed] = useState('');
    const [sheet, setSheet] = useState(false);
    const [revoking, setRevoking] = useState<ApiTokenInfo | null>(null);

    const load = useCallback(async () => {
        try { setTokens(await listApiTokens()); setFailed(''); } catch (e) { setFailed(errorMessage(e, "The tokens couldn't be loaded.")); }
    }, []);
    useEffect(() => { if (server) void load(); }, [server, load]);

    const saveSpec = async () => {
        try { download('wandergrid-openapi.json', JSON.stringify(await fetchOpenApi(), null, 2)); } catch (e) { toast.error(errorMessage(e, "The API description couldn't be downloaded.")); }
    };

    if (!server) {
        return (
            <div className={card}>
                <RpEmpty title="API tokens need the server">Local mode keeps everything in this browser, so there is no API to call.</RpEmpty>
            </div>
        );
    }
    const active = (tokens ?? []).filter(t => tokenState(t) === 'active').length;

    return (
        <div className="flex flex-col gap-4">
            <div className={cn(card, 'p-4 sm:p-5')}>
                <PaneHeader icon={Key} title="API tokens" count={tokens ? active : undefined} accent="text-rp-sea"
                    actions={(
                        <>
                            <button type="button" onClick={() => void saveSpec()} className={GHOST_BTN}><DownloadSimple size={16} aria-hidden /> API description</button>
                            <button type="button" onClick={() => setSheet(true)} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-4 text-sm font-medium text-rp-on-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"><Plus size={16} aria-hidden /> New token</button>
                        </>
                    )}
                />
                <p className="px-1 pb-3 text-sm text-rp-muted">
                    Tokens let your scripts and other apps read or change your WanderGrid data, as you and never more than you can. Each one has only the permissions you pick and stops working when it expires or you revoke it. Changing your password does not revoke them.
                </p>
                {failed ? <p role="alert" className="flex items-center gap-2 px-1 text-sm text-rp-rust"><Warning size={16} aria-hidden /> {failed}</p> : null}
                {tokens && !tokens.length ? <p className="px-1 py-2 text-sm text-rp-muted">No tokens yet.</p> : null}
                {tokens && tokens.length ? (
                    <ul className="flex flex-col gap-2" aria-label="Your API tokens">
                        {tokens.map(t => {
                            const state = tokenState(t);
                            return (
                                <li key={t.id} className={cn('flex flex-wrap items-start justify-between gap-3 rounded-rp-inset bg-rp-inset/60 px-4 py-3')}>
                                    <div className="min-w-0 flex-1">
                                        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-rp-ink">
                                            {t.name}
                                            <code className="font-mono text-xs text-rp-muted">{t.prefix}…</code>
                                            {state === 'active' ? <StatusChip tone="green">Active</StatusChip> : state === 'expired' ? <StatusChip tone="muted">Expired</StatusChip> : <StatusChip tone="muted">Revoked</StatusChip>}
                                        </p>
                                        <p className="mt-1 text-xs text-rp-muted">{t.scopes.map(s => API_SCOPES.find(x => x.id === s)?.label ?? s).join(' · ')}</p>
                                        <p className="mt-1 text-xs text-rp-muted">
                                            Made {day(t.createdAt)}
                                            {state === 'revoked' ? ` · revoked ${day(t.revokedAt)}` : state === 'expired' ? ` · expired ${day(t.expiresAt)}` : ` · expires ${day(t.expiresAt)}`}
                                            {` · ${t.lastUsedAt ? `last used ${day(t.lastUsedAt)}` : 'never used'}`}
                                        </p>
                                    </div>
                                    {state === 'active' ? (
                                        <button type="button" onClick={() => setRevoking(t)} aria-label={`Revoke ${t.name}`} className={GHOST_BTN}><Trash size={16} aria-hidden /> Revoke</button>
                                    ) : null}
                                </li>
                            );
                        })}
                    </ul>
                ) : null}
            </div>
            <NewTokenSheet open={sheet} onClose={() => setSheet(false)} onMade={() => void load()} />
            <HoldSheet
                open={revoking !== null}
                title={`Revoke ${revoking?.name ?? 'token'}?`}
                holdLabel="Hold to revoke"
                onClose={() => setRevoking(null)}
                onConfirm={async () => {
                    if (!revoking) return;
                    await revokeApiToken(revoking.id);
                    toast.success('Token revoked');
                    await load();
                }}
            >
                Anything using it stops working at once. This cannot be undone; make a new token if you need one again.
            </HoldSheet>
        </div>
    );
};
