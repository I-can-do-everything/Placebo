import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { loadSymbolDirectory, searchSymbols, type SymbolDirectory, type SymbolEntry } from '../lib/symbols';
import { inputCls } from './ui';

/**
 * The ticker box: free text, with suggestions from the bundled symbol directory (an ARIA 1.2
 * combobox with a list). Arrow keys move through the suggestions, Enter or a click picks one,
 * Escape closes the list. Any ticker can still be typed and loaded, listed or not.
 */
export function TickerSearch({
  id,
  value,
  onChange,
  onPick,
  describedBy,
  placeholder = 'SPY',
  inline = false,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  /** A suggestion was chosen: load it at once. */
  onPick: (symbol: string) => void;
  describedBy?: string;
  placeholder?: string;
  /** Show the suggestions in the flow under the box, for use inside a popover that scrolls. */
  inline?: boolean;
}) {
  const [dir, setDir] = useState<SymbolDirectory | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const statusId = useId();
  const listRef = useRef<HTMLUListElement>(null);

  const ensure = () => {
    if (dir || failed) return;
    loadSymbolDirectory()
      .then(setDir)
      .catch(() => setFailed(true));
  };

  const results = useMemo<SymbolEntry[]>(() => (dir && value.trim() ? searchSymbols(dir, value, 8) : []), [dir, value]);
  const showList = open && results.length > 0;

  useEffect(() => setActive(-1), [value]);
  useEffect(() => {
    if (active < 0) return;
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const pick = (e: SymbolEntry) => {
    onChange(e.s);
    setOpen(false);
    onPick(e.s);
  };

  return (
    <div className="relative">
      <input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        aria-describedby={[statusId, describedBy].filter(Boolean).join(' ')}
        className={`${inputCls} font-mono uppercase`}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
          ensure();
        }}
        onFocus={(e) => {
          e.currentTarget.select();
          ensure();
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            ensure();
            if (!showList) setOpen(true);
            else setActive((a) => (a + 1) % results.length);
          } else if (e.key === 'ArrowUp') {
            if (!showList) return;
            e.preventDefault();
            setActive((a) => (a <= 0 ? results.length - 1 : a - 1));
          } else if (e.key === 'Enter' && showList && active >= 0) {
            e.preventDefault();
            pick(results[active]);
          } else if (e.key === 'Escape' && showList) {
            e.preventDefault();
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
      />
      <span id={statusId} className="sr-only" aria-live="polite">
        {open && value.trim() && dir ? (results.length ? `${results.length} suggestions. Use the arrow keys to choose one.` : 'No suggestions. Press Enter to try the ticker as typed.') : ''}
      </span>
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label="Matching tickers"
        hidden={!showList}
        className={
          inline
            ? 'scroll-thin mt-1 max-h-72 overflow-y-auto'
            : 'scroll-thin absolute left-0 right-0 top-full z-50 mt-1 max-h-80 overflow-y-auto rounded border border-rule bg-paper-3 py-1 shadow-pop'
        }
      >
        {results.map((r, i) => (
          <li
            key={r.s}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            // Keep focus in the box, so the list does not close before the click lands.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(r)}
            onMouseMove={() => setActive(i)}
            className={`flex min-h-10 cursor-pointer items-center gap-3 px-2 text-sm ${i === active ? 'bg-brand-wash' : ''}`}
          >
            <span className="w-[5.5rem] shrink-0 truncate font-mono text-ink">{r.s}</span>
            <span className="min-w-0 flex-1 truncate text-ink-2">{r.n}</span>
            <span className="shrink-0 text-ink-3">{r.kind === 'FX' ? 'Currency' : r.kind}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
