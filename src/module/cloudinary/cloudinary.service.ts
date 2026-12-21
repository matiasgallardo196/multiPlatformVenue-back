import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { createHash } from 'crypto';
import {
  CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET,
  CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_UPLOAD_FOLDER,
} from '../../config/env.loader';

/** Sube imágenes desde el back (el bot no tiene un navegador que firme la subida). */
@Injectable()
export class CloudinaryService {
  private readonly logger = new Logger(CloudinaryService.name);

  async uploadImage(file: {
    buffer: Buffer;
    mimetype: string;
  }): Promise<string> {
    if (
      !CLOUDINARY_API_SECRET ||
      !CLOUDINARY_API_KEY ||
      !CLOUDINARY_CLOUD_NAME
    ) {
      throw new BadRequestException('Cloudinary credentials not configured');
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const folder = CLOUDINARY_UPLOAD_FOLDER;
    // Misma firma que POST /cloudinary/signature: parámetros en orden alfabético
    const signature = createHash('sha1')
      .update(`folder=${folder}&timestamp=${timestamp}${CLOUDINARY_API_SECRET}`)
      .digest('hex');

    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(file.buffer)], { type: file.mimetype }),
      'photo',
    );
    form.append('api_key', CLOUDINARY_API_KEY);
    form.append('timestamp', String(timestamp));
    form.append('folder', folder);
    form.append('signature', signature);

    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`,
      { method: 'POST', body: form },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok || typeof body?.secure_url !== 'string') {
      this.logger.warn(
        `Cloudinary upload failed with status ${response.status}`,
      );
      throw new BadGatewayException('Could not upload the photo');
    }
    return body.secure_url;
  }
}
