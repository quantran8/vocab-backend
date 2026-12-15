import { CEFR_LEVELS } from '../../common/constants/domain';
import { LexiconEntry } from '../lexicon/lexicon.types';
import { parseListRanks } from '../lexicon/parse';
import { sourcePath } from '../sources';
import { CollectionSpec } from './collection.types';

const B2 = CEFR_LEVELS.indexOf('B2');

let ranks: Map<string, number> | null = null;
const spokenRank = (entry: LexiconEntry) => (ranks ??= parseListRanks(sourcePath('ngsl-spoken-stats'))).get(entry.lemma) ?? null;

// NGSL-Spoken words up to B2, nearly all taught by Essential already: docs/content-sources.md §4 "Daily English".
export const DAILY: CollectionSpec = {
  slug: 'daily-english',
  title: 'Daily English',
  description: 'The words people use most when they talk, for everyday conversations.',
  color: '#F2994A',
  promptVersion: 1,
  select: (entry) => entry.cefrSource !== 'ai' && CEFR_LEVELS.indexOf(entry.cefr) <= B2 && spokenRank(entry) !== null,
  rank: spokenRank,
  reuseFrom: ['essential-english'],
  maxLevel: 'B2',
  maxMeanings: () => 2,
  examplesPerMeaning: 2,
  focus: 'This collection is Daily English for learners who want to talk with people in everyday life: at home, with friends, in shops and cafés, at work and when traveling. It teaches the meanings of the single word people use most in conversation, usually one or two per word. Fixed phrases and phrasal verbs (hang on, never mind, at least, no worries, deal with) are not meanings of the word: they will be phrase entries. A formal, written or technical meaning is not taught here, so it is not missing_core. An entry with no meaning people use in conversation is skipped. Write each example as one natural line someone would say in a conversation, with contractions where natural (I\'m, don\'t, it\'s), not as narration. Use American spelling and words (color, apartment, vacation). Start each definition with a capital letter and end it with a period.',
  topics: [
    { slug: 'greetings-small-talk', title: 'Greetings & Small Talk', description: 'Saying hello, goodbye, thanks and sorry, and chatting.', iosIcon: 'hand.wave.fill', covers: 'greetings, goodbyes, thanks, apologies, polite replies, small talk' },
    { slug: 'conversation-words', title: 'Conversation Words', description: 'Little words that keep a conversation going.', iosIcon: 'bubble.left.and.bubble.right.fill', covers: 'discourse markers and fillers (well, actually, anyway, so), yes and no answers, agreeing, pronouns, question words and linking words in talk' },
    { slug: 'feelings-reactions', title: 'Feelings & Reactions', description: 'Saying how you feel and reacting to news.', iosIcon: 'face.smiling', covers: 'emotions, moods, surprise, likes and dislikes, praise, complaints, worry' },
    { slug: 'people-relationships', title: 'Family, Friends & People', description: 'Talking about the people in your life.', iosIcon: 'person.2.fill', covers: 'family, friends, partners, neighbors, describing people, getting along' },
    { slug: 'home-routines', title: 'Home & Daily Routines', description: 'Your home, chores and everyday habits.', iosIcon: 'house.fill', covers: 'house, rooms, furniture, chores, getting up and going to bed, everyday habits' },
    { slug: 'everyday-actions', title: 'Everyday Actions', description: 'Common verbs for doing, making and moving things.', iosIcon: 'hand.raised.fill', covers: 'general-purpose actions: get, put, take, bring, keep, make, start, stop, try, move, carry, hold' },
    { slug: 'food-eating-out', title: 'Food & Eating Out', description: 'Meals, cooking, cafés and restaurants.', iosIcon: 'fork.knife', covers: 'meals, cooking, drinks, ordering in cafés and restaurants, tastes, paying the bill' },
    { slug: 'shopping-money', title: 'Shopping & Money', description: 'Buying things, prices and paying.', iosIcon: 'cart.fill', covers: 'shops, prices, paying, sizes, returns, saving and spending money' },
    { slug: 'getting-around', title: 'Getting Around', description: 'Directions, transport and finding your way.', iosIcon: 'map.fill', covers: 'directions, places in town, buses, trains, taxis, driving, being late or on time' },
    { slug: 'travel-holidays', title: 'Travel & Vacations', description: 'Trips, hotels, bookings and sightseeing.', iosIcon: 'airplane', covers: 'trips, hotels, bookings, luggage, sightseeing, the weather on a trip' },
    { slug: 'plans-time', title: 'Plans & Time', description: 'Making plans, meeting up and saying when.', iosIcon: 'calendar', covers: 'invitations, arrangements, days, dates, times of day, how often, being busy or free' },
    { slug: 'work-study', title: 'Work & Study Talk', description: 'Jobs, colleagues, classes and your day.', iosIcon: 'briefcase.fill', covers: 'jobs, colleagues, the office, classes, homework, exams, talking about your day' },
    { slug: 'health-body', title: 'Health & Body', description: 'Feeling ill, the doctor and staying well.', iosIcon: 'heart.fill', covers: 'the body, feeling ill, pain, doctors, medicine, sleep, exercise' },
    { slug: 'free-time', title: 'Free Time & Hobbies', description: 'Sports, games, music, movies and weekends.', iosIcon: 'sportscourt.fill', covers: 'sports, games, music, movies, TV, parties, weekends, hobbies' },
    { slug: 'phone-messages', title: 'Phone, Messages & Tech', description: 'Calls, texts, email and the internet.', iosIcon: 'iphone', covers: 'calls, texts, email, the internet, apps, devices' },
    { slug: 'opinions-requests', title: 'Opinions, Requests & Advice', description: 'Asking, offering, suggesting and giving your view.', iosIcon: 'text.bubble.fill', covers: 'asking for things, offering help, suggestions, advice, permission, opinions, certainty and doubt' },
    { slug: 'describing-things', title: 'Describing Things & Amounts', description: 'What things are like, how much and where.', iosIcon: 'square.on.circle', covers: 'size, quality, color, amount, degree, comparison, place and position' },
  ],
};
