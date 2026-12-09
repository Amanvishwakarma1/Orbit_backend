export async function getSignedUrl() {
  throw new Error('S3 signed URLs are disabled; local/Cloudinary storage is active');
}
