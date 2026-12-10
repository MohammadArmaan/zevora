import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '../config/env.js';

/** Object storage port. Implementations: S3 (AWS / Neon storage / RustFS) and test fakes. */
export interface ObjectStorage {
  readonly bucket: string;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  /**
   * Short-lived signed download URL. With `downloadName` the browser is told to save the file
   * (Content-Disposition: attachment) instead of rendering it, so uploaded documents can never
   * run as a page on our storage origin.
   */
  signedGetUrl(
    key: string,
    expiresInSeconds: number,
    options?: { downloadName?: string },
  ): Promise<string>;
}

export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;

  constructor(
    env: Env,
    readonly bucket: string,
  ) {
    // Credentials and endpoint come from the standard AWS_* variables.
    this.client = new S3Client({
      region: env.AWS_REGION,
      ...(env.AWS_ENDPOINT_URL_S3 ? { endpoint: env.AWS_ENDPOINT_URL_S3 } : {}),
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
    });
  }

  async put(key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        CacheControl: 'private, max-age=31536000, immutable',
      }),
    );
  }

  async get(key: string): Promise<Buffer> {
    const object = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return Buffer.from(await object.Body!.transformToByteArray());
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  signedGetUrl(
    key: string,
    expiresInSeconds: number,
    options: { downloadName?: string } = {},
  ): Promise<string> {
    const disposition = options.downloadName
      ? `attachment; filename*=UTF-8''${encodeURIComponent(options.downloadName)}`
      : undefined;
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ...(disposition ? { ResponseContentDisposition: disposition } : {}),
      }),
      { expiresIn: expiresInSeconds },
    );
  }
}

export function createStorage(env: Env): ObjectStorage | undefined {
  if (!env.S3_BUCKET_MEDIA || !env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY)
    return undefined;
  return new S3ObjectStorage(env, env.S3_BUCKET_MEDIA);
}
