import type { ComponentChildren } from 'preact';
import type { ItemProgress, RoundSummary } from '../../core/practice/session';
import type { QuestionKind } from '../../core/practice/answers';
import type { Word } from '../../data/types';
import { formatCount } from '../../i18n/format';
import { t } from '../../i18n/strings';
import { Icon } from './Icon';
import { List, Row } from './List';
import { Screen } from './Screen';
import { meaningsOf, wordLabel } from './WordList';
import { meaningLang, textIn, useLearningLanguage, wordLang } from '../workspace';

interface PracticeSummaryProps {
  summary: RoundSummary;
  wordOf: (wordId: string) => Word | undefined;
  title?: string;
  onClose: () => void;
  /** The ways forward. */
  children: ComponentChildren;
}

const ORDER: Readonly<Record<QuestionKind, number>> = { to_word: 0, to_meaning: 1, article: 2, listen: 3 };

interface SummaryScreenProps {
  title: string;
  score: string;
  scoreLabel: string;
  facts: readonly { label: string; value: number }[];
  lists: readonly { label: string; items: readonly ItemProgress[] }[];
  wordOf: (wordId: string) => Word | undefined;
  onClose: () => void;
  children: ComponentChildren;
}

/** One number, what stands beside it, and the words behind it. A check marks a word that came right in the end. */
export function SummaryScreen({ title, score, scoreLabel, facts, lists, wordOf, onClose, children }: SummaryScreenProps) {
  const language = useLearningLanguage();
  const close = (
    <button type="button" class="icon-btn" aria-label={t.common.close} title={t.common.close} onClick={onClose}>
      <Icon name="close" />
    </button>
  );
  const shown = facts.filter((fact) => fact.value > 0);

  return (
    <Screen title={title} actions={close}>
      <div class="practice-summary" data-testid="practice-summary">
        <p class="summary-score">
          <strong data-testid="practice-score">{score}</strong>
          <span>{scoreLabel}</span>
        </p>
        {shown.length > 0 && (
          <List>
            {shown.map((fact) => <Row key={fact.label} title={fact.label} value={formatCount(fact.value)} />)}
          </List>
        )}
        {lists.filter((list) => list.items.length > 0).map((list) => (
          <List key={list.label} label={list.label}>
            {[...list.items].sort((a, b) => Number(a.last === 'clean') - Number(b.last === 'clean') || ORDER[a.track] - ORDER[b.track]).map((item) => {
              const word = wordOf(item.wordId);
              return word ? <Row key={`${item.wordId}|${item.track}`} lang={wordLang(language)} title={wordLabel(word)} detail={<span {...textIn(meaningLang(language))}>{meaningsOf(word)}</span>} value={item.last === 'clean' ? <><Icon name="check" /><span class="visually-hidden">{t.practice.recovered}</span></> : undefined} /> : null;
            })}
          </List>
        ))}
        <div class="summary-actions">{children}</div>
      </div>
    </Screen>
  );
}

/** Counts only: an open-ended practice has no percentage of anything to report. */
export function PracticeSummary({ summary, wordOf, title = t.practice.summaryTitle, onClose, children }: PracticeSummaryProps) {
  const facts = [
    { label: t.practice.firstHinted, value: summary.firstHinted },
    { label: t.practice.firstWrong, value: summary.firstWrong },
    { label: t.practice.recovered, value: summary.recovered },
    { label: t.practice.unresolved, value: summary.unresolved },
  ];
  return (
    <SummaryScreen title={title} score={t.practice.firstTry(summary.firstClean, summary.total)} scoreLabel={t.practice.firstTryLabel} facts={facts} lists={[{ label: t.practice.toReview, items: summary.toReview }]} wordOf={wordOf} onClose={onClose}>
      {children}
    </SummaryScreen>
  );
}
