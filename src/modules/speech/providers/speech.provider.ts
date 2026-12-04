import { Injectable } from '@nestjs/common';
import { SPEECH_TIER, SpeechTier, VALIDITY, Validity } from '../../../common/constants/domain';
import { ApiError } from '../../../common/http/api-error';
import { AppConfig } from '../../../config/app-config';
import { POLICY } from '../../../config/policy';
import { Semaphore } from './semaphore';

export interface SpeechRequest {
  audio: Buffer;
  contentType: string;
  referenceText: string;
  locale: string;
}

/** One syllable as Azure heard it: its letters in the word, its IPA and its score. */
export interface SpeechSyllable {
  text: string;
  ipa: string;
  score: number;
}

export interface SpeechResult {
  validity: Validity;
  accuracyScore: number | null;
  // Empty when Azure gives no letters per syllable (only en-US does).
  syllables?: SpeechSyllable[];
  /** Where Azure heard the speech end; the fallback length when the audio is not a readable WAV. */
  audioMs?: number;
  meta: Record<string, unknown>;
}

export abstract class SpeechProvider {
  abstract assess(request: SpeechRequest): Promise<SpeechResult>;
}

const REQUEST_TIMEOUT_MS = 10_000;
// The REST API sends 'Success'; some Azure surfaces send the enum's number, 0.
const RECOGNITION_SUCCESS: readonly unknown[] = ['Success', 0];
const CLIENT_ERROR_MIN = 400;
const SERVER_ERROR_MIN = 500;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_TOO_MANY_REQUESTS = 429;
// Key, quota and throttling refusals say nothing about the audio, so they are never `invalid`.
const REFUSED_STATUSES: readonly number[] = [HTTP_UNAUTHORIZED, HTTP_FORBIDDEN, HTTP_TOO_MANY_REQUESTS];
const TICKS_PER_MS = 10_000;
// Azure F0 serves one request at a time.
const F0_CONCURRENCY = 1;

// Scores come nested in PronunciationAssessment or flat on the item, depending on the API version.
interface AzureScored {
  AccuracyScore?: number;
  PronunciationAssessment?: { AccuracyScore?: number };
}

interface AzureSyllable extends AzureScored {
  Syllable?: string;
  Grapheme?: string;
}

interface AzureResponse {
  RecognitionStatus?: string | number;
  Offset?: number;
  Duration?: number;
  NBest?: (AzureScored & { Words?: (AzureScored & { Syllables?: AzureSyllable[] })[] })[];
}

const scoreOf = (item: AzureScored) => item.PronunciationAssessment?.AccuracyScore ?? item.AccuracyScore;

/** All-or-nothing: a partial list would colour only part of the word. */
function readSyllables(words: { Syllables?: AzureSyllable[] }[] = []): SpeechSyllable[] {
  const syllables: SpeechSyllable[] = [];
  for (const syllable of words.flatMap((w) => w.Syllables ?? [])) {
    const score = scoreOf(syllable);
    if (!syllable.Grapheme || score === undefined) return [];
    syllables.push({ text: syllable.Grapheme, ipa: syllable.Syllable ?? '', score });
  }
  return syllables;
}

interface AzureEndpoint {
  tier: SpeechTier;
  key: string;
  region: string;
}

class AzureUnavailable extends ApiError {
  constructor(message: string, readonly httpStatus?: number) {
    super('SPEECH_PROVIDER_UNAVAILABLE', message);
  }
}

const endpoint = (tier: SpeechTier, key?: string, region?: string): AzureEndpoint | null => (key && region ? { tier, key, region } : null);

function freeCooldownMs(httpStatus?: number) {
  const { throttledCooldownMs, deniedCooldownMs, failedCooldownMs } = POLICY.speech.freeTier;
  if (httpStatus === HTTP_TOO_MANY_REQUESTS) return throttledCooldownMs;
  if (httpStatus === HTTP_UNAUTHORIZED || httpStatus === HTTP_FORBIDDEN) return deniedCooldownMs;
  return failedCooldownMs;
}

/** F0 first while it has a free slot, S0 otherwise. Hybrid routing: docs/DECISIONS.md (Premium speech). */
@Injectable()
export class AzureRestSpeechProvider extends SpeechProvider {
  private readonly free: AzureEndpoint | null;
  private readonly standard: AzureEndpoint | null;
  private readonly freeSlots: Semaphore;
  private freeBlockedUntil = 0;

  constructor(private readonly config: AppConfig) {
    super();
    this.free = endpoint(SPEECH_TIER.FREE, config.azureSpeechFreeKey, config.azureSpeechFreeRegion);
    this.standard = endpoint(SPEECH_TIER.STANDARD, config.azureSpeechKey, config.azureSpeechRegion);
    this.freeSlots = new Semaphore(F0_CONCURRENCY);
  }

  async assess(request: SpeechRequest): Promise<SpeechResult> {
    const { free, standard } = this;
    if (!free || !standard) {
      const only = free ?? standard;
      if (!only) throw new ApiError('SPEECH_PROVIDER_UNAVAILABLE', 'Azure Speech is not configured');
      return this.send(only, request, REQUEST_TIMEOUT_MS);
    }
    if (Date.now() >= this.freeBlockedUntil && (await this.freeSlots.acquire(this.config.azureSpeechFreeMaxWaitMs ?? 0))) {
      try {
        return await this.send(free, request, POLICY.speech.freeTier.timeoutMs);
      } catch (error) {
        if (!(error instanceof AzureUnavailable)) throw error;
        this.freeBlockedUntil = Date.now() + freeCooldownMs(error.httpStatus);
      } finally {
        this.freeSlots.release();
      }
    }
    return this.send(standard, request, REQUEST_TIMEOUT_MS);
  }

  private async send({ tier, key, region }: AzureEndpoint, { audio, contentType, referenceText, locale }: SpeechRequest, timeoutMs: number): Promise<SpeechResult> {
    const assessment = { ReferenceText: referenceText, GradingSystem: 'HundredMark', Granularity: 'Phoneme', Dimension: 'Comprehensive', PhonemeAlphabet: 'IPA' };
    const url = `https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=${encodeURIComponent(locale)}&format=detailed`;

    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Content-Type': contentType,
          'Pronunciation-Assessment': Buffer.from(JSON.stringify(assessment)).toString('base64'),
          Accept: 'application/json',
        },
        body: new Uint8Array(audio),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new AzureUnavailable('Azure Speech request failed');
    }

    if (response.status >= SERVER_ERROR_MIN || REFUSED_STATUSES.includes(response.status)) {
      throw new AzureUnavailable('Azure Speech failed', response.status);
    }
    const meta = { provider: 'azure', tier };
    if (response.status >= CLIENT_ERROR_MIN) return invalid(meta, `http${response.status}`);

    const body = (await response.json()) as AzureResponse;
    const audioMs = body.Duration === undefined ? undefined : ((body.Offset ?? 0) + body.Duration) / TICKS_PER_MS;
    if (!RECOGNITION_SUCCESS.includes(body.RecognitionStatus)) return invalid(meta, String(body.RecognitionStatus ?? 'unknown'), audioMs);
    const best = body.NBest?.[0];
    const accuracyScore = best && scoreOf(best);
    if (accuracyScore === undefined) return invalid(meta, 'noScore', audioMs);
    return {
      validity: VALIDITY.VALID,
      accuracyScore,
      syllables: readSyllables(best?.Words),
      audioMs,
      meta: { ...meta, recognitionStatus: body.RecognitionStatus },
    };
  }
}

function invalid(meta: Record<string, unknown>, reason: string, audioMs?: number): SpeechResult {
  return { validity: VALIDITY.INVALID, accuracyScore: null, audioMs, meta: { ...meta, reason } };
}
