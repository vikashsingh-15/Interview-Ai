import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { z } from 'zod';
import config from '../../src/config';
import { AIUsage, structuredAI, structuredAIMeta } from '../../src/common/services/structured-ai';

const mockCreate = jest.fn();
jest.mock('openai', () => ({
  __esModule: true,
  default: jest.fn().mockImplementation(() => ({
    chat: { completions: { create: mockCreate } },
    embeddings: { create: jest.fn() },
  })),
}));
jest.setTimeout(120000);

let db: MongoMemoryServer;

beforeAll(async () => {
  db = await MongoMemoryServer.create();
  await mongoose.connect(db.getUri());
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
});

afterAll(async () => {
  await mongoose.disconnect();
  if (db) await db.stop();
});

test('search AI fallback has its own daily counter and does not use the shared AI budget', async () => {
  const previous = {
    provider: config.ai.provider,
    apiKey: config.ai.apiKey,
    model: config.ai.model,
    customBaseURL: config.ai.customBaseURL,
    dailyRequestLimit: config.ai.dailyRequestLimit,
    searchDailyRequestLimit: config.ai.searchDailyRequestLimit,
  };

  try {
    Object.assign(config.ai, {
      provider: 'openrouter',
      apiKey: 'fixture-key-not-real',
      model: 'fixture-model',
      customBaseURL: '',
      dailyRequestLimit: 1,
      searchDailyRequestLimit: 1,
    });
    mockCreate.mockResolvedValue({
      choices: [{ message: { content: '{"value":1}' }, finish_reason: 'stop' }],
    });

    const schema = z.object({ value: z.number() });
    const base = { purpose: 'test', version: 'test', system: 'Return JSON', context: {}, schema };
    const searchLimit = { limitNamespace: 'search', dailyLimit: config.ai.searchDailyRequestLimit };

    // 1. Search fallback uses its own limit of 1.
    const userA = 'search-limit-user-a';
    await expect(structuredAIMeta({ ...base, userId: userA, ...searchLimit }))
      .resolves.toMatchObject({ result: { value: 1 } });
    await expect(structuredAIMeta({ ...base, userId: userA, ...searchLimit }))
      .rejects.toThrow('Daily AI search limit reached');

    // 2. The shared AI budget for the same user is still unused, so it works once.
    await expect(structuredAI({ ...base, userId: userA })).resolves.toEqual({ value: 1 });
    await expect(structuredAI({ ...base, userId: userA }))
      .rejects.toThrow('Daily AI request limit reached');

    // 3. The opposite direction: a used-up shared budget does not block search.
    const userB = 'search-limit-user-b';
    await expect(structuredAI({ ...base, userId: userB })).resolves.toEqual({ value: 1 });
    await expect(structuredAI({ ...base, userId: userB }))
      .rejects.toThrow('Daily AI request limit reached');
    await expect(structuredAIMeta({ ...base, userId: userB, ...searchLimit }))
      .resolves.toMatchObject({ result: { value: 1 } });

    // 4. Counters are stored apart: one search doc and one shared doc per user.
    expect((await AIUsage.findOne({ userId: `${userA}:search` }))!.requests).toBe(1);
    expect((await AIUsage.findOne({ userId: userA }))!.requests).toBe(1);
    expect(await AIUsage.countDocuments({ userId: { $regex: `^${userA}` } })).toBe(2);
    expect(await AIUsage.countDocuments({ userId: { $regex: `^${userB}` } })).toBe(2);
  } finally {
    Object.assign(config.ai, previous);
    mockCreate.mockReset();
  }
});
