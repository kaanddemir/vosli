import { Fragment, type ComponentChildren } from 'preact';
import { AUTOCORRECT_OFF } from '../inputProps';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { articlesOf, hasArticles, hasDictionary } from '../../core/languages/capabilities';
import { keepsExtracted, needsAttention, reviewRows, rowCorrections, rowWarnings, SEPARATE, tallyRows, WARNING_FLAGS, type ImportDraft, type KnownEntry, type ReviewedRow, type RowStatus } from '../../core/importReview';
import { dismissalKey, openIssues, UNCHECKED, type Issue, type Suggestion, type Validation } from '../../core/issues';
import { parseArticle } from '../../core/articles';
import { withoutPlaceholder } from '../../core/identity';
import { startOf, STORED_TEXT_MAX } from '../../core/limits';
import { checkDraft, type DraftText } from '../../core/vocabulary';
import { CollectionNameError, liveNameProblem, nameProblemOf, type CollectionNameProblem } from '../../data/collections';
import { commitImport, ImportNotReadyError, type ImportSource, type ImportSummary, type ImportTarget, type SourceCollections } from '../../data/importCommit';
import { readDismissals } from '../../data/dismissals';
import { listWords, listCustomCollections } from '../../data/repository';
import { knownEntryOf, WordTooLargeError } from '../../data/words';
import { loadValidator } from '../../dictionary/loadDictionary';
import type { PdfNotice, PdfReviewInfo } from '../../pdf/importPdf';
import { formatCount } from '../../i18n/format';
import { t } from '../../i18n/strings';
import { requestPersistence } from '../../data/persistence';
import { useDb } from '../dbContext';
import { failureText } from '../failureText';
import { useLoad } from '../useLoad';
import { Icon } from './Icon';
import { ConfirmDialog } from './Modal';
import { PopoverButton } from './PopoverButton';
import { fieldProblemText, IssueList, nameProblemText, validationText } from './Validation';
import { LoadError, LoadingState, Screen } from './Screen';
import { meaningLang, textIn, useLearningLanguage, wordLang } from '../workspace';

const PAGE = 100;
const label = (entry: Pick<KnownEntry, 'article' | 'term'>) => (entry.article ? `${entry.article} ${entry.term}` : entry.term);
/** A glance at a text. The whole of an overlong one is in its field, to be corrected there. */
const glance = (text: string) => (text.length > STORED_TEXT_MAX ? `${startOf(text.slice(0, STORED_TEXT_MAX), 300)}…` : text);
const describe = (entry: KnownEntry) => glance(`${label(entry)} — ${entry.meanings.join(', ')}`);
const rowName = (row: ReviewedRow) => (row.term ? glance(label(row)) : t.import.emptyRow);

/** One problem gets one line: when the file already raised it, the dictionary only adds its offer of a fix. */
function repeatsSource(draft: ImportDraft, issue: Issue): boolean {
  const flags = rowWarnings(draft);
  return (issue.code === 'article_missing' && flags.includes('article_missing')) || (issue.code === 'capitalization' && flags.includes('article_lowercase'));
}

/** What helps a decision stays in view. What only explains a repair waits in the settings. */
const isBackground = (notice: PdfNotice) => notice.kind === 'repaired' || notice.kind === 'ignored';

function noticeText(notice: PdfNotice): string {
  const texts = t.import.notices;
  return notice.kind === 'repaired' ? texts.repaired(notice.count) : notice.kind === 'skipped' ? texts.skipped(notice.names) : texts[notice.kind](notice.pages);
}

/** The collections a file's words will join, and the details behind them. Source and collections stay separate things. */
function PdfSettings({ source, info, collections, problem, onChange }: { source: ImportSource; info: PdfReviewInfo; collections: SourceCollections; problem: CollectionNameProblem | null; onChange: (next: SourceCollections) => void }) {
  const background = info.notices.filter(isBackground).map(noticeText);
  return (
    <>
      {info.namesCollection && (
        <div class="form-field">
          <label class="form-label" for="pdf-collection">{t.import.pdfCollection}</label>
          <input
            id="pdf-collection"
            class="field field-compact"
            type="text"
            value={collections.pdfName}
            autocomplete="off"
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? 'pdf-collection-error' : undefined}
            onInput={(event) => onChange({ ...collections, pdfName: event.currentTarget.value })}
          />
          {problem && <p id="pdf-collection-error" class="form-error">{nameProblemText(problem, collections.pdfName)}</p>}
        </div>
      )}
      <ul class="pdf-notes" data-testid="pdf-details">
        <li>{t.import.pdfFile}: {source.fileName}</li>
        {background.map((note) => <li key={note}>{note}</li>)}
      </ul>
    </>
  );
}

function statusBadge(status: RowStatus): { text: string; attention: boolean; quiet?: boolean } {
  const names = t.import.status;
  switch (status.kind) {
    case 'new':
      return { text: names.new, attention: false, quiet: true };
    case 'existing':
      return { text: status.inBatch ? names.repeat : status.newMeanings.length ? names.meaning : names.existing, attention: false };
    case 'ambiguous':
      if (status.choice === null) return { text: names.ambiguous, attention: true };
      return { text: status.inBatch ? names.repeat : names.chosen, attention: false };
    case 'invalid':
      return { text: names.invalid, attention: true };
    default:
      return { text: names.excluded, attention: false };
  }
}

function RowEditor({ row, validation, onChange }: { row: ReviewedRow; validation: Validation; onChange: (patch: Partial<ImportDraft>) => void }) {
  const language = useLearningLanguage();
  const { draft } = row;
  const origin = [draft.page > 0 ? t.import.rowOrigin(draft.page, draft.rowIndex) : '', ...rowCorrections(draft).map((flag) => t.import.corrections[flag])].filter(Boolean);
  const checked = hasDictionary(language) ? validationText(validation) : '';
  const known = parseArticle(draft.article, articlesOf(language)) !== undefined;
  const problems = draft.excluded || draft.linked ? [] : checkDraft(draft, language);
  const errorIn = (field: keyof DraftText) => problems.filter((problem) => problem.field === field).map(fieldProblemText).find(Boolean) ?? null;
  const marked = (field: keyof DraftText) => (errorIn(field) ? { 'aria-invalid': true, 'aria-describedby': `${field}-error-${draft.id}` } as const : {});
  const message = (field: keyof DraftText) => errorIn(field) && <p id={`${field}-error-${draft.id}`} class="form-error">{errorIn(field)}</p>;
  return (
    <div class="review-editor">
      {/* German nouns carry an article; another language's rows are only their text. */}
      {hasArticles(language) && (
        <div class="form-field review-article">
          <label class="form-label" for={`article-${draft.id}`}>{t.import.articleField}</label>
          <select id={`article-${draft.id}`} class="field field-compact" lang="de" value={known ? draft.article.toLowerCase() : draft.article} onChange={(event) => onChange({ article: event.currentTarget.value })}>
            <option value="">–</option>
            {articlesOf(language).map((article) => <option key={article} value={article}>{article}</option>)}
            {!known && <option value={draft.article}>{draft.article}</option>}
          </select>
        </div>
      )}
      <div class="form-field review-term">
        <label class="form-label" for={`term-${draft.id}`}>{t.lang[language].word}</label>
        <input id={`term-${draft.id}`} class="field field-compact" type="text" {...textIn(wordLang(language))} value={draft.term} autocomplete="off" autocapitalize="off" autocorrect={AUTOCORRECT_OFF} spellcheck={false} {...marked('term')} onInput={(event) => onChange({ term: event.currentTarget.value })} />
        {message('term')}
      </div>
      <div class="form-field review-meaning">
        <label class="form-label" for={`meaning-${draft.id}`}>{t.lang[language].meaning}</label>
        <input id={`meaning-${draft.id}`} class="field field-compact" type="text" {...textIn(meaningLang(language))} value={draft.meaning} autocomplete="off" {...marked('meaning')} onInput={(event) => onChange({ meaning: event.currentTarget.value })} />
        {message('meaning')}
      </div>
      {hasArticles(language) && (
        <div class="form-field review-plural">
          <label class="form-label" for={`plural-${draft.id}`}>{t.import.roles.plural}</label>
          <input id={`plural-${draft.id}`} class="field field-compact" type="text" {...textIn(wordLang(language))} value={draft.plural} autocomplete="off" autocapitalize="off" autocorrect={AUTOCORRECT_OFF} spellcheck={false} {...marked('plural')} onInput={(event) => onChange({ plural: event.currentTarget.value })} />
          {message('plural')}
        </div>
      )}
      {draft.edited && !keepsExtracted(draft) && <p class="review-origin" data-testid="row-source-dropped">{t.import.sourceNotKept}</p>}
      {origin.length > 0 && <p class="review-origin" data-testid="row-origin">{origin.join(' · ')}</p>}
      {checked && <p class="review-origin" data-testid="row-check">{checked}</p>}
    </div>
  );
}

function ReviewItem({ row, validation, issues, onChange }: { row: ReviewedRow; validation: Validation; issues: readonly Issue[]; onChange: (patch: Partial<ImportDraft>) => void }) {
  const language = useLearningLanguage();
  const { draft, status } = row;
  const invalid = status.kind === 'invalid';
  const [editing, setEditing] = useState(invalid);
  // Said here as well as in the counts. What is wrong with a text itself is said beside its field, which is open.
  const missing = invalid ? status.errors.flatMap((error) => (error === 'term_missing' ? t.lang[language].importWordMissing : error === 'meaning_missing' ? t.lang[language].importMeaningMissing : error === 'article_invalid' ? t.import.errors.article_invalid : [])) : [];
  const badge = statusBadge(status);
  const name = rowName(row);
  // A row an earlier import answered saves nothing new, so it shows no plural it would not write.
  const plural = hasArticles(language) && !draft.linked ? withoutPlaceholder(draft.plural) : '';
  const warnings = rowWarnings(draft);
  const count = warnings.length + issues.filter((item) => !repeatsSource(draft, item)).length;
  const editButton = useRef<HTMLButtonElement>(null);

  // Opens by itself when a row needs fixing, and stays open once fixed: it must not close mid-typing.
  useEffect(() => {
    if (invalid) setEditing(true);
  }, [invalid]);

  return (
    <li class={`list-item review-row ${status.kind === 'excluded' ? 'review-row-excluded' : ''}`} data-testid="review-row">
      <div class="review-line">
        <label class="review-check">
          <input type="checkbox" checked={!draft.excluded} aria-label={t.import.include(name)} onChange={(event) => onChange({ excluded: !event.currentTarget.checked })} />
        </label>
        {/* The open fields hold the whole text, so the line above them only says which row this is. */}
        <div class={`row-text ${editing ? 'row-text-brief' : ''}`}>
          <span class="row-title" {...textIn(wordLang(language))}>
            {row.article && <span class="article">{row.article} </span>}
            {glance(row.term) || t.import.emptyRow}
          </span>
          <span class="row-detail" {...textIn(meaningLang(language))}>{glance(draft.meaning) || '–'}</span>
          {plural && <span class="row-detail">{t.import.roles.plural}: <span {...textIn(wordLang(language))}>{glance(plural)}</span></span>}
        </div>
        <span class={`badge ${badge.attention ? 'badge-attention' : ''} ${badge.quiet ? 'badge-quiet' : ''}`}>{badge.text}</span>
        {count > 0 && (
          <PopoverButton id={`warning-${draft.id}`} icon="warning" attention label={t.import.warningLabel(name, count)}>
            {warnings.map((warning) => <span key={warning} class="popover-line">{t.import.warnings[warning]}</span>)}
            <IssueList
              issues={issues}
              silent={issues.filter((item) => repeatsSource(draft, item)).map((item) => item.code)}
              onApply={(suggestion: Suggestion) => {
                editButton.current?.focus({ preventScroll: true });
                onChange({ term: suggestion.term, article: suggestion.article ?? '' });
              }}
            >
            <button
              type="button"
              class="btn btn-small"
              onClick={() => {
                // The button is about to go away, and focus must not go with it.
                editButton.current?.focus({ preventScroll: true });
                onChange({ dismissed: [...draft.dismissed, ...warnings, ...issues.map((item) => dismissalKey(item.code, draft.term, draft.article, language))] });
              }}
            >
              {t.import.warningAccept}
            </button>
            </IssueList>
          </PopoverButton>
        )}
        {!invalid && (
          <button ref={editButton} type="button" class="icon-btn" aria-expanded={editing} aria-label={t.import.editRow(name)} title={t.import.editRow(name)} onClick={() => setEditing(!editing)}>
            <Icon name="edit" />
          </button>
        )}
      </div>

      {missing.length > 0 && <p class="review-message status-error">{missing.join(' · ')}</p>}
      {status.kind === 'existing' && status.newMeanings.length > 0 && <p class="review-message">{t.import.newMeanings(glance(status.newMeanings.join(', ')))}</p>}
      {status.kind === 'ambiguous' && (
        <div class="review-choice">
          <p class="review-message">{t.import.reasons[status.reason]}</p>
          <div class="form-field">
            <label class="form-label" for={`choice-${draft.id}`}>{t.import.choiceLabel}</label>
            <select id={`choice-${draft.id}`} class="field field-compact" value={status.choice ?? ''} onChange={(event) => onChange({ choice: event.currentTarget.value || null })}>
              <option value="">{t.import.choose}</option>
              {status.candidates.map((entry) => {
                const text = describe(entry) + (entry.ref.startsWith('row:') ? ` (${t.import.inThisList})` : '');
                return <option key={entry.ref} value={entry.ref}>{status.reason === 'meaning' ? t.import.joinMeaning(text) : t.import.join(text)}</option>;
              })}
              <option value={SEPARATE}>{t.import.keepSeparate}</option>
            </select>
          </div>
        </div>
      )}
      {editing && <RowEditor row={row} validation={validation} onChange={onChange} />}
    </li>
  );
}

type Filter = 'all' | 'problems' | 'warnings';
const NEW_LIST = '__new__';

interface ImportReviewProps {
  drafts: ImportDraft[];
  source: ImportSource;
  pdf?: { info: PdfReviewInfo; collections: SourceCollections; onCollections: (next: SourceCollections) => void } | undefined;
  onChange: (next: ImportDraft[]) => void;
  onDone: (summary: ImportSummary) => void;
  /** The screen around the review. Its header holds the counts, which only the review can make. */
  title: string;
  eyebrow?: string | undefined;
  back: { href: string; label: string };
  cancel: ComponentChildren;
  children?: ComponentChildren;
}

/** Works on drafts from any parser: it never knows whether they came from a paste, a CSV file or a PDF. */
export function ImportReview({ drafts, source, pdf, onChange, onDone, title, eyebrow, back, cancel, children }: ImportReviewProps) {
  const db = useDb();
  // Rows are compared with the words of the language the import began in, never another's, and checked by its dictionary.
  const { language } = source;
  const { state, reload } = useLoad(async () => {
    const [words, collections, dismissed, dictionary] = await Promise.all([listWords(db, language), listCustomCollections(db, language), readDismissals(db), loadValidator(language)]);
    return { known: words.map(knownEntryOf), collections, dismissed, validate: dictionary, available: dictionary !== null };
  }, [db, language]);

  const known = state.status === 'ready' ? state.data.known : null;
  const rows = useMemo(() => (known ? reviewRows(drafts, known, language) : []), [drafts, known, language]);
  const problems = rows.filter((row) => needsAttention(row.status));

  const ready = state.status === 'ready' ? state.data : null;
  /** Rows already answered, rows that cannot be saved as they are, and rows left out have nothing to advise on. */
  const validationOf = (row: ReviewedRow): Validation => (!ready || row.draft.linked || row.status.kind === 'invalid' || row.status.kind === 'excluded' || !ready.validate ? UNCHECKED : ready.validate(row.draft.term, row.draft.article, row.draft.meaning));
  const issuesOf = (row: ReviewedRow): Issue[] => openIssues(validationOf(row), row.draft.term, row.draft.article, ready ? new Set([...ready.dismissed, ...row.draft.dismissed]) : row.draft.dismissed, language);
  const hasWarning = (row: ReviewedRow) => issuesOf(row).length > 0 || rowWarnings(row.draft).length > 0;
  const warned = rows.filter(hasWarning);
  const hasFlag = (draft: ImportDraft) => draft.flags.some((flag) => (WARNING_FLAGS as readonly string[]).includes(flag));
  // Rows with nothing to warn about never need this filter. Once it has been needed it stays, so it can say none are left.
  const everWarned = useRef(false);
  everWarned.current ||= warned.length > 0;
  const canWarn = drafts.some(hasFlag) || everWarned.current;

  const [filter, setFilter] = useState<Filter | null>(null);
  // A row being fixed stays on screen until the filter changes, instead of vanishing mid-typing.
  const [pinned, setPinned] = useState<ReadonlySet<string> | null>(null);
  // What the file itself may have got wrong opens first. Dictionary advice waits in its filter, so a list never opens half hidden.
  const activeFilter: Filter = filter ?? (problems.length ? 'problems' : rows.some((row) => rowWarnings(row.draft).length > 0) ? 'warnings' : 'all');
  const matching = (which: Filter) => (which === 'warnings' ? warned : which === 'problems' ? problems : rows);
  const pins = pinned ?? new Set(matching(activeFilter).map((row) => row.draft.id));
  const visible = activeFilter === 'all' ? rows : rows.filter((row) => pins.has(row.draft.id) || (activeFilter === 'warnings' ? hasWarning(row) : needsAttention(row.status)));

  const filterRadio = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState(PAGE);
  const [target, setTarget] = useState('');
  const [listName, setListName] = useState('');
  const [nameProblem, setNameProblem] = useState<CollectionNameProblem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const patch = (id: string, change: Partial<ImportDraft>) => {
    // The view holds still while rows are being fixed, even when the last problem goes away.
    if (filter === null) setFilter(activeFilter);
    // Accepting a warning or excluding its row is a finished decision, so that row may leave the warnings view.
    const settled = activeFilter === 'warnings' && ('dismissed' in change || change.excluded === true);
    setPinned(settled ? new Set([...pins].filter((pin) => pin !== id)) : pinned ?? pins);
    // That row takes its controls away, so focus moves to the filter instead of being lost.
    if (settled) filterRadio.current?.focus({ preventScroll: true });
    const edited = 'term' in change || 'article' in change || 'meaning' in change || 'plural' in change;
    // Changing a row's text makes it a new answer, no longer the one given last time.
    onChange(drafts.map((draft) => (draft.id === id ? { ...draft, ...change, edited: draft.edited || edited, linked: edited ? null : draft.linked } : draft)));
  };

  const chooseFilter = (next: Filter) => {
    setFilter(next);
    setPinned(new Set(matching(next).map((row) => row.draft.id)));
    setShown(PAGE);
  };

  const excludeProblems = () => {
    const ids = new Set(problems.map((row) => row.draft.id));
    onChange(drafts.map((draft) => (ids.has(draft.id) ? { ...draft, excluded: true } : draft)));
    setFilter('all');
    setPinned(new Set());
  };

  const counts = tallyRows(rows);
  const excluded = counts.excluded + counts.invalid;
  const saving = counts.create + counts.existing + counts.repeat;

  const tally = [
    counts.create && t.import.tallies.new(counts.create),
    counts.existing && t.import.tallies.existing(counts.existing),
    counts.repeat && t.import.tallies.repeat(counts.repeat),
    excluded && t.import.tallies.excluded(excluded),
    pdf && t.import.pdfFacts(pdf.info.pageCount, rows.length),
  ].filter(Boolean);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [namesAsked, setNamesAsked] = useState(false);
  const pdfProblem = !pdf?.info.namesCollection ? null : namesAsked ? nameProblemOf(pdf.collections.pdfName) : liveNameProblem(pdf.collections.pdfName);
  const listProblem = nameProblem ?? (target === NEW_LIST ? liveNameProblem(listName) : null);
  /** The field is part of the settings of a PDF, which may be closed. */
  const showName = (id: string) => {
    setSettingsOpen(true);
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  };
  const askToCommit = () => {
    setNamesAsked(true);
    if (pdf?.info.namesCollection && nameProblemOf(pdf.collections.pdfName)) return showName('pdf-collection');
    const problem = target === NEW_LIST ? nameProblemOf(listName) : null;
    setNameProblem(problem);
    if (problem) return showName('import-list-name');
    setError(null);
    setConfirming(true);
  };

  const notes = [...(pdf ? [...pdf.info.notices.filter((notice) => !isBackground(notice)).map(noticeText), ...(pdf.info.remaining === 'all' ? [t.import.notices.reused] : []), ...(pdf.info.remaining === 'some' ? [t.import.notices.reusedPartly(pdf.info.missingWords)] : []), ...(pdf.info.sameNameDifferent ? [t.import.notices.sameName] : [])] : []), ...(ready && !ready.available ? [t.validation.unavailable] : [])];

  const commit = async () => {
    setBusy(true);
    setError(null);
    const importTarget: ImportTarget = target === NEW_LIST ? { kind: 'new_collection', name: listName } : target ? { kind: 'collection', id: target } : { kind: 'none' };
    try {
      const summary = await commitImport(db, { source, drafts, target: importTarget, collections: pdf?.collections }, Date.now());
      void requestPersistence();
      onDone(summary);
    } catch (failure) {
      setBusy(false);
      setConfirming(false);
      if (failure instanceof CollectionNameError) {
        setNameProblem(failure.problem);
        showName('import-list-name');
      } else if (failure instanceof WordTooLargeError) setError(t.import.wordTooLarge(glance(failure.term)));
      else if (failure instanceof ImportNotReadyError) {
        setError(t.import.notReady);
        void reload();
      } else {
        console.error(failure);
        setError(failureText(t.common.saveFailed, failure));
      }
    }
  };

  const targetField = (
    <>
      <div class="form-field">
        <label class="form-label" for="import-target">{pdf ? t.import.targetExtra : t.import.target}</label>
        <select
          id="import-target"
          class="field field-compact"
          value={target}
          onChange={(event) => {
            setTarget(event.currentTarget.value);
            setNameProblem(null);
          }}
        >
          <option value="">{t.import.targetNone}</option>
          {(state.status === 'ready' ? state.data.collections : []).map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
          <option value={NEW_LIST}>{t.import.targetNew}</option>
        </select>
      </div>
      {target === NEW_LIST && (
        <div class="form-field">
          <label class="form-label" for="import-list-name">{t.import.targetName}</label>
          <input
            id="import-list-name"
            class="field field-compact"
            type="text"
            value={listName}
            autocomplete="off"
            aria-invalid={listProblem ? true : undefined}
            aria-describedby={listProblem ? 'import-list-error' : undefined}
            onInput={(event) => {
              setListName(event.currentTarget.value);
              setNameProblem(null);
            }}
          />
          {listProblem && <p id="import-list-error" class="form-error">{nameProblemText(listProblem, listName)}</p>}
        </div>
      )}
    </>
  );

  const shell = { title, eyebrow, eyebrowClip: true, back };
  if (state.status === 'loading') return <Screen {...shell} actions={cancel}><LoadingState /></Screen>;
  if (state.status === 'error') return <Screen {...shell} actions={cancel}><LoadError onRetry={() => void reload()} /></Screen>;

  // While every row still waits to be checked there is nothing to count, and without a note nothing to open.
  const info = (tally.length > 0 || notes.length > 0) && (
    <PopoverButton id="import-info" icon="info" attention={notes.length > 0} label={t.import.infoLabel}>
      {tally.length > 0 && <span class="popover-line popover-lead" data-testid="review-tally">{tally.join(' · ')}</span>}
      {notes.length > 0 && (
        <span class="pdf-notes" data-testid="pdf-notes">
          {notes.map((note) => <span key={note} class="popover-line">{note}</span>)}
        </span>
      )}
    </PopoverButton>
  );

  return (
    <Screen {...shell} actions={<>{info}{cancel}</>}>
      <div class="form review-commit">
        {!pdf && targetField}
        {error && <p class="status-error" role="alert">{error}</p>}
        {problems.length > 0 && <p class="form-hint">{t.import.waiting(problems.length)}</p>}
        <div class="review-actions">
          {pdf && (
            <button type="button" class="btn" aria-expanded={settingsOpen} aria-controls="pdf-settings" onClick={() => setSettingsOpen(!settingsOpen)}>
              <span>{t.import.pdfSettings}</span>
              <span class={`disclosure-mark ${settingsOpen ? 'disclosure-mark-open' : ''}`}><Icon name="forward" /></span>
            </button>
          )}
          <button type="button" class="btn btn-primary" disabled={problems.length > 0 || saving === 0} onClick={askToCommit}>{t.import.commit(saving)}</button>
        </div>
        {pdf && (
          <div id="pdf-settings" class="form review-settings" hidden={!settingsOpen}>
            <PdfSettings source={source} info={pdf.info} collections={pdf.collections} problem={pdfProblem} onChange={pdf.onCollections} />
            {targetField}
          </div>
        )}
      </div>

      <div class="review-toolbar">
        <fieldset class="segmented" aria-label={t.import.filterLabel}>
          {([...['problems' as const], ...(canWarn ? ['warnings' as const] : []), 'all' as const]).map((option) => (
            <label key={option}>
              <input ref={activeFilter === option ? filterRadio : null} type="radio" name="review-filter" value={option} checked={activeFilter === option} onChange={() => chooseFilter(option)} />
              <span>{option === 'all' ? t.import.filterAll : option === 'warnings' ? `${t.import.filterWarnings} (${formatCount(warned.length)})` : `${t.import.filterProblems} (${formatCount(problems.length)})`}</span>
            </label>
          ))}
        </fieldset>
        {problems.length > 0 && <button type="button" class="btn btn-small btn-quiet" onClick={excludeProblems}>{t.import.excludeProblems}</button>}
      </div>

      {visible.length === 0 ? (
        <p class="review-empty">{activeFilter === 'warnings' ? t.import.noWarnings : t.import.noProblems}</p>
      ) : (
        <ul class="list">
          {visible.slice(0, shown).map((row) => <ReviewItem key={row.draft.id} row={row} validation={validationOf(row)} issues={issuesOf(row)} onChange={(change) => patch(row.draft.id, change)} />)}
        </ul>
      )}
      {visible.length > shown && <button type="button" class="btn btn-quiet btn-block" onClick={() => setShown(shown + PAGE)}>{t.common.more}</button>}

      {confirming && (
        <ConfirmDialog
          title={t.import.confirmTitle(saving)}
          body={
            <dl class="summary">
              {([[t.import.confirmCreate, counts.create], [t.import.confirmExisting, counts.existing], [t.import.confirmRepeat, counts.repeat], [t.import.confirmSkip, excluded], [t.import.confirmWarnings, warned.length]] as const).map(([name, n]) => n > 0 && (
                <Fragment key={name}>
                  <dt>{name}</dt>
                  <dd>{formatCount(n)}</dd>
                </Fragment>
              ))}
            </dl>
          }
          confirmLabel={t.common.save}
          busy={busy}
          onConfirm={() => void commit()}
          onCancel={() => setConfirming(false)}
        />
      )}
      {children}
    </Screen>
  );
}
