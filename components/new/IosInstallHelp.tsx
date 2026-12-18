import React from 'react';
import { RpDialog } from './RpDialog';
import { dialogButton } from './dialogButton';
import { CheckCircle, Desktop, DeviceMobile, Export, PlusSquare, type Icon } from '../ui/hugeicons';
import type { PWAPlatform } from '../../hooks/usePWA';

const IOS_STEPS: { icon: Icon; title: string; text: string }[] = [
  { icon: Export, title: 'Tap Share', text: 'In Safari, tap the Share icon in the toolbar.' },
  { icon: PlusSquare, title: 'Add to Home Screen', text: 'Scroll down and choose Add to Home Screen.' },
  { icon: CheckCircle, title: 'Tap Add', text: 'WanderGrid then opens full screen from your home screen.' },
];

const MACOS_STEPS: { icon: Icon; title: string; text: string }[] = [
  { icon: Export, title: 'Open File or Share', text: 'In Safari, choose File in the menu bar or click the Share button.' },
  { icon: PlusSquare, title: 'Add to Dock', text: 'Select Add to Dock from the menu.' },
  { icon: CheckCircle, title: 'Click Add', text: 'WanderGrid opens in its own app window straight from your Dock.' },
];

/** How to install on iPhone, iPad, or macOS Safari, where there is no install prompt (loaded when first needed by PWAInstallBanner). */
const IosInstallHelp: React.FC<{ open: boolean; platform?: PWAPlatform; onClose: () => void }> = ({ open, platform, onClose }) => {
  const isMacSafari = platform === 'macos-safari';
  const steps = isMacSafari ? MACOS_STEPS : IOS_STEPS;
  return (
    <RpDialog
      open={open}
      onClose={onClose}
      title={isMacSafari ? 'Add to your Dock' : 'Install on iPhone or iPad'}
      icon={isMacSafari ? Desktop : DeviceMobile}
      peekHeight={170}
      actions={<button type="button" data-autofocus onClick={onClose} className={dialogButton('primary')}>Got it</button>}
    >
      <ol className="flex flex-col gap-2">
        {steps.map((step, i) => (
          <li key={step.title} className="flex items-start gap-3 rounded-rp-inset bg-rp-inset p-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-rp-surface text-rp-ink" aria-hidden><step.icon size={18} /></span>
            <span className="flex flex-col">
              <span className="text-sm font-medium text-rp-ink">{i + 1}. {step.title}</span>
              <span className="text-sm text-rp-muted">{step.text}</span>
            </span>
          </li>
        ))}
      </ol>
    </RpDialog>
  );
};

export default IosInstallHelp;
