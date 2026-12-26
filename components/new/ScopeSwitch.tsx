import React from 'react';
import { SegmentedControl } from './controls';
import type { Scope } from '../../utils/scope';

/** Mine / Everyone: whose records a page counts. */
export const ScopeSwitch: React.FC<{ scope: Scope; onChange: (s: Scope) => void; className?: string }> = ({ scope, onChange, className }) => (
    <div className={className}>
        <SegmentedControl<Scope>
            compact
            label="Whose records to show"
            value={scope}
            onChange={onChange}
            options={[
                { value: 'mine', label: 'Mine' },
                { value: 'everyone', label: 'Everyone' },
            ]}
        />
    </div>
);
