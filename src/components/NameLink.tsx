import type { ReactNode } from 'react';
import { feedHref, nameFilters } from '../lib/logSearch';
import type { NamePage } from '../lib/logSearch';
import { inAppClick } from './LogCard';

/** A traveller's or a civilization's name, linked to their page (#14, `?traveller=` / `?civilization=`, FE-4). */
export function NameLink({ page, onOpen }: { page: NamePage; onOpen: (page: NamePage) => void }) {
  return (
    <a className="name-link" href={feedHref(nameFilters(page))} onClick={(event) => inAppClick(event, () => onOpen(page))}>
      {page.name}
    </a>
  );
}

/** A translated sentence with its `{{name}}` placeholder replaced by an element, such as a name link. */
export function withName(template: string, name: ReactNode): ReactNode {
  const [before, ...rest] = template.split('{{name}}');
  return rest.length === 0 ? template : <>{before}{name}{rest.join('{{name}}')}</>;
}

/** A list of names as links, separated by commas, or as plain text without `onOpen`. */
export function NameList({ names, kind, onOpen }: { names: string[]; kind: NamePage['kind']; onOpen?: (page: NamePage) => void }) {
  if (!onOpen) return <>{names.join(', ')}</>;
  return <>{names.map((name, index) => <span key={name}>{index > 0 && ', '}<NameLink page={{ kind, name }} onOpen={onOpen} /></span>)}</>;
}
