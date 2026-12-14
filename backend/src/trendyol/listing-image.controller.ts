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
import { listingImageConfig, verifyListingImage } from './listing-image-url.js';

const PER_IP = { limit: 120, windowMs: 60_000 };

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
  ) {}

  @Get(':token')
  async image(
    @Param('token') token: string,
    @Ip() ip: string,
    @Res() res: Response,
  ) {
    const config = listingImageConfig(process.env);
    if (!config) throw new NotFoundException();
    await this.limiter.hit(`listing-image:${ipBucket(ip)}`, PER_IP);
    const ref =
      token.length <= 200 ? verifyListingImage(config.secret, token) : null;
    if (!ref) throw new NotFoundException();
    const body = await TenantContext.run(ref.tenantId, () =>
      this.images.listingJpeg(ref.imageId),
    );
    res
      .set({
        'Content-Type': 'image/jpeg',
        'Cache-Control': 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
      })
      .send(body);
  }
}
