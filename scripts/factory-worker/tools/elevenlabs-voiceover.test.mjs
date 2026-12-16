import { describe, expect, it } from 'vitest';
import {
  parsePolicy,
  readScript,
  checkScript,
  buildRequest,
  captionsFromAlignment,
  snapCaptionsToBeats,
  costLine,
} from './elevenlabs-voiceover.mjs';

function baseProfile(overrides = {}) {
  return {
    narration: {
      language: 'en',
      voice_id: 'voice_abc123',
      model_id: 'eleven_multilingual_v2',
      banned_terms: ['japan'],
      forbid_prices: true,
      min_caption_sec: 2.5,
      logo_mode: 'always',
      ...overrides,
    },
  };
}

describe('parsePolicy', () => {
  it('parses a valid profile', () => {
    const p = parsePolicy(baseProfile());
    expect(p).toEqual({
      language: 'en',
      voiceId: 'voice_abc123',
      modelId: 'eleven_multilingual_v2',
      bannedTerms: ['japan'],
      forbidPrices: true,
      minCaptionSec: 2.5,
      logoMode: 'always',
      voiceSettings: null,
    });
  });

  it('keeps allowed voice_settings and rejects unknown keys', () => {
    const ok = parsePolicy(baseProfile({ voice_settings: { stability: 0.4, use_speaker_boost: true } }));
    expect(ok.voiceSettings).toEqual({ stability: 0.4, use_speaker_boost: true });
    expect(() => parsePolicy(baseProfile({ voice_settings: { pitch: 2 } }))).toThrow(/voice_settings/);
    expect(() => parsePolicy(baseProfile({ voice_settings: { stability: 'high' } }))).toThrow(/voice_settings/);
  });

  it('throws when narration is missing', () => {
    expect(() => parsePolicy({})).toThrow('客户配置缺少 narration 段');
  });

  it('throws on a bad voice_id', () => {
    expect(() => parsePolicy(baseProfile({ voice_id: 'bad id!' }))).toThrow(/voice_id/);
  });
});

describe('readScript', () => {
  it('throws on an empty script', () => {
    expect(() => readScript('   \n\n  ')).toThrow('配音稿是空的');
  });

  it('throws when a line is too long', () => {
    const long = 'a'.repeat(65);
    expect(() => readScript(long)).toThrow('第 1 行超过 64 个字符');
  });

  it('returns trimmed non-empty lines', () => {
    expect(readScript('  Hi there. \n\n Go now.  ')).toEqual(['Hi there.', 'Go now.']);
  });
});

describe('checkScript', () => {
  const policy = parsePolicy(baseProfile());

  it('flags CJK in an English script', () => {
    const problems = checkScript(policy, ['Hello 世界']);
    expect(problems.some((p) => p.includes('有中文'))).toBe(true);
  });

  it('matches banned words as whole words only', () => {
    // 'Japanese' must NOT match banned 'japan'.
    expect(checkScript(policy, ['Japanese food is great'])).toEqual([]);
    // Exact whole word does match.
    const problems = checkScript(policy, ['I love japan']);
    expect(problems.some((p) => p.includes('禁用词「japan」'))).toBe(true);
  });

  it('flags prices', () => {
    expect(checkScript(policy, ['Only $4,080']).some((p) => p.includes('报价格'))).toBe(true);
    expect(checkScript(policy, ['From 4080']).some((p) => p.includes('报价格'))).toBe(true);
  });

  it('returns [] for a clean line', () => {
    expect(checkScript(policy, ['A calm morning by the lake'])).toEqual([]);
  });
});

describe('buildRequest voice settings', () => {
  it('sends voice_settings only when given', () => {
    const base = { apiKey: 'k', voiceId: 'v1', modelId: 'm1', text: 'Hi.' }
    expect(JSON.parse(buildRequest(base).init.body)).toEqual({ text: 'Hi.', model_id: 'm1' })
    expect(JSON.parse(buildRequest({ ...base, voiceSettings: { speed: 0.9 } }).init.body)).toEqual({
      text: 'Hi.',
      model_id: 'm1',
      voice_settings: { speed: 0.9 },
    })
  })
})

describe('buildRequest', () => {
  it('builds url, headers and body', () => {
    const { url, init } = buildRequest({
      apiKey: 'secret',
      voiceId: 'voice_abc123',
      modelId: 'eleven_multilingual_v2',
      text: 'Hi there.',
    });
    expect(url).toBe(
      'https://api.elevenlabs.io/v1/text-to-speech/voice_abc123/with-timestamps?output_format=mp3_44100_128',
    );
    expect(init.method).toBe('POST');
    expect(init.headers['xi-api-key']).toBe('secret');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.headers.Accept).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({
      text: 'Hi there.',
      model_id: 'eleven_multilingual_v2',
    });
  });

  it('throws on an empty api key', () => {
    expect(() =>
      buildRequest({ apiKey: '', voiceId: 'v', modelId: 'm', text: 'x' }),
    ).toThrow();
  });
});

describe('captionsFromAlignment', () => {
  // Build a one-char-per-0.1s alignment for the joined text.
  function makeAlignment(joined) {
    const characters = joined.split('');
    const character_start_times_seconds = characters.map((_, i) => i * 0.1);
    const character_end_times_seconds = characters.map((_, i) => (i + 1) * 0.1);
    return { characters, character_start_times_seconds, character_end_times_seconds };
  }

  it('maps lines to caption timings', () => {
    const lines = ['Hi there.', 'Go now.'];
    const joined = lines.join(' ');
    const alignment = makeAlignment(joined);
    const captions = captionsFromAlignment(lines, alignment);

    expect(captions).toHaveLength(2);
    expect(captions[0].text).toBe('Hi there.');
    expect(captions[0].startSec).toBe(0);
    // 'Hi there.' is 9 chars -> last char index 8, end time 0.9
    expect(captions[0].endSec).toBe(0.9);

    expect(captions[1].text).toBe('Go now.');
    // offset = 9 + 1 = 10 -> start time 1.0
    expect(captions[1].startSec).toBe(1.0);
    // 'Go now.' is 7 chars -> last char index 16, end time 1.7
    expect(captions[1].endSec).toBe(1.7);
  });

  it('throws on a mismatch', () => {
    const lines = ['Hi there.', 'Go now.'];
    const alignment = makeAlignment('Something else entirely');
    expect(() => captionsFromAlignment(lines, alignment)).toThrow('配音时间轴和稿子对不上');
  });
});

describe('snapCaptionsToBeats', () => {
  // Beats every 0.5s.
  const beats = Array.from({ length: 40 }, (_, i) => i * 0.5);

  it('forces the first word to at=0 and respects min caption length', () => {
    const captions = [
      { text: 'A', startSec: 0.2, endSec: 0.4 },
      { text: 'B', startSec: 2.0, endSec: 2.2 },
    ];
    const words = snapCaptionsToBeats(captions, beats, {
      minCaptionSec: 1.0,
      totalBeats: 40,
    });
    expect(words[0].at).toBe(0);
    // Each word must last at least minCaptionSec (1.0s = 2 beats).
    for (const w of words) {
      expect(w.beats).toBeGreaterThanOrEqual(2);
    }
    // No overlap.
    for (let i = 1; i < words.length; i++) {
      expect(words[i].at).toBeGreaterThanOrEqual(words[i - 1].at + words[i - 1].beats);
    }
  });

  it('throws when captions overlap', () => {
    // Two captions starting at the same beat with a long min length.
    const captions = [
      { text: 'A', startSec: 0.0, endSec: 0.1 },
      { text: 'B', startSec: 0.0, endSec: 0.1 },
    ];
    expect(() =>
      snapCaptionsToBeats(captions, beats, { minCaptionSec: 2.5, totalBeats: 40 }),
    ).toThrow(/放不下/);
  });
});

describe('costLine', () => {
  it('counts characters of the joined text', () => {
    const { characters, note } = costLine(['Hi there.', 'Go now.']);
    expect(characters).toBe('Hi there. Go now.'.length);
    expect(note).toBe(`本次配音 ${characters} 个字符，按订阅额度计，不另收费`);
  });
});
