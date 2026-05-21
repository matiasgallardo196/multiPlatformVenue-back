import { SetMetadata } from '@nestjs/common';

/**
 * Marks a route handler so the TenantScopingInterceptor preloads the
 * caller's accessible placeIds and attaches them to the request object
 * as `req.tenantScope`.
 *
 * Services can then read `req.tenantScope.accessiblePlaceIds` instead
 * of re-running the lookup, which keeps the database hit per-request
 * to one instead of N.
 */
export const TENANT_SCOPE_KEY = 'tenant-scope-required';
export const TenantScope = () => SetMetadata(TENANT_SCOPE_KEY, true);

export interface TenantScopeContext {
  /** null when the user is ADMIN (no scoping needed). */
  accessiblePlaceIds: string[] | null;
  userId: string;
}
