import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Text for a polite live region that speaks at most once every `gapMs`. Messages that arrive inside
 * the gap are held, and only the newest is spoken when it ends, so a screen reader hears where
 * things stand rather than every step on the way. `now` skips the wait, for answers to something
 * the user just did. The same message twice in a row is spoken again, by toggling a trailing space
 * that screen readers ignore.
 */
export function useAnnouncer(gapMs = 20_000): [string, (message: string, now?: boolean) => void] {
  const [text, setText] = useState('');
  const last = useRef(0);
  const queued = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flip = useRef(false);

  const speak = useCallback((m: string) => {
    flip.current = !flip.current;
    last.current = Date.now();
    queued.current = null;
    setText(flip.current ? m : `${m} `);
  }, []);

  const announce = useCallback(
    (message: string, now = false) => {
      const wait = last.current + gapMs - Date.now();
      if (now || wait <= 0) {
        clearTimeout(timer.current);
        speak(message);
        return;
      }
      queued.current = message;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => queued.current && speak(queued.current), wait);
    },
    [gapMs, speak],
  );

  useEffect(() => () => clearTimeout(timer.current), []);
  return [text, announce];
}
