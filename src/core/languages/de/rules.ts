import { writtenForms } from '../../forms';
import { latinRules, stripMarks } from '../latin';
import type { LanguageRules } from '../rules';
import { splitArticle } from './articles';

/** Capitals are spelling in German, so an answer is held against the word as it is written. */
export const german: LanguageRules = {
  ...latinRules,
  termForms: (term) => writtenForms(term).map(stripMarks),
  termKeys: (forms) => [...forms],
  splitTerm: splitArticle,
};
