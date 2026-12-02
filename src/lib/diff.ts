/** A line diff for revisions (#9): which lines of a text a revision keeps, removes and adds. Pure, no DOM. */

export interface DiffLine { kind: 'same' | 'removed' | 'added'; text: string }

/**
 * The lines of `before` and `after` in order, each kept, removed or added, from their longest common subsequence.
 * Texts of a log are at most a few hundred lines, so the quadratic table is small.
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const lengths = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      lengths[i][j] = a[i] === b[j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { lines.push({ kind: 'same', text: a[i] }); i += 1; j += 1; }
    else if (lengths[i + 1][j] >= lengths[i][j + 1]) { lines.push({ kind: 'removed', text: a[i] }); i += 1; }
    else { lines.push({ kind: 'added', text: b[j] }); j += 1; }
  }
  while (i < a.length) lines.push({ kind: 'removed', text: a[i++] });
  while (j < b.length) lines.push({ kind: 'added', text: b[j++] });
  return lines;
}

/** The fields of a log a revision can change, in the form's order. */
export const REVISION_FIELDS = [
  'title', 'body', 'startDate', 'endDate', 'significance', 'eventType', 'galaxy', 'region', 'system', 'planet',
  'coordinates', 'planetIndex', 'reportingTraveller', 'mentionedTravellers', 'mentionedCivilizations', 'links', 'images',
] as const;
export type RevisionField = (typeof REVISION_FIELDS)[number];

/** A field's value as text, for showing it side by side. */
export function fieldText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) {
    return value.map((item) => (typeof item === 'string' ? item : [item.url, item.caption, item.credit].filter(Boolean).join(' · '))).filter(Boolean).join('\n');
  }
  return String(value);
}

/** The fields whose values differ between the published log and its revision. */
export function changedFields(published: Record<string, unknown>, proposed: Record<string, unknown>): RevisionField[] {
  return REVISION_FIELDS.filter((field) => fieldText(published[field]) !== fieldText(proposed[field]));
}
