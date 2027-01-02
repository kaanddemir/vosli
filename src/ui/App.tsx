import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { onLibraryChange, openAccount } from '../account/state';
import { player } from '../audio/pronunciation';
import type { LearningLanguage } from '../core/languages/capabilities';
import { MigrationFailedError, NewerSchemaError, openDatabase, type AppDatabase } from '../data/db';
import { readLearningLanguage, readOnboarding, saveLearningLanguage } from '../data/learningMeta';
import { completeOnboardingWith } from '../data/starter';
import { applyLocale, currentLocale, onLocaleChange, savedLocale, saveLocale, suggestedLocale } from '../i18n/locale';
import { t } from '../i18n/strings';
import { reloadWhenResetElsewhere } from '../data/reset';
import { requestPersistence } from '../data/persistence';
import { Shell } from './components/Shell';
import { DbContext } from './dbContext';
import { WelcomeDialog, type WelcomeChoice } from './components/WelcomeDialog';
import { hrefFor, hrefForCollection, usePlace, type Place } from './router';
import { announceWorkspaceChange, isBusy, onBusyChange, onWorkspaceChangeElsewhere, useBusy, WorkspaceContext } from './workspace';
import { later } from './components/later';
import { EmptyFox } from './components/EmptyFox';
import { LoadingState, Screen } from './components/Screen';
import { CollectionsScreen, CollectionScreen } from './screens/CollectionsScreen';
import { DictionaryScreen } from './screens/DictionaryScreen';
import { HomeScreen } from './screens/HomeScreen';
import { ImportScreen } from './screens/ImportScreen';
import { PracticeScreen } from './screens/PracticeScreen';
import { ReviewScreen } from './screens/ReviewScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { SourcesScreen } from './screens/SourcesScreen';
import { WordEditScreen, WordNewScreen } from './screens/WordFormScreen';
import { WordScreen } from './screens/WordScreen';

const AccountScreen = later(() => import('./screens/AccountScreen').then((module) => module.default));

type DbState = { status: 'opening' } | { status: 'ready'; db: AppDatabase; language: LearningLanguage; onboarded: boolean } | { status: 'updated' } | { status: 'error'; message: string };

/** The active workspace and whether the first-start choice is settled, as meta says now. */
async function readWorkspace(db: AppDatabase): Promise<{ language: LearningLanguage; onboarded: boolean }> {
  const [language, onboarding] = await Promise.all([readLearningLanguage(db), readOnboarding(db)]);
  return { language, onboarded: onboarding !== null };
}

/** A word or collection belongs to one workspace. After a switch its section's list opens instead. */
function sectionAfterSwitch(place: Place): string | null {
  if (place.route === 'collection') return hrefFor('collections');
  if (place.route === 'word' || place.route === 'wordEdit' || place.route === 'wordNew') return hrefFor(place.collectionId ? 'collections' : 'dictionary');
  return null;
}

function messageFor(error: unknown): string {
  if (error instanceof NewerSchemaError) return t.dbError.newer;
  if (error instanceof MigrationFailedError) return t.dbError.migration;
  return t.dbError.storage;
}

function CurrentScreen({ place }: { place: Place }) {
  switch (place.route) {
    case 'dictionary':
      return <DictionaryScreen />;
    case 'word':
      return <WordScreen key={place.wordId} wordId={place.wordId!} collectionId={place.collectionId} />;
    case 'wordNew':
      return <WordNewScreen key={place.collectionId ?? ''} collectionId={place.collectionId} />;
    case 'wordEdit':
      return <WordEditScreen key={place.wordId} wordId={place.wordId!} collectionId={place.collectionId} />;
    case 'collections':
      return <CollectionsScreen />;
    case 'collection':
      return <CollectionScreen key={place.collectionId} collectionId={place.collectionId!} />;
    case 'practice':
      return <PracticeScreen />;
    case 'review':
      return <ReviewScreen />;
    case 'import':
      return <ImportScreen />;
    case 'settings':
      return <SettingsScreen />;
    case 'sources':
      return <SourcesScreen />;
    case 'account':
    case 'signIn':
      return <AccountScreen signIn={place.route === 'signIn'} />;
    default:
      return <HomeScreen />;
  }
}

export function App() {
  const place = usePlace();
  const [state, setState] = useState<DbState>({ status: 'opening' });
  // Every screen reads its text while rendering, so rendering again from here is all a language change needs.
  // Nothing is remounted: focus, scroll and anything typed stay where they were.
  const [, setLocale] = useState(currentLocale);
  useEffect(() => onLocaleChange(setLocale), []);

  useEffect(() => {
    let active = true;
    openDatabase({ onClosedByUpgrade: () => setState({ status: 'updated' }) })
      .then(async (db) => {
        const workspace = await readWorkspace(db);
        if (!active) return db.close();
        // Someone new starts in the language of the page they came from. Like any language tried in the welcome, it is
        // saved only when that is finished. Whoever has used Vosli keeps theirs, the unsaved default included.
        if (!workspace.onboarded && savedLocale() === null) applyLocale(suggestedLocale(location.search) ?? currentLocale());
        setState({ status: 'ready', db, ...workspace });
      })
      .catch((error: unknown) => active && setState({ status: 'error', message: messageFor(error) }));
    return () => {
      active = false;
    };
  }, []);

  useEffect(reloadWhenResetElsewhere, []);

  const db = state.status === 'ready' ? state.db : null;
  const language = state.status === 'ready' ? state.language : null;
  const onboarded = state.status === 'ready' && state.onboarded;
  const apply = useCallback((next: { language: LearningLanguage; onboarded: boolean }) => setState((current) => (current.status === 'ready' ? { ...current, ...next } : current)), []);

  // A study session holds its workspace: its screens have no menu, and a change from another tab waits for it.
  useBusy(place.route === 'practice' || place.route === 'review');

  // Another tab switched or finished the welcome. Applied at once, or as soon as nothing here would be lost.
  useEffect(() => {
    if (!db) return;
    let pending = false;
    const follow = async () => {
      if (isBusy()) {
        pending = true;
        return;
      }
      pending = false;
      apply(await readWorkspace(db));
    };
    const stopBusy = onBusyChange(() => {
      if (pending && !isBusy()) void follow();
    });
    const stopChannel = onWorkspaceChangeElsewhere(() => void follow());
    return () => {
      stopBusy();
      stopChannel();
    };
  }, [db, apply]);

  // An account waits for nothing the learner is in the middle of. The welcome holds no words, so it holds nothing back.
  useEffect(() => (db ? openAccount({ db, isOccupied: () => isBusy() || document.querySelector('dialog[open]:not(.welcome-dialog)') !== null }) : undefined), [db]);

  // Words that arrive from an account settle the first start, and the app opens where they are.
  useEffect(() => {
    if (!db || onboarded) return;
    return onLibraryChange(() => {
      void readWorkspace(db).then((workspace) => {
        if (!workspace.onboarded) return;
        saveLocale(currentLocale());
        announceWorkspaceChange();
        location.hash = hrefFor('home');
        apply(workspace);
      });
    });
  }, [db, onboarded, apply]);

  // A record of one language never shows in another: leave it for its section's list. A recording of the language
  // left behind stops too, here or switched from another tab, so it never plays on in the other workspace.
  // Counted from the workspace the app opened in, not from the moment before the database is open, so an English
  // word's own address still opens that word.
  // Not before the first start is settled: the welcome chooses a workspace, it does not leave one.
  const shown = useRef<LearningLanguage | null>(null);
  useEffect(() => {
    if (!db || !language || !onboarded) return;
    if (shown.current === null) shown.current = language;
    if (shown.current === language) return;
    shown.current = language;
    player().stop();
    const to = sectionAfterSwitch(place);
    if (to) location.hash = to;
  }, [db, onboarded, language, place]);

  const switchTo = useCallback(
    async (next: LearningLanguage) => {
      if (!db || next === language || isBusy()) return false;
      await saveLearningLanguage(db, next);
      announceWorkspaceChange();
      apply({ language: next, onboarded: true });
      return true;
    },
    [db, language, apply],
  );
  const workspace = useMemo(() => language && { language, switchTo }, [language, switchTo]);

  const finishWelcome = async (choice: WelcomeChoice) => {
    if (!db) return;
    // The interface language was applied while it was tried, so the new list is named in it.
    const starter = choice.start === 'starter' && choice.meanings ? { name: t.starter.names.a1, meanings: choice.meanings } : null;
    const added = await completeOnboardingWith(db, choice.language, starter, Date.now(), choice.goal);
    // The interface language is saved only once the welcome is: until then it was tried, not chosen.
    saveLocale(choice.locale);
    announceWorkspaceChange();
    if (added) void requestPersistence();
    // Where the chosen start begins.
    location.hash = added ? hrefForCollection(added.collection.id) : choice.start === 'import' ? hrefFor('import') : hrefFor('home');
    apply(await readWorkspace(db));
  };

  if (state.status === 'opening') return <main class="app-main app-main-alone"><Screen title={null}><LoadingState /></Screen></main>;

  if (state.status === 'error' || state.status === 'updated') {
    const updated = state.status === 'updated';
    return (
      <main class="app-main app-main-alone">
        <div class="screen screen-content" role="alert">
          <section class="empty">
            <EmptyFox scene={updated ? 'renewed' : 'locked'} />
            <div class="empty-text">
              <h1>{updated ? t.dbError.closedTitle : t.dbError.title}</h1>
              <p class="empty-support" data-testid="db-error">{updated ? t.dbError.closed : state.message}</p>
            </div>
            <button type="button" class="btn btn-primary" onClick={() => location.reload()}>{t.common.reload}</button>
          </section>
        </div>
      </main>
    );
  }

  // Until the first-start choice is made, the welcome sits over Home, whatever address the page opened at.
  const shownPlace: Place = onboarded ? place : { route: 'home' };
  return (
    <DbContext.Provider value={state.db}>
      <WorkspaceContext.Provider value={workspace}>
        <Shell place={shownPlace}>
          {/* Keyed by language, so a switch starts every screen over with the other workspace's data. */}
          <CurrentScreen key={language} place={shownPlace} />
        </Shell>
        {!onboarded && <WelcomeDialog signIn={place.route === 'signIn'} onDone={finishWelcome} />}
      </WorkspaceContext.Provider>
    </DbContext.Provider>
  );
}
