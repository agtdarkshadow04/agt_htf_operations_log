import { useEffect, useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { apiRequest, isAbortError } from '../lib/client';
import { fieldErrorText } from '../lib/errors';
import { EVENT_TYPES, GALAXIES, SIGNIFICANCES } from '../lib/logFields';
import { SEARCH_LIMITS, emptyFilters, hasFilters, validateLogFilters } from '../lib/logSearch';
import type { LogFilters } from '../lib/logSearch';
import type { Translations } from '../translations';
import { TextField } from './TextField';

interface Facets { regions: string[]; systems: string[]; travellers: string[]; civilizations: string[] }

interface LogSearchProps {
  filters: LogFilters;
  translations: Translations;
  /** Applies a search: the feed's address changes (FE-4) and the list reloads. */
  onSearch: (filters: LogFilters) => void;
  /** Where the name fields' suggestions come from: the published logs, or the Manage page's logs (#44). */
  facetsPath?: string;
}

/**
 * The feed's search and filters (#13): words, then event type, significance, places, a traveller, a civilization and a
 * range of start dates. Checked here with the server's rules first (FE-6); everything lives in the address bar.
 */
export function LogSearch({ filters, translations: t, onSearch, facetsPath = '/api/logs/facets' }: LogSearchProps) {
  const [draft, setDraft] = useState<LogFilters>(filters);
  const [errors, setErrors] = useState<Partial<Record<keyof LogFilters, string>>>({});
  const [facets, setFacets] = useState<Facets | null>(null);
  const id = useId();
  const moreSet = Object.entries(filters).some(([key, value]) => key !== 'q' && value !== '');

  // A search from the address bar (back, forward, a shared link) replaces what was typed.
  useEffect(() => { setDraft(filters); setErrors({}); }, [filters]);

  // Suggestions for the name fields; the form works without them.
  useEffect(() => {
    const controller = new AbortController();
    apiRequest<Facets>(facetsPath, { signal: controller.signal }).then(setFacets).catch((error: unknown) => {
      if (!isAbortError(error)) setFacets(null);
    });
    return () => controller.abort();
  }, [facetsPath]);

  const labels: Record<keyof LogFilters, string> = {
    q: t.searchLabel, eventType: t.fieldEventType, significance: t.fieldSignificance, galaxy: t.fieldGalaxy, region: t.fieldRegion,
    system: t.fieldSystem, traveller: t.filterTraveller, civilization: t.filterCivilization, from: t.filterFrom, to: t.filterTo,
  };
  const set = (key: keyof LogFilters, value: string) => setDraft((current) => ({ ...current, [key]: value }));

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = validateLogFilters(draft);
    if (!result.ok) {
      setErrors(Object.fromEntries(result.errors.map((error) => [error.field, fieldErrorText(error, labels[error.field as keyof LogFilters], t)])));
      return;
    }
    setErrors({});
    onSearch(result.value);
  };

  const select = (key: 'eventType' | 'significance' | 'galaxy', options: readonly string[], label: (value: string) => string): ReactNode => (
    <div className="text-field">
      <label className="field">
        <span>{labels[key]}</span>
        <select value={draft[key]} aria-invalid={errors[key] ? true : undefined} onChange={(change) => set(key, change.target.value)}>
          <option value="">{t.filterAny}</option>
          {options.map((option) => <option key={option} value={option}>{label(option)}</option>)}
        </select>
      </label>
      {errors[key] && <small className="field-error">{errors[key]}</small>}
    </div>
  );
  const named = (key: 'region' | 'system' | 'traveller' | 'civilization', suggestions: string[] | undefined, help?: string) => (
    <TextField label={labels[key]} value={draft[key]} maxLength={SEARCH_LIMITS.name} error={errors[key]} help={help}
      list={suggestions?.length ? `${id}-${key}` : undefined} onChange={(change) => set(key, change.target.value)} />
  );

  return (
    <form className="log-search" role="search" aria-label={t.searchLabel} onSubmit={submit} noValidate>
      <div className="log-search-main">
        <TextField label={t.searchLabel} type="search" value={draft.q} maxLength={SEARCH_LIMITS.q} error={errors.q} help={t.searchHelp}
          onChange={(change) => set('q', change.target.value)} />
        <button className="button button-primary" type="submit">{t.searchButton}</button>
      </div>
      <details className="log-search-filters" open={moreSet || undefined}>
        <summary>{t.filtersToggle}</summary>
        <div className="log-search-grid">
          {select('eventType', EVENT_TYPES, (value) => (t as Record<string, string>)[`eventType.${value}`] ?? value)}
          {select('significance', SIGNIFICANCES, (value) => (t as Record<string, string>)[`significance.${value}`] ?? value)}
          {select('galaxy', GALAXIES, (value) => value)}
          {named('region', facets?.regions)}
          {named('system', facets?.systems)}
          {named('traveller', facets?.travellers, t.filterTravellerHelp)}
          {named('civilization', facets?.civilizations)}
          <TextField label={t.filterFrom} type="date" value={draft.from} error={errors.from} onChange={(change) => set('from', change.target.value)} />
          <TextField label={t.filterTo} type="date" value={draft.to} error={errors.to} onChange={(change) => set('to', change.target.value)} />
        </div>
        <div className="form-actions">
          <button className="button button-primary" type="submit">{t.searchButton}</button>
        </div>
      </details>
      {hasFilters(filters) && (
        <button className="button button-secondary log-search-clear" type="button" onClick={() => onSearch(emptyFilters())}>{t.clearSearch}</button>
      )}
      {facets && (['region', 'system', 'traveller', 'civilization'] as const).map((key) => (
        <datalist key={key} id={`${id}-${key}`}>
          {facets[`${key === 'region' ? 'regions' : key === 'system' ? 'systems' : key === 'traveller' ? 'travellers' : 'civilizations'}`].map((value) => (
            <option key={value} value={value} />
          ))}
        </datalist>
      ))}
    </form>
  );
}
