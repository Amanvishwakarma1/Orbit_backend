export class HeadBucketCommand {
  constructor(input = {}) {
    this.input = input;
  }
}

export class GetObjectCommand {
  constructor(input = {}) {
    this.input = input;
  }
}

export class PutObjectCommand {
  constructor(input = {}) {
    this.input = input;
  }
}

export class DeleteObjectCommand {
  constructor(input = {}) {
    this.input = input;
  }
}

export class S3Client {
  async send() {
    throw new Error('S3 driver is disabled; local/Cloudinary storage is active');
  }
}

export const s3InternalClient = new S3Client();
export const s3PublicClient = new S3Client();

export async function testS3Connection() {
  return true;
}
