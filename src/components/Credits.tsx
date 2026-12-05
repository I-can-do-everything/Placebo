import type { ReactNode } from 'react';
import { AUTHOR, REPO_URL } from '../lib/author';
import { Wordmark } from './Brand';

/** One sentence of credit with links, for the About dialog. */
export function BuiltBy({ className = '' }: { className?: string }) {
  return (
    <p className={className}>
      Designed and built by {AUTHOR.name}, a software developer working across full-stack development, machine learning and design. Find him on{' '}
      <a className="link" href={AUTHOR.github} target="_blank" rel="noreferrer">
        GitHub
      </a>
      ,{' '}
      <a className="link" href={AUTHOR.linkedin} target="_blank" rel="noreferrer">
        LinkedIn
      </a>{' '}
      or at{' '}
      <a className="link" href={AUTHOR.site} target="_blank" rel="noreferrer">
        murtaza-qureshi.vercel.app
      </a>
      . The source is{' '}
      <a className="link" href={REPO_URL} target="_blank" rel="noreferrer">
        open on GitHub
      </a>{' '}
      under the MIT licence.
    </p>
  );
}

const footLink = 'text-foot-ink underline decoration-foot-rule decoration-1 underline-offset-[5px] transition-colors duration-150 hover:decoration-foot-ink';

/**
 * The graphite footer shared by every page. `strip` is a band drawn along its top edge (the
 * landing page puts the example rule's trades there); `links` are the product links on the right.
 */
export function SiteFooter({ strip, links, extra }: { strip?: ReactNode; links: { href: string; label: string; external?: boolean }[]; extra?: ReactNode }) {
  const year = new Date().getFullYear();
  return (
    <footer className="bg-foot pb-12 text-foot-ink">
      {strip}
      <div className="mx-auto max-w-[1440px] px-6 sm:px-10 xl:px-20">
        <div className="grid grid-cols-1 gap-x-8 gap-y-12 pt-16 md:grid-cols-12 md:pt-24">
          <div className="md:col-span-4">
            <Wordmark href="/" inverse />
            <p className="mt-6 max-w-[24rem] text-base text-foot-ink-2">A free, open-source backtester that tests trading rules against chance. Everything runs in your browser. MIT licence.</p>
          </div>
          <div className="md:col-span-5 md:col-start-6 xl:col-span-4 xl:col-start-6">
            <p className="text-sm text-foot-ink-2">Designed and built by</p>
            <p className="mt-2 text-[32px] font-medium leading-10 tracking-[-0.02em]">{AUTHOR.name}</p>
            <p className="mt-2 max-w-[25rem] text-base text-foot-ink-2">A software developer working across full-stack development, machine learning and design.</p>
            <p className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-base">
              <a className={footLink} href={AUTHOR.github} target="_blank" rel="noreferrer">
                GitHub
              </a>
              <a className={footLink} href={AUTHOR.linkedin} target="_blank" rel="noreferrer">
                LinkedIn
              </a>
              <a className={footLink} href={AUTHOR.site} target="_blank" rel="noreferrer">
                murtaza-qureshi.vercel.app
              </a>
            </p>
          </div>
          <nav aria-label="Placebo" className="flex flex-col gap-2 text-base md:col-span-2 md:col-start-11">
            <p className="mb-2 text-sm text-foot-ink-2">Placebo</p>
            {links.map((l) => (
              <a key={l.href} className={`${footLink} self-start`} href={l.href} {...(l.external ? { target: '_blank', rel: 'noreferrer' } : {})}>
                {l.label}
              </a>
            ))}
            {extra}
          </nav>
        </div>
        <div className="mt-16 flex flex-col gap-2 border-t border-foot-rule pt-6 text-sm text-foot-ink-2 md:mt-24 md:flex-row md:justify-between">
          <span>© {year} {AUTHOR.name}</span>
          <span>Educational software. Past results are hypothetical and nothing here is investment advice.</span>
        </div>
      </div>
    </footer>
  );
}

export const SOURCE_LINK = { href: REPO_URL, label: 'Source code', external: true };
