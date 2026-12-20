import cors from 'cors';
import express, { Express } from 'express';
import helmet from 'helmet';
import { AppConfig, loadConfig, RATE_LIMIT_WINDOW_MS } from './config/env';
import { AuthService } from './middleware/authMiddleware';
import { AiRateLimiter } from './middleware/rateLimitMiddleware';
import { createApiRouter } from './routes/apiRoutes';
import { AccountService } from './services/accountService';
import { GeminiFlashService, GeminiGenerator } from './services/geminiService';
import { QuotaService } from './services/quotaService';
import { FirestoreStorageRepository } from './storage/firestoreStorage';
import { MemoryStorageRepository } from './storage/memoryStorage';
import { StorageRepository } from './storage/storageRepository';

export interface CreateAppOptions {
  config?: AppConfig;
  storage?: StorageRepository;
  geminiService?: GeminiGenerator;
  nowFn?: () => Date;
  nowMsFn?: () => number;
  rateLimitWindowMs?: number;
}

export interface VoiceScriptAppBundle {
  app: Express;
  config: AppConfig;
  storage: StorageRepository;
  authService: AuthService;
  quotaService: QuotaService;
  rateLimiter: AiRateLimiter;
}

export function createVoiceScriptApp(
  options: CreateAppOptions = {}
): VoiceScriptAppBundle {
  const config = options.config ?? loadConfig();
  const storage =
    options.storage ??
    (config.storageMode === 'firestore'
      ? new FirestoreStorageRepository(config.gcpProjectId)
      : new MemoryStorageRepository());

  const authService = new AuthService(config, storage);
  const quotaService = new QuotaService(storage, options.nowFn);
  const rateLimiter = new AiRateLimiter(
    options.rateLimitWindowMs ?? RATE_LIMIT_WINDOW_MS,
    options.nowMsFn
  );
  const geminiService =
    options.geminiService ?? new GeminiFlashService(config);
  const accountService = new AccountService(storage, authService, rateLimiter);

  const app = express();
  app.use(helmet());
  app.use(cors());
  app.use(express.json({ limit: '2mb' }));

  app.get('/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'voicescript-ai-backend',
      gcpProjectId: config.gcpProjectId,
      geminiModel: config.geminiModel,
      aiMode: config.aiMode,
      storageMode: config.storageMode,
      authMode: config.authMode
    });
  });

  app.use(
    '/api',
    createApiRouter({
      config,
      storage,
      authService,
      quotaService,
      rateLimiter,
      geminiService,
      accountService
    })
  );

  return {
    app,
    config,
    storage,
    authService,
    quotaService,
    rateLimiter
  };
}
