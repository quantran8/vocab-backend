import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { CEFR_LEVELS, CefrLevel, PART_OF_SPEECH } from '../../common/constants/domain';
import { LEXICON_FILE, SPELLINGS_FILE } from '../paths';
import { readWordList } from '../word-list';
import { extractedDir, sourcePath } from '../sources';
import { posForms, regularForms } from './inflect';
import { Lexicon, LexiconEntry, entryKey } from './lexicon.types';
import { cmudictIpa, DETERMINER, parseBritfone, parseCmudict, parseNgslForms, parseListRanks, parseProfile, parseSenseCounts, parseWordnet, parseWordnetLemmas, ProfileRow } from './parse';

const MAX_SENSES = 15;
// Lists that give a level to words no source has: docs/content-sources.md §4.
const WORD_LISTS = ['ielts-vocabulary', 'toeic-vocabulary', 'academic-english', 'toefl-vocabulary'];
// NGSL files "won" (from won't) under will and gives win no past form; "lives" is only under live.
const NGSL_FORM_FIXES: Record<string, { add?: string[]; remove?: string[] }> = {
  win: { add: ['won'] }, will: { remove: ['won'] }, life: { add: ['lives'] }, stimulus: { add: ['stimuli'] }, curriculum: { add: ['curricula'] },
  equip: { add: ['equipped', 'equipping'] }, proofread: { add: ['proofreading'] }, troubleshoot: { add: ['troubleshot', 'troubleshooting'] },
  salesperson: { add: ['salespeople'] }, spokesperson: { add: ['spokespeople'] },
  criterion: { add: ['criteria'] }, index: { add: ['indices'] }, spectrum: { add: ['spectra'] },
};
/**
 * CMUdict pronunciations that give the wrong stress for one part of speech, replaced in place so a meaning's chosen
 * pronunciation keeps its number. Only stress or syllables are corrected here; see docs/content-pipeline.md.
 */
export const CMUDICT_FIXES: Record<string, Record<string, string>> = {
  'upgrade|noun': { 'AH1 P G R EY1 D': 'AH1 P G R EY2 D' },
  'outside|adjective': { 'AW1 T S AY1 D': 'AW1 T S AY2 D' },
  'oversee|verb': { 'OW1 V ER0 S IY2': 'OW2 V ER0 S IY1' },
  'overall|adverb': { 'OW1 V ER0 AO2 L': 'OW2 V ER0 AO1 L' },
  'email|noun': { 'IY0 M EY1 L': 'IY1 M EY0 L' },
  'email|verb': { 'IY0 M EY1 L': 'IY1 M EY0 L' },
  'somewhat|adverb': { 'S AH1 M W AH1 T': 'S AH1 M W AH2 T' },
  'everyday|adjective': { 'EH1 V R IY0 D EY1': 'EH1 V R IY0 D EY2' },
  'undertake|verb': { 'AH1 N D ER0 T EY2 K': 'AH2 N D ER0 T EY1 K' },
  'liberal|adjective': { 'L IH1 B ER2 AH0 L': 'L IH1 B ER0 AH0 L' },
  'liberal|noun': { 'L IH1 B ER2 AH0 L': 'L IH1 B ER0 AH0 L' },
  'existence|noun': { 'EH0 G Z IH1 S T AH0 N S': 'IH0 G Z IH1 S T AH0 N S' },
  'accountability|noun': {
    'AH0 K AW1 N T AH0 B IH2 L IH0 T IY0': 'AH0 K AW2 N T AH0 B IH1 L IH0 T IY0',
    'AH0 K AW1 N AH0 B IH0 L IH0 T IY0': 'AH0 K AW2 N AH0 B IH1 L IH0 T IY0',
  },
  'predominantly|adverb': { 'P R IH2 D AA1 M AH0 N AH0 N T L IY2': 'P R IH0 D AA1 M AH0 N AH0 N T L IY0' },
  'automation|noun': { 'AO0 T AH0 M EY1 SH AH0 N': 'AO2 T AH0 M EY1 SH AH0 N' },
  'ecological|adjective': {
    'IY0 K AH0 L AA1 JH IH0 K AH0 L': 'IY2 K AH0 L AA1 JH IH0 K AH0 L',
    'EH0 K AH0 L AA1 JH IH0 K AH0 L': 'EH2 K AH0 L AA1 JH IH0 K AH0 L',
  },
  'empirical|adjective': { 'EH2 M P IH1 R IH0 K AH0 L': 'EH0 M P IH1 R IH0 K AH0 L' },
  'eruption|noun': { 'IY2 R AH1 P SH AH0 N': 'IH0 R AH1 P SH AH0 N' },
  'exploit|verb': { 'EH2 K S P L OY1 T': 'IH0 K S P L OY1 T' },
  'forensic|adjective': {
    'F ER0 EH1 N S IH0 K': 'F AH0 R EH1 N S IH0 K',
    'F AO2 R EH1 N S IH0 K': 'F AH0 R EH1 N S IH0 K',
  },
  'infrastructure|noun': { 'IH2 N F R AH0 S T R AH1 K CH ER0': 'IH1 N F R AH0 S T R AH2 K CH ER0' },
  'iconic|adjective': { 'AY2 K AA1 N IH0 K': 'AY0 K AA1 N IH0 K' },
  'mythology|noun': { 'M AH0 TH AA1 L AH0 JH IY2': 'M AH0 TH AA1 L AH0 JH IY0' },
  'plantation|noun': { 'P L AE2 N T EY1 SH AH0 N': 'P L AE0 N T EY1 SH AH0 N' },
  'profound|adjective': { 'P R OW0 F AW1 N D': 'P R AH0 F AW1 N D' },
  'recession|noun': { 'R IY2 S EH1 SH AH0 N': 'R IH0 S EH1 SH AH0 N' },
  'tuition|noun': { 'T Y UW0 IH1 SH AH0 N': 'T UW0 IH1 SH AH0 N' },
  'vaccine|noun': { 'V AE2 K S IY1 N': 'V AE0 K S IY1 N' },
  'accessibility|noun': { 'AE2 K S EH0 S AH0 B IH1 L IH0 T IY0': 'AH0 K S EH2 S AH0 B IH1 L AH0 T IY0' },
  'deterrent|noun': { 'D IH0 T ER1 R AH0 N T': 'D IH0 T ER1 AH0 N T' },
  'exaggerate|verb': { 'IH0 G Z AE1 JH ER0 EY2 T': 'IH0 G Z AE1 JH AH0 R EY2 T' },
  'industrialization|noun': { 'IH2 N D AH2 S T R IY0 AH0 L IH0 Z EY1 SH AH0 N': 'IH0 N D AH2 S T R IY0 AH0 L IH0 Z EY1 SH AH0 N' },
  'insignificant|adjective': { 'IH2 N S IH0 G N Y IH1 F IH0 K AH0 N T': 'IH2 N S IH0 G N IH1 F IH0 K AH0 N T' },
  'misconception|noun': { 'M IH0 S K AH0 N S EH1 P SH AH0 N': 'M IH2 S K AH0 N S EH1 P SH AH0 N' },
  'multinational|adjective': {
    'M AH2 L T AY2 N AE1 SH AH0 N AH0 L': 'M AH2 L T AY0 N AE1 SH AH0 N AH0 L',
    'M AH2 L T IY2 N AE1 SH AH0 N AH0 L': 'M AH2 L T IY0 N AE1 SH AH0 N AH0 L',
  },
  'multinational|noun': {
    'M AH2 L T AY2 N AE1 SH AH0 N AH0 L': 'M AH2 L T AY0 N AE1 SH AH0 N AH0 L',
    'M AH2 L T IY2 N AE1 SH AH0 N AH0 L': 'M AH2 L T IY0 N AE1 SH AH0 N AH0 L',
  },
  'overcrowded|adjective': { 'OW1 V ER0 K R AW2 D IH0 D': 'OW2 V ER0 K R AW1 D IH0 D' },
  'overlap|verb': { 'OW1 V ER0 L AE2 P': 'OW2 V ER0 L AE1 P' },
  'prestigious|adjective': { 'P ER0 S T IY1 JH AH0 S': 'P R EH0 S T IY1 JH AH0 S' },
  'relocate|verb': { 'R IY2 L OW1 K EY0 T': 'R IY0 L OW1 K EY0 T' },
  'unprecedented|adjective': { 'AH0 N P R EH1 S IH0 D EH2 N T IH0 D': 'AH2 N P R EH1 S IH0 D EH2 N T IH0 D' },
  'vaccination|noun': { 'V AE0 K S AH0 N EY1 SH AH0 N': 'V AE2 K S AH0 N EY1 SH AH0 N' },
  'accelerate|verb': { 'AE0 K S EH1 L ER0 EY2 T': 'AE0 K S EH1 L AH0 R EY2 T' },
  'acceleration|noun': { 'AE2 K S EH2 L ER0 EY1 SH AH0 N': 'AH0 K S EH2 L AH0 R EY1 SH AH0 N' },
  'algorithm|noun': { 'AE1 L G ER0 IH2 DH AH0 M': 'AE1 L G AH0 R IH2 DH AH0 M' },
  'consumerism|noun': { 'K AH0 N S UW1 M ER0 IH2 Z AH0 M': 'K AH0 N S UW1 M AH0 R IH2 Z AH0 M' },
  'counterproductive|adjective': { 'K AW1 N T ER0 P R AH0 D AH2 K T IH0 V': 'K AW2 N T ER0 P R AH0 D AH1 K T IH0 V' },
  'curriculum|noun': { 'K ER0 IH1 K Y AH0 L AH0 M': 'K AH0 R IH1 K Y AH0 L AH0 M' },
  'deforestation|noun': { 'D IH0 F AO2 R IH0 S T EY1 SH AH0 N': 'D IY2 F AO2 R IH0 S T EY1 SH AH0 N' },
  'differentiate|verb': {
    'D IH2 F ER0 EH1 N SH IY0 EY2 T': 'D IH2 F AH0 R EH1 N SH IY0 EY2 T',
    'D IH2 F ER0 EH1 N CH IY0 EY2 T': 'D IH2 F AH0 R EH1 N CH IY0 EY2 T',
  },
  'evaporate|verb': { 'IH0 V AE1 P ER0 EY2 T': 'IH0 V AE1 P AH0 R EY2 T' },
  'exploration|noun': { 'EH2 K S P L ER0 EY1 SH AH0 N': 'EH2 K S P L AH0 R EY1 SH AH0 N' },
  'extracurricular|adjective': { 'EH2 K S T R AH0 K ER0 IH1 K Y AH0 L ER0': 'EH2 K S T R AH0 K AH0 R IH1 K Y AH0 L ER0' },
  'full-time|adjective': { 'F UH1 L T AY2 M': 'F UH2 L T AY1 M' },
  'full-time|adverb': { 'F UH1 L T AY2 M': 'F UH2 L T AY1 M' },
  'harassment|noun': { 'HH ER0 AE1 S M AH0 N T': 'HH AH0 R AE1 S M AH0 N T' },
  'marine|adjective': { 'M ER0 IY1 N': 'M AH0 R IY1 N' },
  'outweigh|verb': { 'AW1 T W EY2': 'AW2 T W EY1' },
  'racism|noun': { 'R EY1 S IH2 Z AH0 M': 'R EY1 S IH0 Z AH0 M' },
  'revision|noun': { 'R IY0 V IH1 ZH AH0 N': 'R IH0 V IH1 ZH AH0 N' },
  'spiritual|adjective': { 'S P IH1 R IH0 CH UW2 AH0 L': 'S P IH1 R IH0 CH UW0 AH0 L' },
  'terrain|noun': { 'T ER0 EY1 N': 'T AH0 R EY1 N' },
  'theoretical|adjective': { 'TH IY2 ER0 EH1 T IH0 K AH0 L': 'TH IY2 AH0 R EH1 T IH0 K AH0 L' },
  'undoubtedly|adverb': { 'AH0 N D AW1 T IH0 D L IY0': 'AH2 N D AW1 T IH0 D L IY0' },
  'unemployed|adjective': { 'AH2 N EH0 M P L OY1 D': 'AH2 N IH0 M P L OY1 D' },
  'unstable|adjective': { 'AH0 N S T EY1 B AH0 L': 'AH2 N S T EY1 B AH0 L' },
  'vegetarian|adjective': { 'V EH2 JH AH0 T EH1 R IY2 AH0 N': 'V EH2 JH AH0 T EH1 R IY0 AH0 N' },
  'vegetarian|noun': { 'V EH2 JH AH0 T EH1 R IY2 AH0 N': 'V EH2 JH AH0 T EH1 R IY0 AH0 N' },
  'alcoholism|noun': { 'AE1 L K AH0 HH AO2 L IH2 Z AH0 M': 'AE1 L K AH0 HH AO0 L IH2 Z AH0 M' },
  'biotechnology|noun': { 'B AY2 OW0 T EH2 K N AA1 L AH0 JH IY0': 'B AY2 OW0 T EH0 K N AA1 L AH0 JH IY0' },
  'coexist|verb': { 'K OW2 AH0 G Z IH1 S T': 'K OW2 IH0 G Z IH1 S T' },
  'differentiation|noun': {
    'D IH0 F ER0 EH2 N SH IY0 EY1 SH AH0 N': 'D IH2 F AH0 R EH2 N SH IY0 EY1 SH AH0 N',
    'D IH2 F ER0 EH2 N CH IY0 EY1 SH AH0 N': 'D IH2 F AH0 R EH2 N CH IY0 EY1 SH AH0 N',
  },
  'diploma|noun': { 'D IH0 P L OW1 M AA0': 'D IH0 P L OW1 M AH0' },
  'directive|noun': { 'D ER0 EH1 K T IH0 V': 'D AH0 R EH1 K T IH0 V' },
  'humanitarian|adjective': {
    'HH Y UW2 M AE2 N AH0 T EH1 R IY0 AH0 N': 'HH Y UW0 M AE2 N AH0 T EH1 R IY0 AH0 N',
    'Y UW2 M AE2 N AH0 T EH1 R IY0 AH0 N': 'Y UW0 M AE2 N AH0 T EH1 R IY0 AH0 N',
  },
  'itinerary|noun': { 'AY0 T IH1 N ER0 EH2 R IY0': 'AY0 T IH1 N AH0 R EH2 R IY0' },
  'memorize|verb': { 'M EH1 M ER0 AY2 Z': 'M EH1 M AH0 R AY2 Z' },
  'misunderstanding|noun': { 'M IH2 S AH0 N D ER0 S T AE1 N D IH0 NG': 'M IH2 S AH2 N D ER0 S T AE1 N D IH0 NG' },
  'modernization|noun': { 'M AA2 D ER0 N AY0 Z EY1 SH AH0': 'M AA2 D ER0 N AY0 Z EY1 SH AH0 N' },
  'morality|noun': { 'M ER0 AE1 L AH0 T IY0': 'M AH0 R AE1 L AH0 T IY0' },
  'nostalgia|noun': { 'N AO0 S T AE1 L JH AH0': 'N AA0 S T AE1 L JH AH0' },
  'parental|adjective': { 'P ER0 EH1 N T AH0 L': 'P AH0 R EH1 N T AH0 L' },
  'picturesque|adjective': { 'P IH1 K CH ER0 AH0 S K': 'P IH2 K CH AH0 R EH1 S K' },
  'dementia|noun': { 'D IH0 M EH1 N SH IY0 AH0': 'D IH0 M EH1 N SH AH0' },
  'ideally|adverb': { 'AY0 D IY1 L IY0': 'AY0 D IY1 AH0 L IY0' },
  'rainforest|noun': { 'R AY1 N F AO2 R AH0 S T': 'R EY1 N F AO2 R AH0 S T' },
  'sightseeing|noun': { 'S AY1 T S IY1 IH0 NG': 'S AY1 T S IY2 IH0 NG' },
  'outsourcing|noun': { 'AW2 T S AO1 R S IH0 NG': 'AW1 T S AO2 R S IH0 NG' },
  'overwork|noun': { 'OW2 V ER0 W ER1 K': 'OW1 V ER0 W ER2 K' },
  'plagiarism|noun': { 'P L EY1 JH ER0 IH2 Z AH0 M': 'P L EY1 JH AH0 R IH2 Z AH0 M' },
  'rebound|noun': { 'R IY0 B AW1 N D': 'R IY1 B AW2 N D' },
  'robotics|noun': { 'R OW2 B AA1 T IH0 K S': 'R OW0 B AA1 T IH0 K S' },
  'staggering|adjective': { 'S T AE1 G ER0 IH2 NG': 'S T AE1 G AH0 R IH0 NG' },
  'transplant|noun': { 'T R AE0 N S P L AE1 N T': 'T R AE1 N S P L AE2 N T' },
  'unrest|noun': { 'AH0 N R EH1 S T': 'AH2 N R EH1 S T' },
  'variability|noun': { 'V EH0 R IY0 AH0 B IH1 L IH0 T IY0': 'V EH2 R IY0 AH0 B IH1 L IH0 T IY0' },
  'proceeds|noun': { 'P R OW0 S IY1 D Z': 'P R OW1 S IY2 D Z' },
  'inventory|noun': { 'IH2 N V AH0 N T AO1 R IY0': 'IH1 N V AH0 N T AO2 R IY0' },
  'overcharge|verb': { 'OW1 V ER0 CH AA2 R JH': 'OW2 V ER0 CH AA1 R JH' },
  'lightweight|adjective': { 'L AY1 T W EY1 T': 'L AY1 T W EY2 T' },
  'outdated|adjective': { 'AW1 T D EY2 T IH0 D': 'AW2 T D EY1 T IH0 D' },
  'unload|verb': { 'AH0 N L OW1 D': 'AH2 N L OW1 D' },
  'unattended|adjective': { 'AH0 N AH0 T EH1 N D IH0 D': 'AH2 N AH0 T EH1 N D IH0 D' },
  'discontinue|verb': { 'D IH0 S K AH0 N T IH1 N Y UW0': 'D IH2 S K AH0 N T IH1 N Y UW0' },
  'termination|noun': { 'T ER0 M AH0 N EY1 SH AH0 N': 'T ER2 M AH0 N EY1 SH AH0 N' },
  'crosswalk|noun': { 'K R AA1 S W AA2 K': 'K R AO1 S W AO2 K' },
  'familiarize|verb': { 'F AH0 M IH1 L Y ER0 AY2 Z': 'F AH0 M IH1 L Y AH0 R AY2 Z' },
  'unnecessary|adjective': { 'AH0 N N EH1 S AH0 S EH2 R IY0': 'AH2 N N EH1 S AH0 S EH2 R IY0' },
  'overhead|adjective': { 'OW1 V ER0 HH EH1 D': 'OW1 V ER0 HH EH2 D' },
  'overhead|noun': { 'OW1 V ER0 HH EH1 D': 'OW1 V ER0 HH EH2 D' },
  'enjoyable|adjective': { 'EH2 N JH OY1 AH0 B AH0 L': 'IH0 N JH OY1 AH0 B AH0 L' },
  'violation|noun': { 'V AY0 AH0 L EY1 SH AH0 N': 'V AY2 AH0 L EY1 SH AH0 N' },
  'coworker|noun': { 'K OW1 W ER1 K ER0': 'K OW1 W ER2 K ER0' },
  'proficient|adjective': { 'P R AA0 F IH1 SH AH0 N T': 'P R AH0 F IH1 SH AH0 N T' },
  'surrounding|adjective': { 'S ER0 AW1 N D IH0 NG': 'S AH0 R AW1 N D IH0 NG' },
  'electrician|noun': { 'IH0 L EH0 K T R IH1 SH AH0 N': 'IH0 L EH2 K T R IH1 SH AH0 N' },
  'asset|noun': { 'AE1 S EH2 T': 'AE1 S EH0 T' },
  'coupon|noun': { 'K UW1 P AO2 N': 'K UW1 P AA0 N' },
  'memo|noun': { 'M EH1 M OW2': 'M EH1 M OW0' },
  'undermine|verb': { 'AH1 N D ER0 M AY2 N': 'AH2 N D ER0 M AY1 N' },
  'unite|verb': { 'Y UW1 N AY2 T': 'Y UW0 N AY1 T' },
};
// Compounds whose parts the syllable rule cuts in the wrong place.
const IPA_BOUNDARY_FIXES: Record<string, string> = {
  '/ˈwɜːrˌkloʊd/': '/ˈwɜːrkˌloʊd/', '/ˈɑːrˌtwɜːrk/': '/ˈɑːrtˌwɜːrk/', '/ˌaʊˈtweɪ/': '/ˌaʊtˈweɪ/',
  '/ˌmɪˌsʌndərˈstændɪŋ/': '/ˌmɪsˌʌndərˈstændɪŋ/',
  '/ˈlaɪˌtweɪt/': '/ˈlaɪtˌweɪt/', '/ˈkrɔːˌswɔːk/': '/ˈkrɔːsˌwɔːk/', '/ˈtʃeˌkʌp/': '/ˈtʃekˌʌp/', '/ˈhænˌdaʊt/': '/ˈhændˌaʊt/', '/ˈpruːˌfriːd/': '/ˈpruːfˌriːd/',
  '/ˈfoʊˌklɔːr/': '/ˈfoʊkˌlɔːr/', '/ˈdrɑːˌpaʊt/': '/ˈdrɑːpˌaʊt/',
};
const CMUDICT_EXTRA_IPA: Record<string, string[]> = {
  'row|noun': ['/ɹaʊ/'],
  // Compounds CMUdict has only as parts.
  'cybercrime|noun': ['/ˈsaɪbərˌkraɪm/'],
  'cybersecurity|noun': ['/ˌsaɪbərsɪˈkjʊrəti/'],
  'ecotourism|noun': ['/ˈiːkoʊˌtʊrɪzəm/'],
  'postgraduate|noun': ['/ˌpoʊstˈɡrædʒəwət/'],
  'postgraduate|adjective': ['/ˌpoʊstˈɡrædʒəwət/'],
  'self-employed|adjective': ['/ˌselfɪmˈplɔɪd/'],
  'well-balanced|adjective': ['/ˌwelˈbælənst/'],
  'check-in|noun': ['/ˈtʃekˌɪn/'],
  'carry-on|adjective': ['/ˈkæriˌɑːn/'],
  'user-friendly|adjective': ['/ˌjuːzərˈfrendli/'],
  // CMUdict spells these without accents, and has only the verb for resume.
  'résumé|noun': ['/ˈrezəˌmeɪ/'],
  'entrée|noun': ['/ˈɑːnˌtreɪ/'],
};
const fixedCmudict = (key: string, arpabets: string[]) => arpabets.map((a) => CMUDICT_FIXES[key]?.[a] ?? a);
// Determiner-only, but its main use ("I have no time") is A1 and has no other entry to live in.
const TAUGHT_DETERMINERS = ['no'];
const VERB_PREFIXES = ['mis', 'out', 'over', 'under', 'with', 'fore', 'up', 're', 'un'];

/** A prefixed verb outside NGSL takes its base's irregular forms (mislead: misled, repay: repaid). */
export function prefixedFamily(lemma: string, families: Map<string, string[]>): string[] | undefined {
  for (const prefix of VERB_PREFIXES) {
    const base = lemma.slice(prefix.length);
    const family = lemma.startsWith(prefix) && base.length >= 3 ? families.get(base) : undefined;
    if (family) return family.map((f) => prefix + f);
  }
  return undefined;
}
const levelIndex = (level: CefrLevel) => CEFR_LEVELS.indexOf(level);
const lower = (a: CefrLevel, b: CefrLevel | undefined) => (b && levelIndex(b) <= levelIndex(a) ? b : a);

export function buildLexicon(): Lexicon {
  const cefrj = parseProfile(sourcePath('cefrj')).map((r) => ({ ...r, source: 'cefrj' as const }));
  const ovp = parseProfile(sourcePath('ovp')).map((r) => ({ ...r, source: 'ovp' as const }));
  const listed = WORD_LISTS.flatMap(readWordList).filter((w) => w.aiLevels).flatMap((w) =>
    [...w.levels].map(([pos, cefr]) => ({ lemma: w.lemma, variants: [w.lemma], sourcePos: pos, pos, cefr, source: 'ai' as const })));
  const ranks = parseListRanks(sourcePath('ngsl-stats'));
  const bslRanks = parseListRanks(sourcePath('bsl-stats'));
  const nawlRanks = parseListRanks(sourcePath('nawl-stats'));
  const ngslForms = parseNgslForms(sourcePath('ngsl-forms'));
  for (const [lemma, fix] of Object.entries(NGSL_FORM_FIXES)) {
    const forms = (ngslForms.get(lemma) ?? [lemma]).filter((f) => !fix.remove?.includes(f));
    ngslForms.set(lemma, [...new Set([...forms, ...(fix.add ?? [])])]);
  }
  const cmu = parseCmudict(sourcePath('cmudict'));
  const britfone = parseBritfone(sourcePath('britfone'));

  // The app has no determiner: a determiner joins the pronoun entry when the word is also a pronoun (more, this, some),
  // as learner dictionaries list them together. Other determiner-only words (the, a, every, my) are not taught.
  const pronounLemmas = new Set([...TAUGHT_DETERMINERS, ...[...cefrj, ...ovp].filter((r) => r.pos === PART_OF_SPEECH.PRONOUN).map((r) => r.lemma)]);
  const profile = [...cefrj, ...ovp, ...listed].map((r) => (r.sourcePos === DETERMINER && pronounLemmas.has(r.lemma) ? { ...r, pos: PART_OF_SPEECH.PRONOUN } : r));

  // CEFR-J wins over Octanove, and both over a word list; within one source the lowest level wins.
  const rows = new Map<string, ProfileRow & { source: 'cefrj' | 'ovp' | 'ai' }>();
  for (const row of profile) {
    if (!row.pos) continue;
    const key = entryKey(row.lemma, row.pos);
    const seen = rows.get(key);
    if (!seen || (seen.source === row.source && levelIndex(row.cefr) < levelIndex(seen.cefr))) rows.set(key, row);
  }

  const levelOfForm: Record<string, CefrLevel> = {};
  const note = (form: string, level: CefrLevel) => { levelOfForm[form] = lower(level, levelOfForm[form]); };
  for (const row of [...cefrj, ...ovp, ...listed]) {
    for (const variant of row.variants) {
      const forms = ngslForms.get(variant) ?? (row.pos ? regularForms(variant, row.pos) : [variant]);
      for (const form of forms) note(form, row.cefr);
    }
  }

  const lemmas = new Set([...rows.values()].map((r) => r.lemma));
  const { senses, synsets } = parseWordnet(extractedDir('oewn'), extractedDir('oewn-index'), lemmas);
  const counts = parseSenseCounts(join(extractedDir('pwn'), 'dict', 'index.sense'), lemmas);

  const entries: LexiconEntry[] = [...rows.values()].map((row) => {
    const key = entryKey(row.lemma, row.pos!);
    const wordSenses = (senses.get(key) ?? [])
      .sort((a, b) => a.order - b.order)
      .slice(0, MAX_SENSES)
      .flatMap((s) => {
        const synset = synsets.get(s.synset);
        return synset ? [{ key: s.key, gloss: synset.gloss, lexname: synset.lexname, homograph: s.homograph, pronunciations: s.pronunciations, count: counts.get(s.key) ?? 0 }] : [];
      });
    return {
      key,
      lemma: row.lemma,
      pos: row.pos!,
      cefr: row.cefr,
      cefrSource: row.source,
      ngslRank: ranks.get(row.lemma) ?? null,
      bslRank: bslRanks.get(row.lemma) ?? null,
      nawlRank: nawlRanks.get(row.lemma) ?? null,
      forms: posForms(row.lemma, row.pos!, ngslForms.get(row.lemma) ?? (row.pos === PART_OF_SPEECH.VERB ? prefixedFamily(row.lemma, ngslForms) : undefined)),
      senses: wordSenses,
      ipaUs: [...cmudictIpa(fixedCmudict(key, cmu.get(row.lemma) ?? [])).map((ipa) => IPA_BOUNDARY_FIXES[ipa] ?? ipa), ...(CMUDICT_EXTRA_IPA[key] ?? [])],
      ipaUk: britfone.get(row.lemma) ?? [],
      confusables: { homophones: [], spelling: [] },
    };
  });
  // A pronoun's -s form can be a pronoun of its own (it: its); that one is taught under its own entry.
  const pronouns = new Set(entries.filter((e) => e.pos === PART_OF_SPEECH.PRONOUN).map((e) => e.lemma));
  for (const e of entries) if (e.pos === PART_OF_SPEECH.PRONOUN) e.forms = e.forms.filter((f) => f === e.lemma || !pronouns.has(f));
  addConfusables(entries, cmu);

  const withLevel = new Set(entries.map((e) => e.lemma));
  return {
    builtAt: new Date().toISOString(),
    entries: entries.sort((a, b) => a.key.localeCompare(b.key)),
    levelOfForm,
    ngslWithoutLevel: [...ranks.keys()].filter((lemma) => !withLevel.has(lemma)),
  };
}

/** Same CMUdict phones (stress ignored), or one edit apart in spelling: inputs for meaning_clash and surgery later. */
function addConfusables(entries: LexiconEntry[], cmu: Map<string, string[]>) {
  const lemmas = [...new Set(entries.map((e) => e.lemma))];
  const bySound = new Map<string, Set<string>>();
  for (const lemma of lemmas) {
    for (const phones of cmu.get(lemma) ?? []) {
      const sound = phones.replace(/\d/g, '');
      bySound.set(sound, (bySound.get(sound) ?? new Set()).add(lemma));
    }
  }
  const byDeletion = new Map<string, Set<string>>();
  for (const lemma of lemmas.filter((l) => l.length >= 4 && !l.includes(' '))) {
    for (let i = -1; i < lemma.length; i += 1) {
      const variant = i < 0 ? lemma : lemma.slice(0, i) + lemma.slice(i + 1);
      byDeletion.set(variant, (byDeletion.get(variant) ?? new Set()).add(lemma));
    }
  }
  for (const entry of entries) {
    const homophones = new Set<string>();
    for (const phones of cmu.get(entry.lemma) ?? []) for (const other of bySound.get(phones.replace(/\d/g, '')) ?? []) homophones.add(other);
    homophones.delete(entry.lemma);

    const spelling = new Set<string>();
    for (let i = -1; i < entry.lemma.length; i += 1) {
      const variant = i < 0 ? entry.lemma : entry.lemma.slice(0, i) + entry.lemma.slice(i + 1);
      for (const other of byDeletion.get(variant) ?? []) if (other !== entry.lemma && isOneEdit(entry.lemma, other)) spelling.add(other);
    }
    entry.confusables = { homophones: [...homophones].sort(), spelling: [...spelling].filter((s) => !homophones.has(s)).sort() };
  }
}

function isOneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  if (a.length === b.length) {
    const diff = [...a].flatMap((c, i) => (c === b[i] ? [] : [i]));
    return diff.length === 1 || (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]);
  }
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  for (let i = 0; i < long.length; i += 1) if (long.slice(0, i) + long.slice(i + 1) === short) return true;
  return false;
}

/** Real spellings in a–z, so a misspelling can be told from a word. Not CMUdict: its surnames and typos ("proffit", "goverment") are natural mistakes. */
function knownSpellings(lexicon: Lexicon): string[] {
  const all = [
    ...parseBritfone(sourcePath('britfone')).keys(), ...parseWordnetLemmas(extractedDir('oewn')),
    ...Object.keys(lexicon.levelOfForm), ...lexicon.entries.flatMap((e) => e.forms),
  ];
  return [...new Set(all.map((w) => w.toLowerCase()).filter((w) => /^[a-z]+$/.test(w)))].sort();
}

export function writeLexicon() {
  const lexicon = buildLexicon();
  mkdirSync(dirname(LEXICON_FILE), { recursive: true });
  writeFileSync(LEXICON_FILE, JSON.stringify(lexicon));
  writeFileSync(SPELLINGS_FILE, JSON.stringify(knownSpellings(lexicon)));
  const withSenses = lexicon.entries.filter((e) => e.senses.length > 0).length;
  const withIpa = lexicon.entries.filter((e) => e.ipaUs.length > 0).length;
  const withCounts = lexicon.entries.filter((e) => e.senses.some((s) => s.count > 0)).length;
  console.log(`lexicon: ${lexicon.entries.length} entries, ${withSenses} with WordNet senses, ${withCounts} with SemCor counts, ${withIpa} with US IPA, ${lexicon.ngslWithoutLevel.length} NGSL lemmas without level`);
}
