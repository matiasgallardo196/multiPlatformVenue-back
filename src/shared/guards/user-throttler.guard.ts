import { Injectable } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

/**
 * Throttler guard that keys per authenticated user instead of per IP.
 *
 * Two users sitting behind the same egress IP (corporate NAT, cloud
 * NAT gateway, mobile carrier) would otherwise share — and exhaust —
 * the same throttling bucket. Falling back to IP when the request is
 * unauthenticated keeps the login surface protected.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(req: Record<string, any>): Promise<string> {
    const userId = req.user?.userId;
    if (userId) return `user:${userId}`;
    // Use the same fallback the default guard uses (the request IP).
    return req.ips?.length ? req.ips[0] : req.ip;
  }
}
