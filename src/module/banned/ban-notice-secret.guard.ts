import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { BAN_NOTICE_SECRET } from '../../config/env.loader';
import { BAN_NOTICE_SECRET_HEADER } from './ban-notice.service';

/** Valida que la llamada venga de n8n con el secreto compartido. */
@Injectable()
export class BanNoticeSecretGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const provided = request.headers?.[BAN_NOTICE_SECRET_HEADER];

    if (!BAN_NOTICE_SECRET || typeof provided !== 'string') {
      throw new UnauthorizedException();
    }

    const expected = Buffer.from(BAN_NOTICE_SECRET);
    const received = Buffer.from(provided);
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    ) {
      throw new UnauthorizedException();
    }
    return true;
  }
}
