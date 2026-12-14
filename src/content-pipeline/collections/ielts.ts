import { LexiconEntry } from '../lexicon/lexicon.types';
import { ListedWord, readWordList } from '../word-list';
import { CollectionSpec } from './collection.types';

const SLUG = 'ielts-vocabulary';

let words: Map<string, ListedWord> | null = null;
const listed = (entry: LexiconEntry) => {
  words ??= new Map(readWordList(SLUG).map((w) => [w.lemma, w]));
  const word = words.get(entry.lemma);
  return word?.levels.has(entry.pos) ? word : undefined;
};

// Words come from a reviewed list, not from a rule over the sources: docs/content-sources.md §4 "IELTS Vocabulary".
export const IELTS: CollectionSpec = {
  slug: SLUG,
  title: 'IELTS Vocabulary',
  description: 'Academic and topic words useful for IELTS, from B1 to C2. You need a foundation in everyday English.',
  color: '#C2410C',
  promptVersion: 1,
  select: (entry) => listed(entry) !== undefined,
  rank: (entry) => { const word = listed(entry); return word ? word.priority * 1000 + Math.round((8 - word.zipf) * 100) : null; },
  priority: (entry) => listed(entry)?.priority ?? Number.MAX_SAFE_INTEGER,
  topicHint: (entry) => listed(entry)?.topic ?? null,
  reuseFrom: ['essential-english', 'business-english', 'advanced-english'],
  maxLevel: 'C2',
  maxMeanings: () => 2,
  examplesPerMeaning: 2,
  focus: 'This collection is IELTS Vocabulary for learners who already know everyday English (about B1 and above) and need words for academic reading and for writing and speaking about common IELTS topics. It teaches only the meanings such a learner needs there, usually one per word, with examples in the style of articles, essays and reports. An everyday, informal or highly technical meaning unrelated to that is not taught here, so it is not missing_core. Use American spelling and words (center, traveler, percent, railroad). Start each definition with a capital letter and end it with a period. Each entry may carry topicHint, the topic the word was chosen for: use it unless another topic clearly fits the meaning better.',
  topics: [
    { slug: 'environment-climate', title: 'Environment & Climate', description: 'Nature, pollution, energy and climate change.', iosIcon: 'leaf.fill', covers: 'nature, wildlife, farming, pollution, energy, natural disasters, climate change' },
    { slug: 'education-learning', title: 'Education & Learning', description: 'Schools, universities and how people learn.', iosIcon: 'graduationcap.fill', covers: 'schools, universities, courses, teaching, learning, academic ability' },
    { slug: 'health-lifestyle', title: 'Health & Lifestyle', description: 'Illness, medicine, diet and healthy habits.', iosIcon: 'heart.fill', covers: 'illness, medicine, mental health, diet, exercise, habits' },
    { slug: 'technology-innovation', title: 'Technology & Innovation', description: 'Devices, computing and new inventions.', iosIcon: 'cpu.fill', covers: 'computers, the internet, devices, automation, inventions' },
    { slug: 'work-economy', title: 'Work & Economy', description: 'Jobs, companies, money and trade.', iosIcon: 'briefcase.fill', covers: 'jobs, employers, careers, companies, trade, public and personal finance, consumers' },
    { slug: 'society-social-issues', title: 'Society & Social Issues', description: 'People, relationships, equality and social change.', iosIcon: 'person.3.fill', covers: 'family, generations, population, migration, equality, poverty, values, attitudes' },
    { slug: 'government-law-crime', title: 'Government, Law & Crime', description: 'Politics, rules, justice and crime.', iosIcon: 'building.columns.fill', covers: 'government, policy, elections, rights, courts, crime, punishment, war' },
    { slug: 'cities-housing-transport', title: 'Cities, Housing & Transport', description: 'Urban life, buildings and getting around.', iosIcon: 'building.2.fill', covers: 'cities, housing, buildings, infrastructure, traffic, transport' },
    { slug: 'media-communication', title: 'Media & Communication', description: 'News, advertising, language and expression.', iosIcon: 'newspaper.fill', covers: 'news, advertising, social media, language, style, expressing meaning' },
    { slug: 'culture-travel-globalisation', title: 'Culture, Travel & Globalization', description: 'Heritage, the arts, tourism and a connected world.', iosIcon: 'globe', covers: 'traditions, heritage, arts, history, religion, tourism, globalization' },
    { slug: 'science-research', title: 'Science & Research', description: 'Experiments, evidence and the natural sciences.', iosIcon: 'atom', covers: 'research methods, experiments, evidence, biology, physics, chemistry, space' },
    { slug: 'data-trends', title: 'Data & Trends', description: 'Describing charts, figures and change over time.', iosIcon: 'chart.xyaxis.line', covers: 'describing charts: increase, decrease, stability, speed and degree of change, proportion, comparison, time span, process' },
    { slug: 'argument-opinion', title: 'Argument & Opinion', description: 'Giving views, causes, effects and solutions.', iosIcon: 'text.bubble.fill', covers: 'stating and weighing views, cause and effect, problems and solutions, advantages, contrast, certainty' },
    { slug: 'academic-core', title: 'Academic Core', description: 'General words found across academic texts.', iosIcon: 'text.book.closed.fill', covers: 'general academic words used in any subject: classifying, relating, describing qualities and ideas' },
  ],
};
