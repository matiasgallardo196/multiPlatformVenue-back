import { BadGatewayException, BadRequestException } from '@nestjs/common';
import { createHash } from 'crypto';

const env = {
  CLOUDINARY_CLOUD_NAME: 'demo',
  CLOUDINARY_API_KEY: 'key',
  CLOUDINARY_API_SECRET: 'secret',
  CLOUDINARY_UPLOAD_FOLDER: 'multiPlatformVenue/persons',
};
jest.mock('../../config/env.loader', () => env);

import { CloudinaryService } from './cloudinary.service';

describe('CloudinaryService.uploadImage', () => {
  const file = { buffer: Buffer.from('img'), mimetype: 'image/jpeg' };
  let fetchMock: jest.Mock;

  beforeEach(() => {
    env.CLOUDINARY_API_SECRET = 'secret';
    fetchMock = jest.fn();
    (global as any).fetch = fetchMock;
  });

  it('sube con firma a la carpeta configurada y devuelve la URL', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        secure_url: 'https://res.cloudinary.com/demo/x.jpg',
      }),
    });
    const url = await new CloudinaryService().uploadImage(file);
    expect(url).toBe('https://res.cloudinary.com/demo/x.jpg');

    const [endpoint, init] = fetchMock.mock.calls[0];
    expect(endpoint).toBe('https://api.cloudinary.com/v1_1/demo/image/upload');
    const form = init.body as FormData;
    const timestamp = form.get('timestamp');
    const expected = createHash('sha1')
      .update(`folder=multiPlatformVenue/persons&timestamp=${timestamp}secret`)
      .digest('hex');
    expect(form.get('signature')).toBe(expected);
    expect(form.get('api_key')).toBe('key');
    expect(form.get('folder')).toBe('multiPlatformVenue/persons');
    expect(form.get('file')).toBeTruthy();
  });

  it('una respuesta de error de Cloudinary es un 502', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({}),
    });
    await expect(new CloudinaryService().uploadImage(file)).rejects.toThrow(
      new BadGatewayException('Could not upload the photo'),
    );
  });

  it('sin credenciales no intenta subir', async () => {
    env.CLOUDINARY_API_SECRET = '';
    await expect(new CloudinaryService().uploadImage(file)).rejects.toThrow(
      new BadRequestException('Cloudinary credentials not configured'),
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
