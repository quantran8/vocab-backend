import { LexiconEntry } from '../lexicon/lexicon.types';
import { ListedWord, readWordList } from '../word-list';
import { CollectionSpec } from './collection.types';

const SLUG = 'toefl-vocabulary';

let words: Map<string, ListedWord> | null = null;
const listed = (entry: LexiconEntry) => {
  words ??= new Map(readWordList(SLUG).map((w) => [w.lemma, w]));
  const word = words.get(entry.lemma);
  return word?.levels.has(entry.pos) ? word : undefined;
};

// Words come from a reviewed list built on NAWL: docs/content-sources.md §4 "TOEFL".
export const TOEFL: CollectionSpec = {
  slug: SLUG,
  title: 'TOEFL Vocabulary',
  description: 'Words for lectures, academic reading and campus life in the TOEFL iBT, from B1 to C2.',
  color: '#BE185D',
  promptVersion: 1,
  select: (entry) => listed(entry) !== undefined,
  rank: (entry) => { const word = listed(entry); return word ? word.priority * 1000 + Math.round((8 - word.zipf) * 100) : null; },
  priority: (entry) => listed(entry)?.priority ?? Number.MAX_SAFE_INTEGER,
  topicHint: (entry) => listed(entry)?.topic ?? null,
  reuseFrom: ['essential-english', 'business-english', 'advanced-english', 'ielts-vocabulary', 'toeic-vocabulary', 'academic-english'],
  maxLevel: 'C2',
  maxMeanings: () => 2,
  examplesPerMeaning: 2,
  focus: 'This collection is TOEFL Vocabulary for learners who already know everyday English (about B1 and above) and prepare for the TOEFL iBT to study at an English-speaking university. It teaches only the meanings such a learner meets in introductory university lectures and textbook passages and in campus life, usually one per word, and prefers the sense used in the subject the word was chosen for: colony is a group of animals or plants living together, mantle is the layer of the Earth below the crust, erode is to wear rock or soil away, register is to sign up for a course. An informal, legal or narrowly technical meaning unrelated to that is not taught here, so it is not missing_core. Write examples in the style of a professor explaining a subject to first-year students, textbook passages, and talks between students and staff on campus (an adviser, the registrar, the housing office, the library), and some in the style of campus notices, e-mails, polite requests and replies, and answers in a short interview about study and daily life. Do not name real people, universities or studies; well-known scientific facts are fine. Where it is natural, show the word in a combination lectures and campus talk use most (adapt to the environment, form a colony, register for a course, meet the requirements, a prerequisite for, turn in an assignment, office hours). Use American spelling and words (center, behavior, dorm, semester). Start each definition with a capital letter and end it with a period. Each entry may carry topicHint, the topic the word was chosen for: use it unless another topic clearly fits the meaning better.',
  // Campus and practical communication first, then lecture subjects as TOEFL passages spread them, then general academic words.
  topics: [
    { slug: 'campus-life', title: 'Campus Life & Services', description: 'Housing, offices, fees and student activities.', iosIcon: 'building.columns.fill', covers: 'dorms, dining, registrar, financial aid, fees, library services, campus jobs, clubs, notices and announcements' },
    { slug: 'courses-assignments', title: 'Courses & Assignments', description: 'Classes, professors, deadlines and grades.', iosIcon: 'graduationcap.fill', covers: 'courses, majors, credits, prerequisites, syllabi, office hours, assignments, exams, grades, group projects' },
    { slug: 'practical-communication', title: 'Requests, E-mails & Notices', description: 'Asking, confirming, rescheduling and replying politely.', iosIcon: 'envelope.fill', covers: 'requests and offers of help, e-mails and replies, notices and announcements, appointments and scheduling, confirming, canceling and rescheduling, apologizing and thanking' },
    { slug: 'biology-ecology', title: 'Biology & Ecology', description: 'Animals, plants, evolution and ecosystems.', iosIcon: 'leaf.fill', covers: 'animal behavior, plants, cells, evolution, adaptation, habitats, ecosystems, food chains' },
    { slug: 'earth-science', title: 'Earth Science', description: 'Rocks, water, weather and the changing planet.', iosIcon: 'mountain.2.fill', covers: 'geology, rocks and minerals, volcanoes, earthquakes, oceans, rivers, glaciers, weather, climate, erosion' },
    { slug: 'astronomy-space', title: 'Astronomy & Space', description: 'Planets, stars and the universe.', iosIcon: 'moon.stars.fill', covers: 'the solar system, planets, moons, stars, galaxies, orbits, telescopes, space exploration' },
    { slug: 'physical-sciences', title: 'Physical Sciences & Technology', description: 'Matter, energy, chemistry and inventions.', iosIcon: 'atom', covers: 'physics, chemistry, matter, energy, materials, engineering, inventions and their history' },
    { slug: 'history-archaeology', title: 'History & Archaeology', description: 'Past societies, artifacts and historical change.', iosIcon: 'scroll.fill', covers: 'ancient civilizations, empires, trade routes, settlement, artifacts, excavation, historical periods and change' },
    { slug: 'arts-literature', title: 'Arts, Literature & Architecture', description: 'Painting, music, writing and buildings.', iosIcon: 'paintpalette.fill', covers: 'visual arts, music, theater, film, literature, styles and movements, architecture, crafts' },
    { slug: 'human-behavior-society', title: 'Psychology & Society', description: 'How people think, learn and live together.', iosIcon: 'brain.head.profile', covers: 'psychology, perception, memory, child development, sociology, anthropology, culture, language' },
    { slug: 'economics-business', title: 'Economics & Business', description: 'Markets, trade, money and industry.', iosIcon: 'chart.line.uptrend.xyaxis', covers: 'markets, supply and demand, trade, industry, agriculture, labor, economic history' },
    { slug: 'discussion-opinion', title: 'Discussion & Opinion', description: 'Giving views, reasons and examples in class.', iosIcon: 'text.bubble.fill', covers: 'stating and supporting opinions, agreeing and disagreeing, reasons, examples, advantages, contrast, certainty' },
    { slug: 'academic-core', title: 'Academic Core', description: 'General words found across lectures and textbooks.', iosIcon: 'text.book.closed.fill', covers: 'general academic words used in any subject: processes, causes and effects, structure, quantity, comparison, describing ideas' },
  ],
};
