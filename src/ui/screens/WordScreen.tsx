import { useRef, useState } from 'preact/hooks';
import { createCustomCollection, CollectionNameError, liveNameProblem, setWordCustomCollections, type CollectionNameProblem } from '../../data/collections';
import { getWord, listCustomCollections, listCollectionsOfWord, listOriginsOfWord } from '../../data/repository';
import type { Collection, Word } from '../../data/types';
import { deleteWord, setFavorite, WordNotFoundError } from '../../data/words';
import { formatDate } from '../../i18n/format';
import { t } from '../../i18n/strings';
import { CollectionChecks } from '../components/CollectionChecks';
import { Icon } from '../components/Icon';
import { List, Row } from '../components/List';
import { ConfirmDialog, Modal } from '../components/Modal';
import { LoadError, NotFound, Screen } from '../components/Screen';
import { PronunciationCredit, SpeakerButton } from '../components/SpeakerButton';
import { nameProblemText } from '../components/Validation';
import { WordText, wordLabel } from '../components/WordList';
import { useDb } from '../dbContext';
import { hrefFor, hrefForCollection, hrefForWordEdit } from '../router';
import { useLoad } from '../useLoad';
import { failureText } from '../failureText';
import { meaningLang, textIn, useLearningLanguage, wordLang } from '../workspace';

function ListsDialog({ word, collections, onClose, onSaved }: { word: Word; collections: readonly Collection[]; onClose: () => void; onSaved: () => void }) {
  const db = useDb();
  const language = useLearningLanguage();
  const customIds = collections.filter((collection) => collection.kind === 'custom').map((collection) => collection.id);
  const [selected, setSelected] = useState(new Set(customIds));
  const { state, reload } = useLoad(() => listCustomCollections(db, language), [db, language]);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<CollectionNameProblem | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const nameInput = useRef<HTMLInputElement>(null);
  const nameProblem = nameError ?? liveNameProblem(name);

  const createList = async () => {
    try {
      const collection = await createCustomCollection(db, name, Date.now(), language);
      setName('');
      setNameError(null);
      await reload();
      setSelected((current) => new Set(current).add(collection.id));
    } catch (error) {
      if (error instanceof CollectionNameError) {
        setNameError(error.problem);
        nameInput.current?.focus();
      } else setFailed(error);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await setWordCustomCollections(db, word.id, [...selected], Date.now());
      onSaved();
    } catch (error) {
      // Deleted in another tab: the screen behind says so.
      if (error instanceof WordNotFoundError) return onSaved();
      console.error(error);
      setFailed(error);
      setBusy(false);
    }
  };

  return (
    <Modal titleId="lists-title" onClose={onClose} busy={busy}>
      <h2 id="lists-title">{t.collections.listsOf(wordLabel(word))}</h2>
      {state.status === 'ready' && (state.data.length > 0 ? (
        <div class="list dialog-list">
          <CollectionChecks collections={state.data} selected={selected} onChange={setSelected} />
        </div>
      ) : (
        <p class="form-hint">{t.collections.noLists}</p>
      ))}
      <form
        class="inline-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void createList();
        }}
      >
        <label class="form-label" for="new-list-name">{t.collections.create}</label>
        <div class="inline-form-row">
          <input ref={nameInput} id="new-list-name" class="field field-compact" type="text" value={name} autocomplete="off" aria-invalid={nameProblem ? true : undefined} aria-describedby={nameProblem ? 'new-list-error' : undefined} onInput={(event) => {
            setName(event.currentTarget.value);
            setNameError(null);
          }} />
          <button type="submit" class="btn btn-small">{t.common.add}</button>
        </div>
        {nameProblem && <p id="new-list-error" class="form-error">{nameProblemText(nameProblem, name)}</p>}
      </form>
      {failed !== null && <p class="status-error" role="alert">{failureText(t.common.saveFailed, failed)}</p>}
      <div class="btn-row">
        <button type="button" class="btn" disabled={busy} onClick={onClose}>{t.common.cancel}</button>
        <button type="button" class="btn btn-primary" disabled={busy} onClick={() => void save()}>{t.common.save}</button>
      </div>
    </Modal>
  );
}

export function WordScreen({ wordId, collectionId }: { wordId: string; collectionId?: string | undefined }) {
  const db = useDb();
  const language = useLearningLanguage();
  const [dialog, setDialog] = useState<'delete' | 'lists' | null>(null);
  const [failed, setFailed] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const back = collectionId ? { href: hrefForCollection(collectionId), label: t.nav.collections } : { href: hrefFor('dictionary'), label: t.nav.dictionary };

  const { state, reload } = useLoad(async () => {
    const word = await getWord(db, wordId, language);
    if (!word) return null;
    const [collections, origins] = await Promise.all([listCollectionsOfWord(db, wordId), listOriginsOfWord(db, wordId)]);
    return { word, collections, origins };
  }, [db, wordId, language]);

  if (state.status === 'loading') return <Screen title={null} back={back} />;
  if (state.status === 'error') return <Screen title={t.nav.dictionary} back={back}><LoadError onRetry={() => void reload()} /></Screen>;
  if (!state.data) return <Screen title={null} back={back}><NotFound title={t.dictionary.notFound} /></Screen>;

  const { word, collections, origins } = state.data;
  const favorite = word.favoritedAt !== null;
  const favoriteLabel = favorite ? t.dictionary.favoriteOff : t.dictionary.favoriteOn;

  const toggleFavorite = async () => {
    try {
      await setFavorite(db, word.id, !favorite, Date.now());
      await reload();
    } catch (error) {
      console.error(error);
      setFailed(error);
    }
  };

  const confirmDelete = async () => {
    setBusy(true);
    try {
      await deleteWord(db, word.id);
      location.replace(back.href);
    } catch (error) {
      console.error(error);
      setFailed(error);
      setBusy(false);
    }
  };

  const actions = (
    <>
      <SpeakerButton word={word} />
      <button type="button" class={`icon-btn ${favorite ? 'icon-btn-on' : ''}`} aria-pressed={favorite} aria-label={favoriteLabel} title={favoriteLabel} onClick={() => void toggleFavorite()}>
        <Icon name="star" filled={favorite} />
      </button>
      <a class="icon-btn" href={hrefForWordEdit(word.id, collectionId)} aria-label={t.dictionary.edit} title={t.dictionary.edit}>
        <Icon name="edit" />
      </a>
    </>
  );

  return (
    <Screen title={<WordText word={word} quiet={false} />} titleLang={wordLang(language)} eyebrow={t.dictionary.pos[word.pos] || undefined} back={back} actions={actions}>
      {failed !== null && dialog === null && <p class="status-error" role="alert">{failureText(t.common.saveFailed, failed)}</p>}
      <List label={t.dictionary.meanings}>
        {word.meanings.map((meaning, index) => (
          <Row key={index} lang={meaningLang(language)} title={meaning} />
        ))}
      </List>
      {word.plural && (
        <List>
          <Row title={t.dictionary.plural} value={<span {...textIn(wordLang(language))}>{word.plural}</span>} />
        </List>
      )}
      <List label={t.nav.collections}>
        {collections.map((collection) => (
          <Row key={collection.id} title={collection.name} detail={t.collections.kind[collection.kind]} href={hrefForCollection(collection.id)} />
        ))}
        <Row action icon="edit" title={t.dictionary.manageLists} onClick={() => setDialog('lists')} />
      </List>
      {origins.length > 0 && (
        <List label={t.dictionary.sources}>
          {origins.map(({ source, pages }) => (
            <Row key={source.id} title={source.fileName || t.dictionary.pastedSource} detail={[pages.length ? t.import.page(pages) : '', formatDate(source.importedAt)].filter(Boolean).join(' · ')} />
          ))}
        </List>
      )}
      <List>
        <Row action icon="trash" title={t.dictionary.deleteWord} onClick={() => setDialog('delete')} />
      </List>
      <PronunciationCredit word={word} />

      {dialog === 'lists' && (
        <ListsDialog
          word={word}
          collections={collections}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            void reload();
          }}
        />
      )}
      {dialog === 'delete' && (
        <ConfirmDialog
          title={t.dictionary.deleteTitle(wordLabel(word))}
          body={<p class="dialog-warning">{t.dictionary.deleteBody}</p>}
          confirmLabel={t.common.delete}
          error={failed !== null ? failureText(t.common.saveFailed, failed) : null}
          busy={busy}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            setFailed(null);
            setDialog(null);
          }}
        />
      )}
    </Screen>
  );
}
