import {
  Controller,
  Get,
  Ip,
  NotFoundException,
  Param,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/decorators.js';
import { ImagesService } from '../catalog/images.service.js';
import { ipBucket } from '../rate-limit/client-key.js';
import { RateLimiterService } from '../rate-limit/rate-limiter.service.js';
import { TenantContext } from '../tenancy/tenant-context.js';
import { TenantsService } from '../tenants/tenants.service.js';
import {
  InjectPrisma,
  type TenantPrismaClient,
} from '../database/prisma.service.js';
import { listingImageConfig, verifyListingImage } from './listing-image-url.js';

// The marketplace downloads hundreds of pictures from a few addresses, so only
// requests with a bad signature are limited tightly.
const VALID_PER_IP = { limit: 3000, windowMs: 60_000 };
const INVALID_PER_IP = { limit: 30, windowMs: 60_000 };

/**
 * Unauthenticated on purpose: the marketplace fetches listing images. Without
 * PUBLIC_IMAGE_BASE_URL + LISTING_IMAGE_SECRET the route does not exist (404).
 */
@Public()
@Controller('public/listing-images')
export class ListingImageController {
  constructor(
    private readonly images: ImagesService,
    private readonly limiter: RateLimiterService,
    private readonly tenants: TenantsService,
    @InjectPrisma() private readonly prisma: TenantPrismaClient,
  ) {}

  @Get(':token')
  async image(
    @Param('token') token: string,
    @Ip() ip: string,
    @Res() res: Response,
  ) {
    const config = listingImageConfig(process.env);
    if (!config) throw new NotFoundException();
    const ref =
      token.length <= 200 ? verifyListingImage(config.secret, token) : null;
    await this.limiter.hit(
      `listing-image:${ref ? 'ok' : 'bad'}:${ipBucket(ip)}`,
      ref ? VALID_PER_IP : INVALID_PER_IP,
    );
    if (!ref) throw new NotFoundException();
    const body = await TenantContext.run(ref.tenantId, async () => {
      // A closed or suspended store's pictures are not served any more.
      if (!(await this.tenants.isActive(this.prisma, ref.tenantId))) {
        throw new NotFoundException();
      }
      return this.images.listingJpeg(ref.imageId);
    });
    res
      .set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      })
      .send(body);
  }
}
