import "server-only";

import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

function getR2Client() {
  const { R2_ACCESS_KEY_ID: accessKeyId, R2_SECRET_ACCESS_KEY: secretAccessKey, R2_BUCKET_NAME: bucket, R2_ENDPOINT: endpoint } = process.env;
  if (!accessKeyId || !secretAccessKey || !bucket || !endpoint) {
    throw new Error("R2 credentials, bucket name and endpoint must be configured.");
  }

  const url = new URL(endpoint);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      (url.pathname !== "/" && url.pathname !== `/${bucket}` && url.pathname !== `/${bucket}/`)) {
    throw new Error("R2 endpoint must be an HTTPS account or bucket endpoint.");
  }

  const client = new S3Client({
    region: "auto",
    endpoint: url.origin,
    credentials: { accessKeyId, secretAccessKey },
  });
  return { client, bucket };
}

export async function uploadR2Object(key: string, body: Buffer, contentType: string) {
  const { client, bucket } = getR2Client();
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
}

export function validateR2Configuration() {
  getR2Client();
}

export async function createR2ReadUrl(key: string, download = false) {
  const { client, bucket } = getR2Client();
  return getSignedUrl(client, new GetObjectCommand({
    Bucket: bucket,
    Key: key,
    ResponseCacheControl: "private, no-store",
    ...(download ? { ResponseContentDisposition: `attachment; filename="${key.split("/").pop()}"` } : {}),
  }), { expiresIn: 300 });
}

export async function deleteR2Object(key: string) {
  const { client, bucket } = getR2Client();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
