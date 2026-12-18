import { CEFR_LEVELS } from '../../common/constants/domain';
import { CollectionSpec } from './collection.types';

const C1 = CEFR_LEVELS.indexOf('C1');

// Business Service List words with a CEFR-J/Octanove level up to C1: docs/content-sources.md §4. The BSL leaves out NGSL words.
export const BUSINESS: CollectionSpec = {
  slug: 'business-english',
  title: 'Business English',
  description: 'Words for work, money, markets and trade, from B1 to C1.',
  color: '#0E7C66',
  promptVersion: 1,
  select: (entry) => entry.cefrSource !== 'ai' && entry.bslRank !== null && CEFR_LEVELS.indexOf(entry.cefr) <= C1,
  rank: (entry) => entry.bslRank,
  maxLevel: 'C1',
  maxMeanings: () => 3,
  examplesPerMeaning: 2,
  focus: 'This collection is Business English for learners who already know everyday English. It teaches only the meanings learners meet at work and in business news, finance, trade, law and public policy, with examples from working life. An everyday meaning unrelated to work is not taught here, so it is not missing_core; an entry with no such meaning is skipped.',
  topics: [
    { slug: 'money-finance', title: 'Money & Finance', description: 'Accounts, investment, banking and tax.', iosIcon: 'banknote.fill', covers: 'accounting, investment, banking, shares, debt, tax, budgets, profit and loss' },
    { slug: 'markets-economy', title: 'Markets & Economy', description: 'How economies and markets rise and fall.', iosIcon: 'chart.line.uptrend.xyaxis', covers: 'the economy, markets, prices, growth, recession, supply and demand, competition' },
    { slug: 'sales-marketing', title: 'Sales & Marketing', description: 'Customers, brands, selling and advertising.', iosIcon: 'cart.fill', covers: 'customers, selling, retail, brands, advertising, promotion, sponsorship, deals' },
    { slug: 'companies-management', title: 'Companies & Management', description: 'How companies are owned, run and organised.', iosIcon: 'building.2.fill', covers: 'companies, ownership, mergers, management, strategy, organisation, administration' },
    { slug: 'work-careers', title: 'Work & Careers', description: 'Jobs, hiring, pay and working life.', iosIcon: 'briefcase.fill', covers: 'jobs, recruitment, pay, staff, skills, performance, working conditions, careers' },
    { slug: 'law-contracts', title: 'Law & Contracts', description: 'Agreements, rules, rights and disputes.', iosIcon: 'doc.text.fill', covers: 'contracts, leases, regulation, compliance, liability, fraud, disputes, bankruptcy' },
    { slug: 'government-policy', title: 'Government & Policy', description: 'Governments, public policy and their effect on business.', iosIcon: 'building.columns.fill', covers: 'government, parliament, public policy, subsidies, public sector, international relations' },
    { slug: 'trade-operations', title: 'Trade & Operations', description: 'Making, moving and delivering goods.', iosIcon: 'shippingbox.fill', covers: 'production, supply chain, logistics, import and export, goods, quality, resources' },
    { slug: 'meetings-communication', title: 'Meetings & Communication', description: 'Meetings, negotiation, reports and presentations.', iosIcon: 'person.3.fill', covers: 'meetings, negotiation, presentations, reports, correspondence, media and publishing' },
    { slug: 'planning-analysis', title: 'Planning & Analysis', description: 'Data, risk, goals and decisions.', iosIcon: 'chart.bar.doc.horizontal.fill', covers: 'planning, data, statistics, risk, analysis, measuring results, technology at work' },
  ],
};
