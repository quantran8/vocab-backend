import { LexiconEntry } from '../lexicon/lexicon.types';
import { ListedWord, readWordList } from '../word-list';
import { CollectionSpec } from './collection.types';

// Not "toeic": the seed has a sample collection with that slug, and load would merge the two.
const SLUG = 'toeic-vocabulary';

let words: Map<string, ListedWord> | null = null;
const listed = (entry: LexiconEntry) => {
  words ??= new Map(readWordList(SLUG).map((w) => [w.lemma, w]));
  const word = words.get(entry.lemma);
  return word?.levels.has(entry.pos) ? word : undefined;
};

// Words come from a reviewed list, not from a rule over the sources: docs/content-sources.md §4 "TOEIC".
export const TOEIC: CollectionSpec = {
  slug: SLUG,
  title: 'TOEIC Vocabulary',
  description: 'Words for the workplace, business and travel situations in TOEIC Listening and Reading, from A2 to C1.',
  color: '#1D4ED8',
  promptVersion: 1,
  select: (entry) => listed(entry) !== undefined,
  rank: (entry) => { const word = listed(entry); return word ? word.priority * 1000 + Math.round((8 - word.zipf) * 100) : null; },
  priority: (entry) => listed(entry)?.priority ?? Number.MAX_SAFE_INTEGER,
  topicHint: (entry) => listed(entry)?.topic ?? null,
  reuseFrom: ['essential-english', 'business-english', 'advanced-english', 'ielts-vocabulary'],
  maxLevel: 'C1',
  maxMeanings: () => 2,
  examplesPerMeaning: 2,
  focus: 'This collection is TOEIC Vocabulary for learners at about A2 to B1 and above who prepare for TOEIC Listening and Reading. It teaches only the meanings such a learner meets in workplace, business, shopping, travel and public-service texts and talks, usually one per word: interest is money paid for borrowing, not a hobby; plant is a factory, not a living thing; reception is a hotel desk or a formal party, not radio signal. A meaning unrelated to those situations is not taught here, so it is not missing_core. General linking, time and degree words keep their ordinary meaning, with examples from working life. Write examples in the style of e-mails, notices, advertisements, schedules and workplace talks, without real company names. Where it is natural, show the word in the combination TOEIC texts use most: on behalf of, subject to availability, in advance, take effect, until further notice, prior to, adhere to, comply with, in accordance with, eligible for, out of stock, waive the fee, meet a deadline, free of charge, tentative schedule, look forward to, resume operations. Use American spelling and words (center, traveler, apartment, elevator). Start each definition with a capital letter and end it with a period. Each entry may carry topicHint, the topic the word was chosen for: use it unless another topic clearly fits the meaning better.',
  topics: [
    { slug: 'office-documents', title: 'Office & Documents', description: 'Files, forms, supplies and everyday office tasks.', iosIcon: 'folder.fill', covers: 'office work, documents, forms, mail, office supplies, departments, schedules and deadlines' },
    { slug: 'meetings-communication', title: 'Meetings & Communication', description: 'Meetings, presentations, requests and replies.', iosIcon: 'person.3.fill', covers: 'meetings, conferences, presentations, announcements, requests, replies, negotiation, agreement' },
    { slug: 'hiring-careers', title: 'Hiring & Careers', description: 'Job applications, pay, training and promotion.', iosIcon: 'briefcase.fill', covers: 'applications, interviews, qualifications, employment, pay, benefits, training, evaluation, promotion, retirement' },
    { slug: 'management-strategy', title: 'Management & Strategy', description: 'Running a company, planning and growth.', iosIcon: 'building.2.fill', covers: 'companies, management, strategy, projects, goals, mergers, expansion, improvement' },
    { slug: 'sales-marketing', title: 'Sales & Marketing', description: 'Customers, advertising and promotions.', iosIcon: 'megaphone.fill', covers: 'customers, sales, advertising, brands, promotions, trade shows, customer satisfaction' },
    { slug: 'shopping-orders', title: 'Shopping & Orders', description: 'Orders, prices, refunds and customer service.', iosIcon: 'cart.fill', covers: 'orders, prices, discounts, payment at shops, refunds, returns, complaints, warranties, customer service' },
    { slug: 'shipping-production', title: 'Shipping & Production', description: 'Making, storing and delivering goods.', iosIcon: 'shippingbox.fill', covers: 'factories, equipment, quality, inventory, warehouses, shipping, import and export' },
    { slug: 'finance-banking', title: 'Finance & Banking', description: 'Budgets, accounts, loans and investment.', iosIcon: 'banknote.fill', covers: 'accounting, budgets, banking, loans, tax, investment, revenue and costs, figures going up and down' },
    { slug: 'travel-transport', title: 'Travel & Transport', description: 'Flights, bookings, traffic and commuting.', iosIcon: 'airplane', covers: 'airports, flights, reservations, luggage, public transport, driving, traffic, tours' },
    { slug: 'dining-hospitality-events', title: 'Dining, Hotels & Events', description: 'Restaurants, hotels, parties and shows.', iosIcon: 'fork.knife', covers: 'restaurants, food service, hotels, banquets, ceremonies, festivals, concerts' },
    { slug: 'property-maintenance', title: 'Property & Maintenance', description: 'Buildings, rentals, repairs and construction.', iosIcon: 'wrench.and.screwdriver.fill', covers: 'apartments, offices, leases, construction, renovation, repairs, parts of buildings, furniture' },
    { slug: 'contracts-rules', title: 'Contracts, Rules & Safety', description: 'Agreements, policies, permission and safety.', iosIcon: 'doc.text.fill', covers: 'contracts, policies, regulations, permission, legal matters, security, workplace safety' },
    { slug: 'technology-media', title: 'Technology & Media', description: 'Devices, software, research and the press.', iosIcon: 'desktopcomputer', covers: 'computers, software, devices, technical support, research, publishing, news, broadcasting' },
    { slug: 'health-daily-life', title: 'Health & Community', description: 'Health care, weather, local life and the environment.', iosIcon: 'heart.fill', covers: 'doctors, pharmacies, fitness, weather, libraries, museums, volunteering, schools, the environment' },
    { slug: 'linking-time', title: 'Linking & Time Words', description: 'Connecting ideas and saying when or how often.', iosIcon: 'clock.fill', covers: 'words that link ideas, contrast, cause and result, time, order, frequency' },
    { slug: 'degree-description', title: 'Degree & Description', description: 'Saying how much, how well and what something is like.', iosIcon: 'slider.horizontal.3', covers: 'degree, amount, manner, accuracy, suitability, general qualities' },
  ],
};
