import { existsSync, readFileSync } from 'node:fs';
import { CefrLevel, PartOfSpeech } from '../common/constants/domain';
import { wordListPath } from './paths';

export const LEVEL_SOURCE_AI = 'ai';
const PRIORITIES = ['core', 'extended', 'recognition'];

/** A kept word of content/wordlists/<slug>.tsv: docs/content-sources.md §4. */
export interface ListedWord {
  lemma: string;
  topic: string;
  /** 0 is taught first. */
  priority: number;
  levels: Map<PartOfSpeech, CefrLevel>;
  /** Levels the AI assigned because no source lists the word. */
  aiLevels: boolean;
  /** Frequency from wordfreq, about 1 (rare) to 7. */
  zipf: number;
}

export function parseWordList(text: string): ListedWord[] {
  const [header, ...lines] = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split('\t'));
  const at = (row: string[], name: string) => row[header.indexOf(name)];
  return lines.filter((row) => at(row, 'decision') === 'keep').map((row) => ({
    lemma: at(row, 'lemma'),
    topic: at(row, 'topic'),
    priority: PRIORITIES.indexOf(at(row, 'priority')),
    levels: new Map(at(row, 'levels').split(',').map((p) => p.split(':') as [PartOfSpeech, CefrLevel])),
    aiLevels: at(row, 'level_source').split(',').includes(LEVEL_SOURCE_AI),
    zipf: Number(at(row, 'zipf')),
  }));
}

export const readWordList = (slug: string): ListedWord[] =>
  (existsSync(wordListPath(slug)) ? parseWordList(readFileSync(wordListPath(slug), 'utf8')) : []);
