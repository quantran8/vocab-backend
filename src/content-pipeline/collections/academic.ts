import { LexiconEntry } from '../lexicon/lexicon.types';
import { ListedWord, readWordList } from '../word-list';
import { CollectionSpec } from './collection.types';

const SLUG = 'academic-english';

let words: Map<string, ListedWord> | null = null;
const listed = (entry: LexiconEntry) => {
  words ??= new Map(readWordList(SLUG).map((w) => [w.lemma, w]));
  const word = words.get(entry.lemma);
  return word?.levels.has(entry.pos) ? word : undefined;
};

// Words come from a reviewed list built on NAWL: docs/content-sources.md §4 "Academic English".
export const ACADEMIC: CollectionSpec = {
  slug: SLUG,
  title: 'Academic English',
  description: 'Words for reading, writing and research at college and university, from B1 to C2.',
  color: '#0F766E',
  promptVersion: 1,
  select: (entry) => listed(entry) !== undefined,
  rank: (entry) => { const word = listed(entry); return word ? word.priority * 1000 + Math.round((8 - word.zipf) * 100) : null; },
  priority: (entry) => listed(entry)?.priority ?? Number.MAX_SAFE_INTEGER,
  topicHint: (entry) => listed(entry)?.topic ?? null,
  reuseFrom: ['essential-english', 'business-english', 'advanced-english', 'ielts-vocabulary', 'toeic-vocabulary'],
  maxLevel: 'C2',
  maxMeanings: () => 2,
  examplesPerMeaning: 2,
  focus: 'This collection is Academic English for students and researchers who already know everyday English (about B1 and above) and read, write and present academic work in any field. It teaches only the meanings used in textbooks, journal articles, lectures, essays and reports, usually one per word, and prefers the academic sense over the everyday one where they differ: significant is statistically significant as well as important, paper is a research article, literature is the published research on a subject, subject is a person studied, treatment is a condition applied in an experiment, mean is an average. An everyday, informal or narrowly technical meaning unrelated to that is not taught here, so it is not missing_core. An entry with no meaning used in academic texts is skipped. Write examples in the style of academic papers, lectures and student essays, without real authors or studies. Write some examples with the hedging academic writers use (may, might, appears to, tends to, the findings suggest that, it remains unclear whether). Where it is natural, show the word in a collocation academic texts use most (conduct research, test a hypothesis, provide evidence, draw a conclusion, statistically significant, consistent with previous findings). Use American spelling and words (analyze, center, behavior). Start each definition with a capital letter and end it with a period. Each entry may carry topicHint, the topic the word was chosen for: use it unless another topic clearly fits the meaning better.',
  // General academic first, then subject areas, then university life.
  topics: [
    { slug: 'academic-writing', title: 'Academic Writing & Publishing', description: 'Drafting, citing, summarizing and publishing work.', iosIcon: 'pencil.and.outline', covers: 'essays, papers, articles, abstracts, citations, summaries, revision, presentations, publication' },
    { slug: 'argument-evidence', title: 'Argument & Evidence', description: 'Making claims, supporting them and answering objections.', iosIcon: 'text.bubble.fill', covers: 'claims, support, evidence, counterarguments, assumptions, conclusions, sources, linking ideas (however, therefore)' },
    { slug: 'analysis-evaluation', title: 'Analysis & Evaluation', description: 'Examining, interpreting and judging ideas.', iosIcon: 'doc.text.magnifyingglass', covers: 'examining, interpreting, assessing, criticizing, weighing strengths and limitations' },
    { slug: 'research-methods', title: 'Research & Methods', description: 'Designing studies, collecting data and testing ideas.', iosIcon: 'magnifyingglass', covers: 'research design, experiments, samples, variables, procedures, data collection, testing hypotheses, findings' },
    { slug: 'data-statistics', title: 'Data & Statistics', description: 'Numbers, measurement and what figures show.', iosIcon: 'chart.bar.fill', covers: 'quantities, measurement, proportion, rate, distribution, averages, statistical results, figures and tables' },
    { slug: 'cause-effect', title: 'Cause, Effect & Relationships', description: 'How one thing leads to or depends on another.', iosIcon: 'arrow.triangle.branch', covers: 'causes, consequences, influence, correlation, dependence, conditions' },
    { slug: 'comparison-degree', title: 'Comparison & Degree', description: 'Similarity, difference and extent.', iosIcon: 'slider.horizontal.3', covers: 'similarity and difference, contrast, extent, scale, approximation, emphasis' },
    { slug: 'hedging-stance', title: 'Hedging & Academic Stance', description: 'How sure a claim is and how a writer positions it.', iosIcon: 'questionmark.bubble.fill', covers: 'certainty and probability, possibility, tentative claims, hedging (suggest, appear, likely, arguably), writer attitude and stance' },
    { slug: 'change-process', title: 'Change & Processes', description: 'How things develop, grow and move through stages.', iosIcon: 'arrow.triangle.2.circlepath', covers: 'increase and decrease, transformation, development, stages, sequences, cycles' },
    { slug: 'structure-classification', title: 'Structure & Classification', description: 'Parts, categories, systems and how they fit together.', iosIcon: 'square.grid.3x3.fill', covers: 'components, categories, types, systems, frameworks, hierarchy, organization' },
    { slug: 'social-sciences', title: 'Society & Behavior', description: 'People, groups, economies and institutions.', iosIcon: 'person.3.fill', covers: 'psychology, sociology, economics, politics, law, culture, history, behavior' },
    { slug: 'natural-sciences', title: 'Natural Sciences', description: 'Biology, chemistry, physics and the earth.', iosIcon: 'atom', covers: 'living things, the body, chemistry, physics, earth and space science, the environment' },
    { slug: 'mathematics-technology', title: 'Mathematics & Technology', description: 'Numbers, models, computing and engineering.', iosIcon: 'function', covers: 'mathematics, geometry, models, computing, algorithms, engineering, technical systems' },
    { slug: 'university-study', title: 'University & Study', description: 'Courses, lectures, assessment and academic life.', iosIcon: 'graduationcap.fill', covers: 'courses, lectures, seminars, assignments, assessment, degrees, faculty, academic integrity' },
  ],
};
