import { CefrLevel } from '../../common/constants/domain';
import { LexiconEntry } from '../lexicon/lexicon.types';

export interface TopicSpec {
  slug: string;
  /** English source; other locales come from the translate stage. */
  title: string;
  description: string;
  iosIcon: string;
  /** Shown to the model when it assigns meanings to topics. */
  covers: string;
}

export interface CollectionSpec {
  slug: string;
  title: string;
  description: string;
  color: string;
  /** Bump to regenerate cached AI output after changing prompts or rules. */
  promptVersion: number;
  select(entry: LexiconEntry): boolean;
  /** Word-list rank: generation picks the lowest first, and topics list them first. */
  rank(entry: LexiconEntry): number | null;
  /** Extra guidance for the generator and the reviewer, for a collection narrower than general English. */
  focus?: string;
  /** Senses above this level are left out. */
  maxLevel: CefrLevel;
  /** A safety ceiling, not a target: which meanings to keep is decided by how often learners meet them. */
  maxMeanings(entry: LexiconEntry): number;
  examplesPerMeaning: number;
  topics: TopicSpec[];
}
