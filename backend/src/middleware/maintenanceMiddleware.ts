import { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppConfig } from '../config/env';

export function sendMaintenanceResponse(res: Response): void {
  res.setHeader('Retry-After', '300');
  res.status(503).json({
    error: {
      code: 'MAINTENANCE_MODE',
      message:
        'Hệ thống Toorex đang trong chế độ bảo trì để bảo vệ an toàn dữ liệu. Vui lòng thử lại sau hoặc xem thông tin tại https://toorex.com.au/support.',
      messageEn:
        'Toorex is currently in maintenance mode to safeguard platform operations. Please try again later or check https://toorex.com.au/support.'
    }
  });
}

/**
 * Incident-response kill switch middleware.
 * When `MAINTENANCE_MODE=true`, blocks costly AI/TTS/video processing and new
 * registrations with HTTP 503 MAINTENANCE_MODE while keeping `/health` and
 * `/api/admin/*` operational for incident triage.
 */
export function createMaintenanceGuard(
  config: Pick<AppConfig, 'maintenanceMode'>
): RequestHandler {
  return (_req: Request, res: Response, next: NextFunction): void => {
    if (config.maintenanceMode === true) {
      sendMaintenanceResponse(res);
      return;
    }
    next();
  };
}
