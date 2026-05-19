import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable } from 'rxjs';
import { TenantScopeService } from './tenant-scope.service';
import {
  TENANT_SCOPE_KEY,
  TenantScopeContext,
} from './tenant-scope.decorator';
import { UserService } from '../../module/user/user.service';

/**
 * Preloads tenant scope for handlers tagged with @TenantScope().
 *
 * On a marked request, looks up the caller's User, computes the set of
 * accessible placeIds via TenantScopeService, and attaches the result
 * to `req.tenantScope`. Handlers can then read it without running the
 * lookup again.
 *
 * If the handler is not tagged the interceptor is a no-op so existing
 * routes are unaffected.
 */
@Injectable()
export class TenantScopingInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly tenantScopeService: TenantScopeService,
    private readonly userService: UserService,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const isMarked = this.reflector.getAllAndOverride<boolean>(
      TENANT_SCOPE_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!isMarked) return next.handle();

    const req = context.switchToHttp().getRequest();
    const userId = req.user?.userId;
    if (!userId) return next.handle();

    const user = await this.userService.findById(userId);
    if (user) {
      const accessiblePlaceIds =
        await this.tenantScopeService.getAccessiblePlaceIds(user);
      const scope: TenantScopeContext = { accessiblePlaceIds, userId };
      req.tenantScope = scope;
    }

    return next.handle();
  }
}
