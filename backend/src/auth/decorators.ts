import type { ModuleCode } from '../plans/modules.catalog.js';
import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';
import type { ProductCode } from '../plans/products.catalog.js';
import type { AccessTokenPayload } from './token.service.js';

export const IS_PUBLIC = 'isPublic';
export const PERMISSIONS = 'permissions';

/** Opts an endpoint out of authentication. Queries inside still need a tenant or runAsSystem. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Requires every listed permission. `*` grants all. */
export const RequirePermissions = (...permissions: string[]) =>
  SetMetadata(PERMISSIONS, permissions);

export const PRODUCTS_KEY = 'products';

export const ANY_PRODUCT_KEY = 'anyProduct';
/**
 * Skips the product check (authentication and permissions still apply). Only for
 * buying portals (a store whose last portal expired must be able to pay again)
 * and for the owner's answer to support access (revoking must always work).
 */
export const AnyProduct = () => SetMetadata(ANY_PRODUCT_KEY, true);

/**
 * FKC-01: the products whose subscription grants this endpoint (any one is
 * enough). Untagged authenticated endpoints require `pazarvision` (fail-closed).
 */
export const Products = (...products: ProductCode[]) =>
  SetMetadata(PRODUCTS_KEY, products);

export type AuthUser = AccessTokenPayload;

export type AuthenticatedRequest = Request & { user?: AuthUser };

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    const user = ctx.switchToHttp().getRequest<AuthenticatedRequest>().user;
    if (!user) throw new Error('CurrentUser used on a public endpoint');
    return user;
  },
);

export const MODULE_KEY = 'requiredModule';

/** OPS-04: the endpoint also needs this portal to be open (e.g. a marketplace). */
export const RequireModule = (module: ModuleCode) =>
  SetMetadata(MODULE_KEY, module);

export const ALLOW_WITHOUT_2FA = 'allowWithoutTwoFactor';

/** OPS-07: stays reachable for an owner/admin who still has to set up 2FA. */
export const AllowWithoutTwoFactor = () => SetMetadata(ALLOW_WITHOUT_2FA, true);
