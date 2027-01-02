import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { AUTOCORRECT_OFF } from '../inputProps';
import type { Article } from '../../core/identity';
import { SEPARATE } from '../../core/importReview';
import { affectedTracks } from '../../core/scheduling/invalidation';
import { dismissalKey, openIssues, UNCHECKED, type Suggestion, type Validate, type Validation } from '../../core/issues';
import { articlesOf, hasArticles, type LearningLanguage } from '../../core/languages/capabilities';
import { parseArticle } from '../../core/articles';
import { rulesOf } from '../../core/languages';
import { fieldLength, TERM_MAX } from '../../core/limits';
import { splitMeanings } from '../../core/meanings';
import { checkDraft, type DraftText, type WordDraft } from '../../core/vocabulary';
import { addDismissals, readDismissals } from '../../data/dismissals';
import { loadValidator } from '../../dictionary/loadDictionary';
import { getWord, listCustomCollections } from '../../data/repository';
import { startedTracks } from '../../data/smartReview';
import type { Collection, Word } from '../../data/types';
import { addWord, WordTooLargeError, DuplicateWordError, updateWord, type AddOutcome } from '../../data/words';
import { t } from '../../i18n/strings';
import { requestPersistence } from '../../data/persistence';
import { CollectionChecks } from '../components/CollectionChecks';
import { PopoverButton } from '../components/PopoverButton';
import { fieldProblemText, IssueList, validationText } from '../components/Validation';
import { LoadError, LoadingState, NotFound, Screen } from '../components/Screen';
import { meaningsOf, wordLabel } from '../components/WordList';
import { useDb } from '../dbContext';
import { hrefFor, hrefForCollection, hrefForWord } from '../router';
import { useLoad } from '../useLoad';
import { failureText } from '../failureText';
import { meaningLang, textIn, useBusy, useLearningLanguage, wordLang } from '../workspace';

const LETTERS = ['ä', 'ö', 'ü', 'ß'] as const;
type ArticleChoice = Article | 'none';

type Conflict = Extract<AddOutcome, { kind: 'conflict' }>['found'];

interface FormValues {
  term: string;
  article: ArticleChoice;
  meaning: string;
  plural: string;
}

interface WordFormProps {
  initial: FormValues;
  collections?: readonly Collection[];
  /** Lists already ticked when the form opens. */
  initialCollections?: readonly string[];
  cancelHref: string;
  /** What saving these values would do to learning progress, if anything. */
  noteFor?: (draft: WordDraft) => string | null;
  /** Returns a reason it could not save, or nothing after moving on. */
  onSave: (draft: WordDraft, collectionIds: readonly string[], choice: string | null) => Promise<Conflict | { duplicate: Word } | void>;
}

/** Waits for a pause in typing, because a half-typed word is not a mistake. */
const CHECK_DELAY_MS = 350;

/** The learning language's dictionary, and only its advice. */
function useWordCheck(term: string, article: string, meaning: string, language: LearningLanguage) {
  const db = useDb();
  const [validate, setValidate] = useState<Validate | null>(null);
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [validation, setValidation] = useState<Validation>(UNCHECKED);

  useEffect(() => {
    let live = true;
    void Promise.all([loadValidator(language), readDismissals(db)]).then(([validator, stored]) => {
      if (!live) return;
      setDismissed(stored);
      setValidate(() => validator);
    });
    return () => {
      live = false;
    };
  }, [db, language]);

  useEffect(() => {
    if (!validate) return;
    // No dictionary holds a word this long, and looking for near ones would only take time.
    const timer = setTimeout(() => setValidation(fieldLength(term) > TERM_MAX ? UNCHECKED : validate(term, article, meaning)), CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [validate, term, article, meaning]);

  const issues = openIssues(validation, term, article, dismissed, language);
  const accept = () => {
    const keys = issues.map((item) => dismissalKey(item.code, term, article, language));
    setDismissed(new Set([...dismissed, ...keys]));
    void addDismissals(db, keys);
  };
  return { validation, issues, accept };
}

const placeForWord = (id: string, collectionId?: string) => location.replace(hrefForWord(id, collectionId));

function WordForm({ initial, collections = [], initialCollections = [], cancelHref, noteFor, onSave }: WordFormProps) {
  const language = useLearningLanguage();
  const { clean, splitTerm } = rulesOf(language);
  // Without articles a word is only its text: no article, no plural.
  const withArticles = hasArticles(language);
  const [values, setValues] = useState(initial);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialCollections));
  // Once saving was tried, what is wrong is said until it is put right. A text over its limit is said at once.
  const [tried, setTried] = useState(false);
  const [tooLarge, setTooLarge] = useState(false);
  const [conflict, setConflict] = useState<Conflict | { duplicate: Word } | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [saving, setSaving] = useState(false);
  const termInput = useRef<HTMLInputElement>(null);
  const meaningInput = useRef<HTMLInputElement>(null);
  const pluralInput = useRef<HTMLInputElement>(null);
  const conflictPanel = useRef<HTMLDivElement>(null);

  const check = useWordCheck(values.term, values.article === 'none' ? '' : values.article, values.meaning, language);
  // Typed but not saved: the workspace stays until it is saved or left.
  const dirty = values.term !== initial.term || values.article !== initial.article || values.meaning !== initial.meaning || values.plural !== initial.plural;
  useBusy(dirty && !saving);
  const typed = values.term.trim() !== '';
  const checkNote = typed && check.issues.length === 0 && check.validation.status !== 'verified' && check.validation.status !== 'unchecked' && check.validation.status !== 'mismatch' ? validationText(check.validation) : '';

  const saveNote = noteFor?.({ term: values.term, article: values.article === 'none' ? null : values.article, meanings: splitMeanings(values.meaning, language), plural: null }) ?? null;

  const change = (patch: Partial<FormValues>) => {
    setValues((current) => ({ ...current, ...patch }));
    setConflict(null);
    setFailed(null);
    setTooLarge(false);
  };

  const textOf = (from: FormValues): DraftText => ({ ...from, article: from.article === 'none' ? '' : from.article });
  const problemsIn = (current: FormValues) => checkDraft(textOf(current), language, textOf(initial));

  /** der Apfel typed into the word field is the article and the word. */
  const adoptArticle = (current: FormValues): FormValues => {
    if (!withArticles || current.article !== 'none') return current;
    const split = splitTerm(current.term);
    return split.article ? { ...current, term: split.term, article: split.article } : current;
  };

  const insertLetter = (letter: string) => {
    const input = termInput.current;
    if (!input) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    change({ term: `${input.value.slice(0, start)}${letter}${input.value.slice(end)}` });
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(start + letter.length, start + letter.length);
    });
  };

  useEffect(() => {
    if (conflict) conflictPanel.current?.focus();
  }, [conflict]);

  const submit = async (choice: string | null) => {
    const current = adoptArticle(values);
    setValues(current);
    const article = current.article === 'none' ? '' : current.article;
    setTried(true);
    const wrong = new Set(problemsIn(current).map((problem) => problem.field));
    if (wrong.size) return (wrong.has('term') ? termInput : wrong.has('meaning') ? meaningInput : pluralInput).current?.focus();

    setSaving(true);
    setFailed(null);
    try {
      const draft: WordDraft = { term: clean(current.term), article: parseArticle(article, articlesOf(language)) ?? null, meanings: splitMeanings(clean(current.meaning), language), plural: current.plural.trim() || null };
      setConflict((await onSave(draft, [...selected], choice)) ?? null);
    } catch (error) {
      if (error instanceof WordTooLargeError) {
        setTooLarge(true);
        meaningInput.current?.focus();
      } else {
        console.error(error);
        setFailed(error);
      }
    }
    setSaving(false);
  };

  const problems = useMemo(() => problemsIn(values), [values, initial, language]).filter((problem) => tried || problem.error === 'too_long' || problem.error === 'too_large');
  const messageFor = (field: keyof DraftText, missing = ''): string | null => {
    const problem = problems.find((candidate) => candidate.field === field);
    return problem ? fieldProblemText(problem) ?? missing : null;
  };
  const termError = messageFor('term', t.lang[language].wordMissing);
  const meaningError = tooLarge ? t.wordForm.tooLarge : messageFor('meaning', t.lang[language].meaningMissing);
  const pluralError = messageFor('plural');

  return (
    <form
      class="form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit(null);
      }}
    >
      {withArticles && (
        <fieldset class="form-field">
          <legend class="form-label">{t.wordForm.article}</legend>
          <div class="segmented segmented-full">
            {(['none', ...articlesOf(language)] satisfies ArticleChoice[]).map((choice) => (
              <label key={choice}>
                <input type="radio" name="article" value={choice} checked={values.article === choice} onChange={() => change({ article: choice })} />
                <span lang={choice === 'none' ? undefined : wordLang(language)}>{choice === 'none' ? t.wordForm.noArticle : choice}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div class="form-field">
        <div class="field-head">
          <label class="form-label" for="word-term">{t.lang[language].word}</label>
          {typed && check.issues.length > 0 && (
            <PopoverButton id="word-check" icon="warning" attention label={t.validation.label(values.term.trim())}>
              <IssueList
                issues={check.issues}
                onApply={(suggestion: Suggestion) => {
                  termInput.current?.focus();
                  change({ term: suggestion.term, article: suggestion.article ?? 'none' });
                }}
              >
              <button
                type="button"
                class="btn btn-small"
                onClick={() => {
                  termInput.current?.focus();
                  check.accept();
                }}
              >
                {t.import.warningAccept}
              </button>
              </IssueList>
            </PopoverButton>
          )}
        </div>
        <input
          ref={termInput}
          id="word-term"
          class="field"
          type="text"
          {...textIn(wordLang(language))}
          value={values.term}
          autocomplete="off"
          autocapitalize="off"
          autocorrect={AUTOCORRECT_OFF}
          spellcheck={false}
          aria-invalid={termError ? true : undefined}
          aria-describedby={termError ? 'word-term-error' : undefined}
          onInput={(event) => change({ term: event.currentTarget.value })}
          onBlur={() => setValues(adoptArticle)}
        />
        {termError && <p id="word-term-error" class="form-error">{termError}</p>}
        {checkNote && <p class="form-hint" data-testid="word-check-note">{checkNote}</p>}
        {withArticles && (
          <div class="letters" role="group" aria-label={t.wordForm.letters}>
            {LETTERS.map((letter) => (
              <button key={letter} type="button" class="letter" lang={wordLang(language)} aria-label={t.wordForm.insert(letter)} onPointerDown={(event) => event.preventDefault()} onClick={() => insertLetter(letter)}>{letter}</button>
            ))}
          </div>
        )}
      </div>

      <div class="form-field">
        <label class="form-label" for="word-meaning">{t.lang[language].meaning}</label>
        <input
          ref={meaningInput}
          id="word-meaning"
          class="field"
          type="text"
          {...textIn(meaningLang(language))}
          value={values.meaning}
          autocomplete="off"
          aria-invalid={meaningError ? true : undefined}
          aria-describedby={meaningError ? 'word-meaning-error word-meaning-hint' : 'word-meaning-hint'}
          onInput={(event) => change({ meaning: event.currentTarget.value })}
        />
        {meaningError && <p id="word-meaning-error" class="form-error">{meaningError}</p>}
        <p id="word-meaning-hint" class="form-hint">{t.wordForm.meaningHint}</p>
      </div>

      {/* Text that stands in the way of saving is never out of sight. */}
      {(values.article !== 'none' || pluralError) && (
        <div class="form-field">
          <label class="form-label" for="word-plural">{t.wordForm.plural}</label>
          <input ref={pluralInput} id="word-plural" class="field" type="text" {...textIn(wordLang(language))} value={values.plural} autocomplete="off" autocapitalize="off" autocorrect={AUTOCORRECT_OFF} spellcheck={false} aria-invalid={pluralError ? true : undefined} aria-describedby={pluralError ? 'word-plural-error' : undefined} onInput={(event) => change({ plural: event.currentTarget.value })} />
          {pluralError && <p id="word-plural-error" class="form-error">{pluralError}</p>}
        </div>
      )}

      {collections.length > 0 && (
        <fieldset class="form-field">
          <legend class="form-label">{t.wordForm.lists}</legend>
          <div class="list">
            <CollectionChecks collections={collections} selected={selected} onChange={setSelected} />
          </div>
        </fieldset>
      )}

      {conflict && (
        <div ref={conflictPanel} class="conflict" role="alert" tabIndex={-1}>
          <ConflictBody conflict={conflict} hasLists={selected.size > 0} saving={saving} onChoose={(choice) => void submit(choice)} />
        </div>
      )}
      {failed !== null && <p class="status-error" role="alert">{failureText(t.common.saveFailed, failed)}</p>}
      {saveNote && <p class="form-hint" role="status" data-testid="word-reset-note">{saveNote}</p>}

      <div class="btn-row">
        <a class="btn" href={cancelHref}>{t.common.cancel}</a>
        {/* The same words would only be asked about again. Choosing above or changing them leads on. */}
        <button type="submit" class="btn btn-primary" disabled={saving || conflict !== null}>{t.common.save}</button>
      </div>
    </form>
  );
}

function ConflictBody({ conflict, hasLists, saving, onChoose }: { conflict: Conflict | { duplicate: Word }; hasLists: boolean; saving: boolean; onChoose: (choice: string) => void }) {
  const language = useLearningLanguage();
  const meaning = meaningLang(language);
  if ('duplicate' in conflict) {
    return (
      <>
        <p class="conflict-title">{t.wordForm.exists}</p>
        <a class="conflict-word" {...textIn(wordLang(language))} href={hrefForWord(conflict.duplicate.id)}>{wordLabel(conflict.duplicate)}</a>
      </>
    );
  }
  if (conflict.kind === 'existing') {
    const { entry, newMeanings } = conflict;
    return (
      <>
        <p class="conflict-title">{newMeanings.length ? t.wordForm.existsNewMeaning(newMeanings.join(', ')) : t.wordForm.exists}</p>
        <a class="conflict-word" href={hrefForWord(entry.ref)}>
          <span {...textIn(wordLang(language))}>{wordLabel(entry)}</span> <span class="muted" {...textIn(meaning)}>{entry.meanings.join(', ')}</span>
        </a>
        {(newMeanings.length > 0 || hasLists) && (
          <div class="btn-row">
            <button type="button" class="btn" disabled={saving} onClick={() => onChoose(entry.ref)}>{newMeanings.length > 0 ? t.wordForm.addMeaning : t.wordForm.addToLists}</button>
          </div>
        )}
      </>
    );
  }
  // One word: its two outcomes stand side by side, as equals. Several: each has its own button.
  const only = conflict.candidates.length === 1 ? conflict.candidates[0]! : null;
  return (
    <>
      <p class="conflict-title">{t.wordForm.reasons[conflict.reason]}</p>
      <ul class="conflict-list">
        {conflict.candidates.map((entry) => (
          <li key={entry.ref} class="conflict-item">
            <a class="conflict-word" href={hrefForWord(entry.ref)}>
              <span {...textIn(wordLang(language))}>{wordLabel(entry)}</span> <span class="muted" {...textIn(meaning)}>{entry.meanings.join(', ')}</span>
            </a>
            {!only && <button type="button" class="btn btn-small" disabled={saving} onClick={() => onChoose(entry.ref)}>{t.wordForm.join}</button>}
          </li>
        ))}
      </ul>
      <div class="btn-row">
        {only && <button type="button" class="btn" disabled={saving} onClick={() => onChoose(only.ref)}>{t.wordForm.join}</button>}
        <button type="button" class="btn" disabled={saving} onClick={() => onChoose(SEPARATE)}>{t.wordForm.separate}</button>
      </div>
    </>
  );
}

const BLANK: FormValues = { term: '', article: 'none', meaning: '', plural: '' };

/**
 * A new word, from the Dictionary or from inside a list. From a list, that list is already ticked, and
 * saving or cancelling goes back to it. Only a list can be ticked: a PDF collection's address is a plain new word.
 */
export function WordNewScreen({ collectionId }: { collectionId?: string | undefined } = {}) {
  const db = useDb();
  const language = useLearningLanguage();
  const { state, reload } = useLoad(() => listCustomCollections(db, language), [db, language]);
  const list = collectionId && state.status === 'ready' ? state.data.find((collection) => collection.id === collectionId) : undefined;
  const back = list ? { href: hrefForCollection(list.id), label: t.nav.collections } : { href: hrefFor('dictionary'), label: t.nav.dictionary };

  return (
    <Screen title={t.wordForm.newTitle} back={back}>
      {state.status === 'loading' && <LoadingState />}
      {state.status === 'error' && <LoadError onRetry={() => void reload()} />}
      {state.status === 'ready' && (
        <WordForm
          initial={BLANK}
          collections={state.data}
          initialCollections={list ? [list.id] : []}
          cancelHref={back.href}
          onSave={async (draft, collectionIds, choice) => {
            const outcome = await addWord(db, draft, choice, collectionIds, Date.now(), language);
            if (outcome.kind === 'conflict') return outcome.found;
            void requestPersistence();
            if (list) location.replace(hrefForCollection(list.id));
            else placeForWord(outcome.word.id);
          }}
        />
      )}
    </Screen>
  );
}

export function WordEditScreen({ wordId, collectionId }: { wordId: string; collectionId?: string | undefined }) {
  const db = useDb();
  const language = useLearningLanguage();
  const { state, reload } = useLoad(async () => {
    const [word, tracks] = await Promise.all([getWord(db, wordId, language), startedTracks(db, wordId)]);
    return word && { word, tracks };
  }, [db, wordId, language]);
  const cancelHref = hrefForWord(wordId, collectionId);
  const back = { href: cancelHref, label: t.dictionary.notFound };

  if (state.status === 'loading') return <Screen title={t.wordForm.editTitle}><LoadingState /></Screen>;
  if (state.status === 'error') return <Screen title={t.wordForm.editTitle}><LoadError onRetry={() => void reload()} /></Screen>;
  if (!state.data) return <Screen title={null} back={{ href: hrefFor('dictionary'), label: t.nav.dictionary }}><NotFound title={t.dictionary.notFound} /></Screen>;
  const { word, tracks } = state.data;

  return (
    <Screen title={t.wordForm.editTitle} back={{ ...back, label: wordLabel(word) }}>
      <WordForm
        initial={{ term: word.term, article: word.article ?? 'none', meaning: meaningsOf(word), plural: word.plural ?? '' }}
        cancelHref={cancelHref}
        noteFor={(draft) => {
          // Half-typed fields are not an edit yet.
          if (!draft.term.trim() || draft.meanings.length === 0) return null;
          const lost = affectedTracks(word, { ...draft, language: word.language }).filter((track) => tracks.has(track)).length;
          return lost > 0 ? t.wordForm.resetNote(lost) : null;
        }}
        onSave={async (draft) => {
          try {
            await updateWord(db, wordId, draft, Date.now());
          } catch (error) {
            if (error instanceof DuplicateWordError) return { duplicate: error.existing };
            throw error;
          }
          placeForWord(wordId, collectionId);
        }}
      />
    </Screen>
  );
}
