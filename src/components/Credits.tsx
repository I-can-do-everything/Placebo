import { AUTHOR, REPO_URL } from '../lib/author';

/** One sentence of credit with links. Used on the landing page, the app footer and the About dialog. */
export function BuiltBy({ className = '' }: { className?: string }) {
  return (
    <p className={className}>
      Built by {AUTHOR.name}, a software solutions developer who works as a full-stack developer, AI/ML engineer and creative designer. Find Murtaza on{' '}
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
      . The source code is{' '}
      <a className="link" href={REPO_URL} target="_blank" rel="noreferrer">
        open on GitHub
      </a>{' '}
      under the MIT license.
    </p>
  );
}
