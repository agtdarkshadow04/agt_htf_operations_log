import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { ApiLog, LogContentView, MemberLog, MemberSession } from '../lib/api';
import { roleAtLeast } from '../lib/api';
import { ApiError } from '../lib/client';
import type { FieldError } from '../lib/errors';
import { errorText, fieldErrorText } from '../lib/errors';
import { DEFAULT_GALAXY, EVENT_TYPES, GALAXIES, SIGNIFICANCES, portalCode, splitNames } from '../lib/logFields';
import { createLog, getMemberLog, reviewRevision, reviseLog, transitionLog, updateLog, uploadImage, withdrawRevision } from '../lib/memberApi';
import { UPLOAD_ACCEPT, UPLOAD_TYPES, parseUploadUrl } from '../lib/uploads';
import { MAX_NOTE_LENGTH } from '../lib/logRules';
import { LOG_LIMITS, validateLogInput } from '../lib/validation';
import type { Translations } from '../translations';
import { formatTranslation } from '../translations';
import { LogCard, labelOf } from './LogCard';
import { LogHistory, latestNote } from './LogHistory';
import { RevisionDiff } from './RevisionDiff';

/** The form's state: every field as text, five link slots and three image slots. */
interface FormState {
  title: string; body: string; startDate: string; endDate: string; significance: string; eventType: string; galaxy: string;
  region: string; system: string; planet: string; coordinates: string; planetIndex: string; reportingTraveller: string;
  mentionedTravellers: string; mentionedCivilizations: string; links: string[]; images: { url: string; caption: string; credit: string }[];
}

const today = () => new Date().toISOString().slice(0, 10);
const emptyImages = () => [0, 1, 2].map(() => ({ url: '', caption: '', credit: '' }));

function emptyForm(member: MemberSession): FormState {
  return {
    title: '', body: '', startDate: today(), endDate: '', significance: '', eventType: '', galaxy: DEFAULT_GALAXY, region: '',
    system: '', planet: '', coordinates: '', planetIndex: '', reportingTraveller: member.displayName, mentionedTravellers: '',
    mentionedCivilizations: '', links: ['', '', '', '', ''], images: emptyImages(),
  };
}

function formOf(source: MemberLog | LogContentView): FormState {
  const log = source;
  const links = [...log.links, '', '', '', '', ''].slice(0, 5);
  const images = [...log.images.map((image) => ({ ...image })), ...emptyImages()].slice(0, 3);
  return {
    title: log.title, body: log.body, startDate: log.startDate, endDate: log.endDate, significance: log.significance,
    eventType: log.eventType, galaxy: log.galaxy, region: log.region, system: log.system, planet: log.planet,
    coordinates: log.coordinates, planetIndex: log.planetIndex === null ? '' : String(log.planetIndex),
    reportingTraveller: log.reportingTraveller, mentionedTravellers: log.mentionedTravellers,
    mentionedCivilizations: log.mentionedCivilizations, links, images,
  };
}

/** What the API takes: empty link and image slots dropped, the planet index a number or null. */
function payloadOf(form: FormState): Record<string, unknown> {
  const { planetIndex, links, images, ...rest } = form;
  return {
    ...rest,
    planetIndex: planetIndex.trim() === '' ? null : Number(planetIndex),
    links: links.map((link) => link.trim()).filter(Boolean),
    images: images.filter((image) => image.url.trim() || image.caption.trim() || image.credit.trim()),
  };
}

/** The log card as it will look on the feed. */
function previewOf(form: FormState, t: Translations): ApiLog {
  return {
    id: 'preview', title: form.title.trim() || t.untitled, body: form.body, startDate: form.startDate, endDate: form.endDate,
    significance: form.significance, eventType: form.eventType, galaxy: form.galaxy, region: form.region.trim(),
    system: form.system.trim(), planet: form.planet.trim(), coordinates: form.coordinates,
    planetIndex: /^\d+$/.test(form.planetIndex.trim()) ? Number(form.planetIndex) : null, reportingTraveller: form.reportingTraveller.trim(),
    mentionedTravellers: splitNames(form.mentionedTravellers), mentionedCivilizations: splitNames(form.mentionedCivilizations),
    links: form.links.filter(Boolean), images: form.images.filter((image) => image.url.trim()), publishedAt: '',
  };
}

const AUTOSAVE_MS = 2500;

interface WritePageProps {
  /** The log being edited, or null for a new one. */
  id: string | null;
  member: MemberSession;
  translations: Translations;
  locale: string;
  offsetMinutes: number;
  /** Image uploads (#10): offered while `site.publicUrl` is set, up to `maxImageBytes`. */
  uploads: { enabled: boolean; maxImageBytes: number };
  /** The new log's ID after its first save, for the address bar. */
  onCreated: (id: string) => void;
  /** After a submission: back to My logs with a status message. */
  onDone: (message: string) => void;
}

/**
 * `?page=write` (#9, docs/PLAN.md §6.1 item 3): one form with a live preview of the log card and a character counter.
 * A draft is saved on the server as the author types; a log under review is saved with **Save changes**.
 */
export function WritePage({ id, member, translations: t, locale, offsetMinutes, uploads, onCreated, onDone }: WritePageProps) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [log, setLog] = useState<MemberLog | null>(null);
  const [form, setForm] = useState<FormState>(() => emptyForm(member));
  const [loading, setLoading] = useState(id !== null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [notices, setNotices] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState<number | null>(null);
  const [dirty, setDirty] = useState(false);
  const saving = useRef(false);
  const reviewer = roleAtLeast(member.role, 'Archivist');
  const manager = roleAtLeast(member.role, 'Manager');
  const [decisionNote, setDecisionNote] = useState('');
  const portal = portalCode(form.coordinates, /^\d+$/.test(form.planetIndex.trim()) ? Number(form.planetIndex) : null);

  const labels: Record<string, string> = {
    title: t.fieldTitle, body: t.fieldBody, startDate: t.fieldStartDate, endDate: t.fieldEndDate, significance: t.fieldSignificance,
    eventType: t.fieldEventType, galaxy: t.fieldGalaxy, region: t.fieldRegion, system: t.fieldSystem, planet: t.fieldPlanet,
    coordinates: t.galacticCoordinates, planetIndex: t.fieldPlanetIndex, reportingTraveller: t.fieldReportingTraveller,
    mentionedTravellers: t.mentionedTravellers, mentionedCivilizations: t.mentionedCivilizations, links: t.links, images: t.fieldImages,
    revision: t.fieldRevision,
  };
  const labelFor = (field: string) => {
    const [base, index, part] = field.split('.');
    if (base === 'links' && index !== undefined) return formatTranslation(t.fieldLink, { number: Number(index) + 1 });
    if (base === 'images' && index !== undefined) {
      const name = formatTranslation(t.fieldImage, { number: Number(index) + 1 });
      return part === 'caption' ? `${name} · ${t.fieldCaption}` : part === 'credit' ? `${name} · ${t.fieldCredit}` : name;
    }
    return labels[base] ?? field;
  };
  const showErrors = (errors: FieldError[]) =>
    setFields(Object.fromEntries(errors.map((error) => [error.field, fieldErrorText(error, labelFor(error.field), t)])));

  useEffect(() => {
    if (id === null) { headingRef.current?.focus(); return undefined; }
    const controller = new AbortController();
    getMemberLog(id, controller.signal).then((loaded) => {
      setLog(loaded);
      // A published log is edited through its open revision, if it has one (#9); a Manager edits the log itself (#44),
      // except while the open revision is their own (only its author may withdraw it).
      const ownRevision = loaded.actions.includes('withdrawRevision');
      setForm(formOf(loaded.revision && (!roleAtLeast(member.role, 'Manager') || ownRevision) ? loaded.revision.content : loaded));
      setLoading(false);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setLoadError(error);
      setLoading(false);
    });
    return () => controller.abort();
    // Only the first load: later saves keep the form as typed.
  }, []);

  useEffect(() => {
    if (!loading) headingRef.current?.focus();
  }, [loading]);

  /**
   * A published log changes through a revision: the published text stays until an Archivist accepts it. A Manager
   * edits it directly instead (#44), once its open revision, if any, is accepted or rejected (`deciding`). A Manager's
   * own open revision (from before a promotion) stays theirs to edit or withdraw, like any author's.
   */
  const published = log !== null && log.status === 'published';
  const ownRevision = published && log.revision !== null && log.actions.includes('withdrawRevision');
  const deciding = published && manager && log.revision !== null && !ownRevision;
  const directEdit = published && log.actions.includes('edit');
  const revising = published && (!manager || ownRevision) && log.actions.includes('revise');
  const editable = !deciding && (log === null || log.actions.includes('edit') || revising);
  const isDraft = log === null || log.status === 'draft';

  /** Saves the form: creates the draft at its first save, then replaces it at its version. Returns the saved log. */
  const save = useCallback(async (quiet: boolean): Promise<MemberLog | null> => {
    if (saving.current) return null;
    saving.current = true;
    setFormError('');
    try {
      const result = log === null ? await createLog(payloadOf(form)) : await updateLog(log.id, log.version, payloadOf(form));
      setLog(result.log);
      setDirty(false);
      setFields({});
      setNotices(result.notices.map((notice) => fieldErrorText(notice, labelFor(notice.field), t)));
      if (log === null) onCreated(result.log.id);
      if (!quiet) setMessage(isDraft ? t.draftSaved : t.changesSaved);
      return result.log;
    } catch (error) {
      if (error instanceof ApiError && error.fields?.length) showErrors(error.fields);
      else setFormError(errorText(error, t));
      // A revision opened while a Manager was editing (#44): reload the log, which shows it to decide first.
      if (error instanceof ApiError && error.code === 'revision_open' && log) {
        void getMemberLog(log.id).then(setLog).catch(() => {});
      }
      return null;
    } finally {
      saving.current = false;
    }
  }, [log, form, isDraft]);

  // Drafts are saved on the server a moment after the author stops typing.
  useEffect(() => {
    if (!dirty || !isDraft || !editable) return undefined;
    const timer = setTimeout(() => void save(true).then((saved) => { if (saved) setMessage(t.draftSaved); }), AUTOSAVE_MS);
    return () => clearTimeout(timer);
  }, [dirty, form, isDraft, editable, save, t.draftSaved]);

  const change = (next: Partial<FormState>) => {
    setForm((current) => ({ ...current, ...next }));
    setDirty(true);
    setMessage('');
  };

  /** Uploads a file into an image slot (#10): checked here first with the server's limits (FE-6), then stored. */
  async function uploadInto(index: number, file: File) {
    // Upload problems show under the file input, apart from the server's checks of the image's address.
    const field = `upload.${index}`;
    const fail = (error: unknown) => setFields((current) => ({ ...current, [field]: errorText(error, t) }));
    setFields((current) => Object.fromEntries(Object.entries(current).filter(([key]) => key !== field)));
    if (!(Object.values(UPLOAD_TYPES) as string[]).includes(file.type)) { fail(new ApiError(400, '', 'unsupported_image')); return; }
    if (file.size > uploads.maxImageBytes) { fail(new ApiError(413, '', 'file_too_large', undefined, { maxBytes: uploads.maxImageBytes })); return; }
    setUploading(index);
    setMessage(t.uploadingImage);
    try {
      const uploaded = await uploadImage(file);
      setForm((current) => ({ ...current, images: current.images.map((image, at) => (at === index ? { ...image, url: uploaded.url } : image)) }));
      setDirty(true);
      setMessage(t.imageUploaded);
    } catch (error) {
      setMessage('');
      fail(error);
    } finally {
      setUploading(null);
    }
  }

  /** A Manager accepts or rejects the open revision before editing (#44); the form then shows the log as it now is. */
  async function decide(action: 'accept' | 'reject') {
    if (!log) return;
    setMessage('');
    setFormError('');
    setBusy(true);
    try {
      const result = await reviewRevision(log, action, action === 'reject' ? decisionNote : undefined);
      setLog(result.log);
      setForm(formOf(result.log));
      setDecisionNote('');
      setMessage(action === 'accept' ? t.revisionAccepted : t.revisionRejected);
    } catch (error) {
      setFormError(errorText(error, t));
    } finally {
      setBusy(false);
    }
  }

  /** Withdraws the member's own open revision (#9); the published log stays as it is. */
  async function withdrawOwnRevision() {
    if (!log) return;
    setMessage('');
    setFormError('');
    setBusy(true);
    try {
      await withdrawRevision(log);
      onDone(t.revisionWithdrawn);
    } catch (error) {
      setFormError(errorText(error, t));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    if (revising && log) {
      const result = validateLogInput(payloadOf(form));
      if (!result.ok) { showErrors(result.errors); return; }
      setBusy(true);
      try {
        await reviseLog(log, payloadOf(form));
        onDone(t.revisionSubmitted);
      } catch (error) {
        if (error instanceof ApiError && error.fields?.length) showErrors(error.fields);
        else setFormError(errorText(error, t));
      } finally {
        setBusy(false);
      }
      return;
    }
    if (!(log === null || log.actions.includes('submit'))) {
      // A log under review: Save changes.
      const result = validateLogInput(payloadOf(form));
      if (!result.ok) { showErrors(result.errors); return; }
      setBusy(true);
      await save(false);
      setBusy(false);
      return;
    }
    // FE-6: the server's rules first; it stays the authority.
    const result = validateLogInput(payloadOf(form));
    if (!result.ok) { showErrors(result.errors); return; }
    setBusy(true);
    try {
      const saved = dirty || log === null ? await save(true) : log;
      if (!saved) return;
      await transitionLog(saved, 'submit');
      onDone(t.logSubmitted);
    } catch (error) {
      if (error instanceof ApiError && error.fields?.length) showErrors(error.fields);
      else setFormError(errorText(error, t));
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <section className="write-page"><p className="loading-note" role="status">{t.loadingLog}</p></section>;
  if (loadError) {
    return (
      <section className="write-page" aria-labelledby="write-title">
        <h1 id="write-title" ref={headingRef} tabIndex={-1}>{t.logNotFoundHeading}</h1>
        <p className="error-note" role="alert">{errorText(loadError, t)}</p>
      </section>
    );
  }

  const text = (name: keyof Omit<FormState, 'links' | 'images'>, label: string, extra: { help?: string; required?: boolean; maxLength?: number; type?: string; readOnly?: boolean } = {}) => (
    <Field label={label} error={fields[name]} help={extra.help}>
      <input type={extra.type ?? 'text'} name={name} value={form[name]} maxLength={extra.maxLength} readOnly={extra.readOnly}
        aria-readonly={extra.readOnly} required={extra.required} onChange={(change_) => change({ [name]: change_.target.value })} />
    </Field>
  );
  const select = (name: 'significance' | 'eventType' | 'galaxy', label: string, options: readonly string[], display: (value: string) => string) => (
    <Field label={label} error={fields[name]}>
      <select name={name} value={form[name]} required onChange={(change_) => change({ [name]: change_.target.value })}>
        {name !== 'galaxy' && <option value="">{t.chooseOption}</option>}
        {options.map((option) => <option key={option} value={option}>{display(option)}</option>)}
      </select>
    </Field>
  );
  const bodyLength = [...form.body].length;
  // The author submits a draft, and resubmits after changes were requested or the log was rejected.
  const canSubmit = !revising && (log === null || log.actions.includes('submit'));
  const revisionNote = revising && log?.revision?.status === 'changes_requested' ? latestNote(log.events) : null;
  const resubmit = log !== null && (log.status === 'changes_requested' || log.status === 'rejected');

  return (
    <section className="write-page" aria-labelledby="write-title">
      <p className="eyebrow">{log ? (t as Record<string, string>)[`status.${log.status}`] : t.statusNew}</p>
      <h1 id="write-title" ref={headingRef} tabIndex={-1}>{revising ? t.proposeChange : log ? t.editHeading : t.writeHeading}</h1>
      {!editable && !deciding && <p className="admin-notice" role="status">{t.readOnlyLog}</p>}
      {revising && <p className="admin-notice">{t.revisionNotice}</p>}
      {directEdit && <p className="admin-notice">{t.managerEditNotice}</p>}
      {deciding && log?.revision && (
        <section className="write-decision" aria-labelledby="write-decision-title">
          <h2 id="write-decision-title">{t.decideRevisionHeading}</h2>
          <p>{formatTranslation(t.decideRevisionText, { name: log.revision.authorName })}</p>
          <RevisionDiff published={log} proposed={log.revision.content} translations={t} />
          <div className="text-field">
            <label className="field">
              <span>{t.reviewNoteOptional}</span>
              <textarea rows={3} value={decisionNote} maxLength={MAX_NOTE_LENGTH} onChange={(change_) => setDecisionNote(change_.target.value)} />
            </label>
          </div>
          <div className="form-actions">
            {log.revision.status === 'submitted' && (
              <button className="button button-primary" type="button" disabled={busy} onClick={() => void decide('accept')}>{t.acceptRevision}</button>
            )}
            <button className="button danger" type="button" disabled={busy} onClick={() => void decide('reject')}>{t.rejectRevision}</button>
          </div>
        </section>
      )}
      {revisionNote && <p className="review-note"><strong>{formatTranslation(t.noteFrom, { name: revisionNote.actorName })}</strong> {revisionNote.note}</p>}
      <div role="status" className="write-status">{message && <p className="success-note">{message}</p>}</div>
      {formError && <p className="error-note" role="alert">{formError}</p>}
      <div className="write-layout">
        <form className="write-form" noValidate onSubmit={(event) => void submit(event)} aria-label={log ? t.editHeading : t.writeHeading}>
          <fieldset disabled={!editable || busy}>
            {text('title', t.fieldTitle, { help: t.titleHelp, required: true, maxLength: LOG_LIMITS.title })}
            <Field label={t.fieldBody} error={fields.body} help={formatTranslation(t.bodyCounter, { count: bodyLength, max: LOG_LIMITS.body })}>
              <textarea name="body" rows={10} value={form.body} required onChange={(change_) => change({ body: change_.target.value })} />
            </Field>
            <div className="write-row">
              {text('startDate', t.fieldStartDate, { type: 'date', required: true })}
              {text('endDate', t.fieldEndDate, { type: 'date' })}
            </div>
            <div className="write-row">
              {select('significance', t.fieldSignificance, SIGNIFICANCES, (value) => labelOf(t, 'significance', value))}
              {select('eventType', t.fieldEventType, EVENT_TYPES, (value) => labelOf(t, 'eventType', value))}
            </div>
            {select('galaxy', t.fieldGalaxy, GALAXIES, (value) => value)}
            <div className="write-row">
              {text('region', t.fieldRegion, { maxLength: LOG_LIMITS.place })}
              {text('system', t.fieldSystem, { maxLength: LOG_LIMITS.place })}
              {text('planet', t.fieldPlanet, { maxLength: LOG_LIMITS.place })}
            </div>
            <div className="write-row">
              {text('coordinates', t.galacticCoordinates, { help: t.coordinatesHelp, maxLength: 19 })}
              {text('planetIndex', t.fieldPlanetIndex, { help: t.planetIndexHelp, type: 'number' })}
            </div>
            {portal && (
              // UI-14: a live preview of the portal address the coordinates make, glyphs and hex text.
              <p className="log-portal write-portal">
                <span>{t.portalAddress}:</span>
                <span className="log-portal-glyphs"><span className="portal-glyphs" aria-hidden="true" translate="no">{portal}</span></span>
                <span className="portal-code-value">{portal}</span>
              </p>
            )}
            {text('reportingTraveller', t.fieldReportingTraveller, {
              readOnly: !reviewer, maxLength: LOG_LIMITS.traveller, required: true,
              help: reviewer ? t.reportingTravellerHelp : t.reportingTravellerFixed,
            })}
            {text('mentionedTravellers', t.mentionedTravellers, { help: t.namesHelp, maxLength: LOG_LIMITS.names })}
            {text('mentionedCivilizations', t.mentionedCivilizations, { help: t.namesHelp, maxLength: LOG_LIMITS.names })}
            <fieldset className="write-group">
              <legend>{t.links}</legend>
              {form.links.map((link, index) => (
                <Field key={index} label={formatTranslation(t.fieldLink, { number: index + 1 })} error={fields[`links.${index}`]}>
                  <input type="url" value={link} maxLength={LOG_LIMITS.link}
                    onChange={(change_) => change({ links: form.links.map((value, at) => (at === index ? change_.target.value : value)) })} />
                </Field>
              ))}
            </fieldset>
            <fieldset className="write-group">
              <legend>{t.fieldImages}</legend>
              <p className="field-help">
                {uploads.enabled ? formatTranslation(t.imagesHelpUploads, { size: `${Math.round((uploads.maxImageBytes / 1048576) * 10) / 10} MB` }) : t.imagesHelp}
              </p>
              {form.images.map((image, index) => {
                const set = (key: 'url' | 'caption' | 'credit', value: string) =>
                  change({ images: form.images.map((current, at) => (at === index ? { ...current, [key]: value } : current)) });
                const name = formatTranslation(t.fieldImage, { number: index + 1 });
                return (
                  <div key={index} className="write-image">
                    {parseUploadUrl(image.url) ? (
                      <div className="write-upload">
                        <img src={image.url} alt={image.caption || `${name} · ${t.uploadedImage}`} loading="lazy" />
                        <div>
                          <p>{name} · {t.uploadedImage}</p>
                          <button className="button button-secondary" type="button" onClick={() => set('url', '')}>
                            {t.removeImage}<span className="sr-only"> ({name})</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <Field label={`${name} · ${t.fieldImageUrl}`} error={fields[`images.${index}.url`]}>
                          <input type="url" value={image.url} maxLength={LOG_LIMITS.link} onChange={(change_) => set('url', change_.target.value)} />
                        </Field>
                        {uploads.enabled && (
                          <Field label={`${name} · ${t.fieldImageUpload}`} error={fields[`upload.${index}`]}>
                            <input type="file" accept={UPLOAD_ACCEPT} disabled={uploading !== null}
                              onChange={(change_) => {
                                const file = change_.target.files?.[0];
                                change_.target.value = '';
                                if (file) void uploadInto(index, file);
                              }} />
                          </Field>
                        )}
                      </>
                    )}
                    {parseUploadUrl(image.url) && fields[`images.${index}.url`] && (
                      <p className="field-error" role="alert">{fields[`images.${index}.url`]}</p>
                    )}
                    <div className="write-row">
                      <Field label={`${name} · ${t.fieldCaption}`} error={fields[`images.${index}.caption`]}>
                        <input value={image.caption} maxLength={LOG_LIMITS.caption} onChange={(change_) => set('caption', change_.target.value)} />
                      </Field>
                      <Field label={`${name} · ${t.fieldCredit}`} error={fields[`images.${index}.credit`]}>
                        <input value={image.credit} maxLength={LOG_LIMITS.caption} onChange={(change_) => set('credit', change_.target.value)} />
                      </Field>
                    </div>
                  </div>
                );
              })}
            </fieldset>
            {notices.length > 0 && <ul className="write-notices">{notices.map((notice) => <li key={notice}>{notice}</li>)}</ul>}
            <div className="form-actions">
              {ownRevision && (
                <button className="button danger" type="button" onClick={() => void withdrawOwnRevision()}>{t.withdrawRevision}</button>
              )}
              {canSubmit && (
                <button className="button button-secondary" type="button" onClick={() => void save(false)}>{isDraft ? t.saveDraft : t.saveChanges}</button>
              )}
              <button className="button button-primary" type="submit">
                {revising ? (log?.revision ? t.updateRevision : t.submitRevision) : canSubmit ? (resubmit ? t.resubmit : t.submitForReview) : t.saveChanges}
              </button>
            </div>
          </fieldset>
        </form>
        <aside className="write-preview" aria-labelledby="write-preview-title">
          <h2 id="write-preview-title">{t.preview}</h2>
          <LogCard log={previewOf(form, t)} locale={locale} translations={t} onOpen={() => {}} preview />
        </aside>
      </div>
      {log && <LogHistory events={log.events} translations={t} locale={locale} offsetMinutes={offsetMinutes} />}
    </section>
  );
}

/** A labelled control with its help and error outside the label (A11Y-5). */
function Field({ label, error, help, children }: { label: string; error?: string; help?: string; children: ReactNode }) {
  return (
    <div className="text-field">
      <label className="field">
        <span>{label}</span>
        {children}
      </label>
      {help && <small className="field-help">{help}</small>}
      {error && <small className="field-error">{error}</small>}
    </div>
  );
}
