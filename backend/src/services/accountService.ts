import { AuthService } from '../middleware/authMiddleware';
import { AiRateLimiter } from '../middleware/rateLimitMiddleware';
import { StorageRepository } from '../storage/storageRepository';
import { TwoFactorService } from './twoFactorService';

/**
 * Full account deletion compliant with Apple App Store Guideline 5.1.1(v)
 * and Google Play Data Deletion requirements.
 */
export class AccountService {
  constructor(
    private readonly storage: StorageRepository,
    private readonly authService: AuthService,
    private readonly rateLimiter: AiRateLimiter,
    private readonly twoFactorService?: TwoFactorService
  ) {}

  async deleteAccount(uid: string): Promise<void> {
    await this.storage.deleteAllUserData(uid);
    this.rateLimiter.clearUser(uid);
    this.twoFactorService?.clearUserRateLimit(uid);
    await this.authService.deleteAuthProviderUser(uid);
  }
}
