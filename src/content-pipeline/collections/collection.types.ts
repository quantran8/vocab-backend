import { CefrLevel, OrganizedBy } from '../../common/constants/domain';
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
  /** Default topic: the learner picks topics. A level collection is learned whole, ordered by the learner's level. */
  organizedBy?: OrganizedBy;
  /** Generated on its own rules but loaded into that collection, never alone (stages/load.ts). */
  partOf?: string;
  /** Bump to regenerate cached AI output after changing prompts or rules. */
  promptVersion: number;
  select(entry: LexiconEntry): boolean;
  /** Word-list rank: generation picks the lowest first, and topics list them first. */
  rank(entry: LexiconEntry): number | null;
  /** Taught first inside a topic, ahead of level; lowest first. */
  priority?(entry: LexiconEntry): number;
  /** Topic the word was chosen for, shown to the model. */
  topicHint?(entry: LexiconEntry): string | null;
  /** Collections whose meanings this one lists instead of generating the word again (stages/reuse.ts). */
  reuseFrom?: string[];
  /** Extra guidance for the generator and the reviewer, for a collection narrower than general English. */
  focus?: string;
  /** Senses above this level are left out. */
  maxLevel: CefrLevel;
  /** A safety ceiling, not a target: which meanings to keep is decided by how often learners meet them. */
  maxMeanings(entry: LexiconEntry): number;
  examplesPerMeaning: number;
  topics: TopicSpec[];
}
