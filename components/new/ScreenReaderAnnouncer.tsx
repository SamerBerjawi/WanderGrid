import React, { useEffect, useState } from 'react';
import { subscribeAnnouncements } from '../../services/announcer';

/**
 * Global screen-reader live regions mounted once inside `ShellNew`.
 * Uses alternating whitespace suffix so identical consecutive announcements
 * are still re-read reliably by VoiceOver / NVDA.
 */
export const ScreenReaderAnnouncer: React.FC = () => {
  const [polite, setPolite] = useState<{ id: number; text: string }>({ id: 0, text: '' });
  const [assertive, setAssertive] = useState<{ id: number; text: string }>({ id: 0, text: '' });

  useEffect(() => {
    return subscribeAnnouncements((event) => {
      const text = event.id % 2 === 0 ? `${event.message}\u00A0` : event.message;
      if (event.politeness === 'assertive') {
        setAssertive({ id: event.id, text });
      } else {
        setPolite({ id: event.id, text });
      }
    });
  }, []);

  return (
    <>
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {polite.text}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true" className="sr-only">
        {assertive.text}
      </div>
    </>
  );
};
