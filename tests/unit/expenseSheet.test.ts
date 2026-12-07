import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExpenseSheet } from '../../components/new/trip/ExpenseSheet';
import * as fxRates from '../../services/fxRates';
import type { Expense, User } from '../../types';

/** Promise.withResolvers for Node 20, which CI runs (it arrived in Node 22). */
const withResolvers = <T,>() => { let resolve!: (v: T) => void, reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

vi.mock('../../components/kokonutui/particle-button', () => ({
    default: ({ children, disabled, onClick }: React.ComponentProps<'button'>) =>
        React.createElement('button', { disabled, onClick }, children),
}));

vi.mock('../../components/new/DateFields', () => ({
    RpDatePicker: ({ id, value, onChange }: { id: string; value: string; onChange: (day: string) => void }) =>
        React.createElement('input', { id, type: 'date', value, onChange: (event: React.ChangeEvent<HTMLInputElement>) => onChange(event.target.value) }),
}));

const member = { id: 'm', name: 'Member', role: 'Admin' } as User;
const date = '2026-01-02';
const saved: Expense = { id: 'expense', title: 'Lunch', amount: 10, currency: 'USD', date, category: 'Food', rate: 0.9, paidBy: member.id, split: { mode: 'equal', among: [member.id] } };

describe('ExpenseSheet exchange rates', () => {
    let container: HTMLDivElement;
    let root: ReturnType<typeof createRoot>;
    const onSave = vi.fn(async (_expense: Expense) => {});
    const render = async (expense: Expense | null = saved, ledger = 'EUR') => act(async () => {
        root.render(React.createElement(ExpenseSheet, {
            open: true, expense, members: [member], ledger,
            defaults: { date, currency: 'USD', paidBy: member.id }, onSave, onClose: vi.fn(),
        }));
    });
    const setInput = async (selector: string, value: string) => act(async () => {
        const input = document.querySelector<HTMLInputElement>(selector)!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const button = (label = 'Save') => Array.from(document.querySelectorAll('button')).find(b => b.textContent?.trim() === label)!;
    const rateInput = () => document.querySelector<HTMLInputElement>('#expense-rate')!;
    const rate = (value: number) => ({ rate: value, date });

    beforeEach(() => {
        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
        onSave.mockClear();
        container = document.createElement('div');
        document.body.appendChild(container);
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
        vi.unstubAllGlobals();
    });

    it('blocks saving during lookup and after failure instead of using the old rate', async () => {
        const pending = withResolvers<fxRates.FxRate>();
        const lookup = vi.spyOn(fxRates, 'getRate').mockReturnValue(pending.promise);
        await render();
        expect(button().disabled).toBe(false);
        expect(rateInput().value).toBe('0.9');
        await setInput('[list="expense-currencies"]', 'GBP');
        expect(lookup).toHaveBeenLastCalledWith(date, 'GBP', 'EUR');
        expect(rateInput().value).toBe('');
        expect(button().disabled).toBe(true);
        await act(async () => pending.reject(new Error('Rate provider unavailable')));
        expect(document.body.textContent).toContain('Rate provider unavailable');
        expect(button().disabled).toBe(true);
        await setInput('#expense-rate', '1.17');
        await act(async () => button().click());
        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ currency: 'GBP', rate: 1.17 }));
    });

    it('looks up the selected transaction date and displays the actual reference date', async () => {
        const lookup = vi.spyOn(fxRates, 'getRate').mockResolvedValue(rate(0.94));
        await render();
        await setInput('input[type="date"]', '2026-01-03');
        expect(lookup).toHaveBeenLastCalledWith('2026-01-03', 'USD', 'EUR');
        expect(document.body.textContent).toContain('Frankfurter reference rate');
        await act(async () => button().click());
        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-01-03', rate: 0.94 }));
    });

    it('requires a new rate when the ledger changes and uses a rate of 1 for the same currency', async () => {
        const lookup = vi.spyOn(fxRates, 'getRate').mockReturnValue(new Promise(() => {}));
        await render();
        await render(saved, 'CAD');
        expect(lookup).toHaveBeenLastCalledWith(date, 'USD', 'CAD');
        expect(button().disabled).toBe(true);
        await setInput('[list="expense-currencies"]', 'CAD');
        await act(async () => button().click());
        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ currency: 'CAD', rate: 1 }));
    });

    it('keeps a manual rate when a late lookup resolves and can switch back to a lookup', async () => {
        const pending = withResolvers<fxRates.FxRate>();
        const lookup = vi.spyOn(fxRates, 'getRate').mockReturnValueOnce(pending.promise).mockResolvedValue(rate(0.94));
        await render(null);
        await setInput('[placeholder="0.00"]', '10');
        expect(button('Add expense').disabled).toBe(true);
        await setInput('#expense-rate', '0.91');
        await act(async () => pending.resolve(rate(0.95)));
        expect(rateInput().value).toBe('0.91');
        await act(async () => button("Use the day's rate again").click());
        expect(lookup).toHaveBeenCalledTimes(2);
        expect(rateInput().value).toBe('0.94');
        await act(async () => button('Add expense').click());
        expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ rate: 0.94 }));
    });
});
