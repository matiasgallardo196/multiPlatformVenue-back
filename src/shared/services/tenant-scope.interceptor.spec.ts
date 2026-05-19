import { ExecutionContext, CallHandler } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { of, lastValueFrom } from 'rxjs';
import { TenantScopingInterceptor } from './tenant-scope.interceptor';

function makeCtx(req: any, handler: any = () => undefined, classRef: any = class {}): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => ({}),
    }),
    getHandler: () => handler,
    getClass: () => classRef,
  } as unknown as ExecutionContext;
}

describe('TenantScopingInterceptor', () => {
  let reflector: { getAllAndOverride: jest.Mock };
  let tenantScope: { getAccessiblePlaceIds: jest.Mock };
  let userService: { findById: jest.Mock };
  let interceptor: TenantScopingInterceptor;

  beforeEach(() => {
    reflector = { getAllAndOverride: jest.fn() };
    tenantScope = { getAccessiblePlaceIds: jest.fn() };
    userService = { findById: jest.fn() };
    interceptor = new TenantScopingInterceptor(
      reflector as unknown as Reflector,
      tenantScope as any,
      userService as any,
    );
  });

  const next: CallHandler = { handle: () => of('ok') };

  it('is a no-op when the handler is not tagged with @TenantScope()', async () => {
    reflector.getAllAndOverride.mockReturnValue(false);
    const req: any = { user: { userId: 'u1' } };
    const ctx = makeCtx(req);

    const result = await lastValueFrom(await interceptor.intercept(ctx, next));
    expect(result).toBe('ok');
    expect(req.tenantScope).toBeUndefined();
    expect(userService.findById).not.toHaveBeenCalled();
  });

  it('attaches scope context on tagged handlers', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    userService.findById.mockResolvedValue({ id: 'u1', placeId: 'pA' });
    tenantScope.getAccessiblePlaceIds.mockResolvedValue(['pA', 'pB']);

    const req: any = { user: { userId: 'u1' } };
    const ctx = makeCtx(req);

    await lastValueFrom(await interceptor.intercept(ctx, next));
    expect(req.tenantScope).toEqual({
      accessiblePlaceIds: ['pA', 'pB'],
      userId: 'u1',
    });
  });

  it('does not attach scope when the request has no user (unauthenticated)', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    const req: any = {};
    const ctx = makeCtx(req);

    await lastValueFrom(await interceptor.intercept(ctx, next));
    expect(req.tenantScope).toBeUndefined();
    expect(userService.findById).not.toHaveBeenCalled();
  });

  it('attaches null sentinel scope for ADMIN', async () => {
    reflector.getAllAndOverride.mockReturnValue(true);
    userService.findById.mockResolvedValue({ id: 'a1' });
    tenantScope.getAccessiblePlaceIds.mockResolvedValue(null);

    const req: any = { user: { userId: 'a1' } };
    const ctx = makeCtx(req);

    await lastValueFrom(await interceptor.intercept(ctx, next));
    expect(req.tenantScope).toEqual({ accessiblePlaceIds: null, userId: 'a1' });
  });
});
