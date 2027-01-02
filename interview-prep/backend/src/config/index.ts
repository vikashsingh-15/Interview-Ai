import dotenv from 'dotenv';
import path from 'path';
import os from 'os';

// One private env file for both apps. Hosting dashboard variables always win.
dotenv.config({ path: path.resolve(__dirname, '../../../.env') });
const env = process.env.NODE_ENV || 'development';
const frontend = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
// Search AI fallback has its own daily budget so heavy search use never
// blocks question generation or other AI features.
const parsedSearchAiLimit = Number.parseInt(process.env.AI_SEARCH_DAILY_LIMIT || '', 10);
const searchAiDailyRequestLimit = Number.isInteger(parsedSearchAiLimit) && parsedSearchAiLimit > 0 ? parsedSearchAiLimit : 20;

export const config = {
  nodeEnv: env, isDevelopment: env === 'development', isProduction: env === 'production', isTest: env === 'test',
  port: Number(process.env.PORT || 3001),
  host: env === 'production' ? '0.0.0.0' : 'localhost',
  trustProxyHops: Number(process.env.TRUST_PROXY_HOPS ?? (env === 'production' ? 1 : 0)),
  database: {
    uri: process.env.MONGODB_URI || 'mongodb://localhost:27017/interview-prep-dev',
    options: { maxPoolSize:10, serverSelectionTimeoutMS:5000, socketTimeoutMS:45000 },
  },
  auth: {
    cookieName: 'interview_prep_session',
    cookieSecure: env === 'production',
    cookieSameSite: 'lax' as const,
    sessionDurationMs: 30 * 86400000,
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    callbackUrl: frontend + '/api/auth/google/callback',
  },
  ai: {
    provider: process.env.AI_PROVIDER || 'openrouter',
    apiKey: process.env.AI_API_KEY || '',
    model: process.env.AI_MODEL || '',
    customBaseURL: process.env.AI_BASE_URL || '',
    embeddingModel: process.env.AI_EMBEDDING_MODEL || '',
    timeout:60000, retryCount:1, dailyRequestLimit:40, searchDailyRequestLimit:searchAiDailyRequestLimit,
    // Provider 1 is the primary; existing AI_FALLBACK_* is Provider 2 and
    // AI_FALLBACK_2_* / AI_FALLBACK_3_* are Providers 3 and 4.
    fallback: {
      provider: process.env.AI_FALLBACK_PROVIDER || 'openrouter',
      apiKey: process.env.AI_FALLBACK_API_KEY || '',
      model: process.env.AI_FALLBACK_MODEL || '',
      customBaseURL: process.env.AI_FALLBACK_BASE_URL || '',
    },
    fallback2: {
      provider: process.env.AI_FALLBACK_2_PROVIDER || '',
      apiKey: process.env.AI_FALLBACK_2_API_KEY || '',
      model: process.env.AI_FALLBACK_2_MODEL || '',
      customBaseURL: process.env.AI_FALLBACK_2_BASE_URL || '',
    },
    fallback3: {
      provider: process.env.AI_FALLBACK_3_PROVIDER || '',
      apiKey: process.env.AI_FALLBACK_3_API_KEY || '',
      model: process.env.AI_FALLBACK_3_MODEL || '',
      customBaseURL: process.env.AI_FALLBACK_3_BASE_URL || '',
    },
  },
  upload: {
    maxSizeMB:10, allowedTypes:['pdf','docx'],
    storagePath: env === 'test' ? path.join(os.tmpdir(), 'interview-prep-test-'+process.pid) : path.resolve(__dirname, '../../uploads'),
    provider: 'gridfs',
  },
  urls: { frontend },
  search: {
    // auto = Tavily when TAVILY_API_KEY is set, SerpApi when SERPAPI_KEY is set,
    // else StackExchange + DuckDuckGo in parallel. Never default to a single
    // provider: DuckDuckGo HTML scraping is often blocked.
    provider: ((() => {
      const raw = (process.env.SEARCH_PROVIDER || 'auto').trim().toLowerCase();
      return ['auto', 'tavily', 'serpapi', 'duckduckgo', 'stackexchange', 'none'].includes(raw) ? raw : 'auto';
    })()) as 'auto' | 'tavily' | 'serpapi' | 'duckduckgo' | 'stackexchange' | 'none',
    tavilyApiKey: process.env.TAVILY_API_KEY || '',
    serpApiKey:process.env.SERPAPI_KEY || '',
    stackExchange:{
      enabled: process.env.SEARCH_STACKEXCHANGE_ENABLED !== 'false',
      key: process.env.STACKEXCHANGE_KEY || '',
      site: process.env.STACKEXCHANGE_SITE || 'stackoverflow',
    },
    maxResults:10,maxScrapedPages:4,scrapeTimeoutMs:10000,maxPageBytes:800000,maxContentChars:4000,
    cacheTtlHours:24,respectRobots:true,synthesizeWithAI:true,
  },
  rateLimit:{windowMs:900000,maxRequests:env === 'test' ? 1000 : env === 'production' ? 100 : 500},
};
export default config;
