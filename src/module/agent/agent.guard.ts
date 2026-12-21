import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { timingSafeEqual } from 'crypto';
import { AGENT_SECRET } from '../../config/env.loader';
import { hasRoleOrAbove } from '../auth/role-utils';
import { UserRole } from '../user/user.entity';
import { UserService } from '../user/user.service';

export const AGENT_SECRET_HEADER = 'x-agent-secret';
export const TELEGRAM_USER_HEADER = 'x-telegram-user-id';

const SECRET_ONLY_KEY = 'agentSecretOnly';
/** Para endpoints que se llaman antes de que el usuario esté vinculado. */
export const AgentSecretOnly = () => SetMetadata(SECRET_ONLY_KEY, true);

const MIN_ROLE_KEY = 'agentMinRole';
/** Rol mínimo para usar el endpoint (por debajo de MANAGER no se crean bans). */
export const AgentMinRole = (role: UserRole) => SetMetadata(MIN_ROLE_KEY, role);

/**
 * Valida que la llamada venga de n8n y resuelve el usuario a partir de su
 * cuenta de Telegram, para que el resto actúe con su rol y su local.
 */
@Injectable()
export class AgentGuard implements CanActivate {
  private readonly logger = new Logger(AgentGuard.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly userService: UserService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest();
    this.assertSecret(request.headers?.[AGENT_SECRET_HEADER]);

    const secretOnly = this.reflector.getAllAndOverride<boolean>(
      SECRET_ONLY_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (secretOnly) return true;

    const telegramUserId = request.headers?.[TELEGRAM_USER_HEADER];
    const user =
      typeof telegramUserId === 'string' && /^\d{1,32}$/.test(telegramUserId)
        ? await this.userService.findByTelegramUserId(telegramUserId)
        : null;
    if (!user) {
      // El código le permite a n8n distinguirlo de un secreto mal configurado
      throw new UnauthorizedException({
        code: 'TELEGRAM_USER_NOT_LINKED',
        message: 'Telegram user not linked',
      });
    }

    const minRole = this.reflector.getAllAndOverride<UserRole>(MIN_ROLE_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (minRole && !hasRoleOrAbove(user.role, minRole)) {
      throw new ForbiddenException('Your role cannot create bans.');
    }

    request.user = { userId: user.id, role: user.role };
    this.logger.log(`${request.method} ${request.path} user=${user.id}`);
    return true;
  }

  private assertSecret(provided: unknown) {
    if (!AGENT_SECRET || typeof provided !== 'string') {
      throw new UnauthorizedException();
    }
    const expected = Buffer.from(AGENT_SECRET);
    const received = Buffer.from(provided);
    if (
      expected.length !== received.length ||
      !timingSafeEqual(expected, received)
    ) {
      throw new UnauthorizedException();
    }
  }
}
