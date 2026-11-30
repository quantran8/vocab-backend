import { VALIDITY } from '../../../common/constants/domain';
import { ApiError } from '../../../common/http/api-error';
import { AppConfig } from '../../../config/app-config';
import { POLICY } from '../../../config/policy';
import { AzureRestSpeechProvider } from './speech.provider';

const REQUEST = { audio: Buffer.from('wav'), contentType: 'audio/wav', referenceText: 'clarify', locale: 'en-US' };
const configured = { azureSpeechKey: 'key', azureSpeechRegion: 'southeastasia' } as AppConfig;
const respond = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

describe('AzureRestSpeechProvider', () => {
  const provider = new AzureRestSpeechProvider(configured);
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  const expectUnavailable = (run: Promise<unknown>) =>
    expect(run).rejects.toMatchObject({ code: 'SPEECH_PROVIDER_UNAVAILABLE', retryable: true });

  it('sends the reference text in the assessment header and reads the score', async () => {
    fetchMock.mockResolvedValue(respond(200, { RecognitionStatus: 'Success', NBest: [{ PronunciationAssessment: { AccuracyScore: 87.5 } }] }));
    const result = await provider.assess(REQUEST);
    expect(result).toMatchObject({ validity: VALIDITY.VALID, accuracyScore: 87.5 });

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('southeastasia.stt.speech.microsoft.com');
    expect(String(url)).toContain('language=en-US');
    const headers = init!.headers as Record<string, string>;
    expect(headers['Ocp-Apim-Subscription-Key']).toBe('key');
    const assessment = JSON.parse(Buffer.from(headers['Pronunciation-Assessment'], 'base64').toString());
    expect(assessment).toMatchObject({ ReferenceText: 'clarify', Granularity: 'Phoneme', PhonemeAlphabet: 'IPA' });
  });

  it('reads the syllables in reading order, across words', async () => {
    const syllable = (Grapheme: string, Syllable: string, AccuracyScore: number) => ({ Grapheme, Syllable, PronunciationAssessment: { AccuracyScore } });
    fetchMock.mockResolvedValue(respond(200, {
      RecognitionStatus: 0,
      NBest: [{
        PronunciationAssessment: { AccuracyScore: 64 },
        Words: [{ Syllables: [syllable('look', 'lʊk', 90)] }, { Syllables: [syllable('af', 'æf', 84), { Grapheme: 'ter', Syllable: 'tər', AccuracyScore: 42 }] }],
      }],
    }));
    expect(await provider.assess(REQUEST)).toMatchObject({
      validity: VALIDITY.VALID,
      accuracyScore: 64,
      syllables: [{ text: 'look', ipa: 'lʊk', score: 90 }, { text: 'af', ipa: 'æf', score: 84 }, { text: 'ter', ipa: 'tər', score: 42 }],
    });
  });

  it('drops every syllable when one has no letters, so the word is never half coloured', async () => {
    fetchMock.mockResolvedValue(respond(200, {
      RecognitionStatus: 'Success',
      NBest: [{ AccuracyScore: 80, Words: [{ Syllables: [{ Grapheme: 'cla', Syllable: 'klæ', AccuracyScore: 80 }, { Syllable: 'rɪ', AccuracyScore: 80 }] }] }],
    }));
    expect((await provider.assess(REQUEST)).syllables).toEqual([]);
  });

  it('accepts the flat NBest score shape', async () => {
    fetchMock.mockResolvedValue(respond(200, { RecognitionStatus: 'Success', NBest: [{ AccuracyScore: 70 }] }));
    expect((await provider.assess(REQUEST)).accuracyScore).toBe(70);
  });

  it.each([
    ['no speech', respond(200, { RecognitionStatus: 'NoMatch' })],
    ['no score', respond(200, { RecognitionStatus: 'Success', NBest: [{}] })],
    ['rejected audio', respond(400)],
  ])('treats %s as invalid, never failed', async (_, response) => {
    fetchMock.mockResolvedValue(response);
    expect(await provider.assess(REQUEST)).toMatchObject({ validity: VALIDITY.INVALID, accuracyScore: null });
  });

  it('C61 maps outages and timeouts to a retryable error', async () => {
    fetchMock.mockResolvedValue(respond(503));
    await expectUnavailable(provider.assess(REQUEST));
    fetchMock.mockRejectedValue(new Error('timeout'));
    await expectUnavailable(provider.assess(REQUEST));
  });

  it.each([401, 403, 429])('maps a %s refusal to a retryable error, not invalid audio', async (status) => {
    fetchMock.mockResolvedValue(respond(status));
    await expectUnavailable(provider.assess(REQUEST));
  });

  it('is unavailable without credentials, and never calls out', async () => {
    const unconfigured = new AzureRestSpeechProvider({} as AppConfig);
    await expect(unconfigured.assess(REQUEST)).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('AzureRestSpeechProvider hybrid F0/S0', () => {
  const hybrid = {
    azureSpeechFreeKey: 'free-key', azureSpeechFreeRegion: 'eastus', azureSpeechKey: 'paid-key', azureSpeechRegion: 'southeastasia',
    azureSpeechFreeMaxWaitMs: 50,
  } as AppConfig;
  const fetchMock = vi.fn<typeof fetch>();
  const scored = () => respond(200, { RecognitionStatus: 'Success', NBest: [{ AccuracyScore: 90 }] });
  const keysUsed = () => fetchMock.mock.calls.map(([, init]) => (init!.headers as Record<string, string>)['Ocp-Apim-Subscription-Key']);

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('scores on F0 while it is free', async () => {
    fetchMock.mockImplementation(async () => scored());
    const result = await new AzureRestSpeechProvider(hybrid).assess(REQUEST);
    expect(result.meta).toMatchObject({ tier: 'free' });
    expect(keysUsed()).toEqual(['free-key']);
  });

  it('sends a take to S0 when F0 stays busy past the wait', async () => {
    const provider = new AzureRestSpeechProvider(hybrid);
    let finishFree!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { finishFree = resolve; }));
    fetchMock.mockImplementation(async () => scored());
    const first = provider.assess(REQUEST);
    const second = await provider.assess(REQUEST);
    expect(second.meta).toMatchObject({ tier: 'standard' });
    finishFree(scored());
    expect((await first).meta).toMatchObject({ tier: 'free' });
    expect(keysUsed()).toEqual(['free-key', 'paid-key']);
  });

  it('waits for F0 when it frees up within the wait', async () => {
    const provider = new AzureRestSpeechProvider({ ...hybrid, azureSpeechFreeMaxWaitMs: 1_000 } as AppConfig);
    let finishFree!: (r: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { finishFree = resolve; }));
    fetchMock.mockImplementation(async () => scored());
    const first = provider.assess(REQUEST);
    const second = provider.assess(REQUEST);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    finishFree(scored());
    await first;
    expect((await second).meta).toMatchObject({ tier: 'free' });
    expect(keysUsed()).toEqual(['free-key', 'free-key']);
  });

  it('falls back to S0 when F0 refuses, then skips F0 until the cooldown ends', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const provider = new AzureRestSpeechProvider(hybrid);
    fetchMock.mockResolvedValueOnce(respond(429));
    fetchMock.mockImplementation(async () => scored());
    expect((await provider.assess(REQUEST)).meta).toMatchObject({ tier: 'standard' });
    expect((await provider.assess(REQUEST)).meta).toMatchObject({ tier: 'standard' });
    vi.advanceTimersByTime(POLICY.speech.freeTier.throttledCooldownMs);
    expect((await provider.assess(REQUEST)).meta).toMatchObject({ tier: 'free' });
    expect(keysUsed()).toEqual(['free-key', 'paid-key', 'paid-key', 'free-key']);
  });

  it('keeps invalid audio from F0 as invalid, without trying S0', async () => {
    fetchMock.mockResolvedValue(respond(400));
    expect(await new AzureRestSpeechProvider(hybrid).assess(REQUEST)).toMatchObject({ validity: VALIDITY.INVALID });
    expect(keysUsed()).toEqual(['free-key']);
  });

  it('reads where Azure heard the speech end', async () => {
    fetchMock.mockResolvedValue(respond(200, { RecognitionStatus: 'Success', Offset: 5_000_000, Duration: 15_000_000, NBest: [{ AccuracyScore: 90 }] }));
    expect((await new AzureRestSpeechProvider(hybrid).assess(REQUEST)).audioMs).toBe(2_000);
  });
});
