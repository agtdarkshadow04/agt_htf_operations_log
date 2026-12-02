import type { LogContentView } from '../lib/api';
import type { RevisionField } from '../lib/diff';
import { changedFields, fieldText, lineDiff } from '../lib/diff';
import type { Translations } from '../translations';
import { labelOf } from './LogCard';

/** The translated label of a field in the diff. */
function fieldLabel(t: Translations, field: RevisionField): string {
  const labels: Record<RevisionField, string> = {
    title: t.fieldTitle, body: t.fieldBody, startDate: t.fieldStartDate, endDate: t.fieldEndDate, significance: t.fieldSignificance,
    eventType: t.fieldEventType, galaxy: t.fieldGalaxy, region: t.fieldRegion, system: t.fieldSystem, planet: t.fieldPlanet,
    coordinates: t.galacticCoordinates, planetIndex: t.fieldPlanetIndex, reportingTraveller: t.fieldReportingTraveller,
    mentionedTravellers: t.mentionedTravellers, mentionedCivilizations: t.mentionedCivilizations, links: t.links, images: t.fieldImages,
  };
  return labels[field];
}

/** A value as the reader sees it: significance and event type translated. */
function shown(t: Translations, field: RevisionField, value: unknown): string {
  const text = fieldText(value);
  if (field === 'significance' && text) return labelOf(t, 'significance', text);
  if (field === 'eventType' && text) return labelOf(t, 'eventType', text);
  return text;
}

/**
 * A revision side by side with the published log (#9, docs/PLAN.md §6.1 item 4): only the changed fields, the published
 * value on the left and the proposed one on the right; removed lines are marked `<del>`, added lines `<ins>`.
 */
export function RevisionDiff({ published, proposed, translations: t }: { published: LogContentView; proposed: LogContentView; translations: Translations }) {
  const fields = changedFields(published as unknown as Record<string, unknown>, proposed as unknown as Record<string, unknown>);
  if (fields.length === 0) return null;
  return (
    <div className="revision-diff">
      <h3>{t.diffHeading}</h3>
      {fields.map((field) => {
        const lines = lineDiff(shown(t, field, published[field]), shown(t, field, proposed[field]));
        return (
          <section key={field} className="revision-field" aria-label={fieldLabel(t, field)}>
            <h4>{fieldLabel(t, field)}</h4>
            <div className="revision-sides">
              <div>
                <p className="revision-side-label">{t.diffPublished}</p>
                <div className="revision-text">
                  {lines.filter((line) => line.kind !== 'added').map((line, index) => (line.kind === 'removed'
                    ? <del key={index}>{line.text || ' '}</del>
                    : <span key={index}>{line.text || ' '}</span>))}
                </div>
              </div>
              <div>
                <p className="revision-side-label">{t.diffProposed}</p>
                <div className="revision-text">
                  {lines.filter((line) => line.kind !== 'removed').map((line, index) => (line.kind === 'added'
                    ? <ins key={index}>{line.text || ' '}</ins>
                    : <span key={index}>{line.text || ' '}</span>))}
                </div>
              </div>
            </div>
          </section>
        );
      })}
    </div>
  );
}
