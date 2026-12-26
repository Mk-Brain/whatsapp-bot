const { S3Client } = require("@aws-sdk/client-s3") as typeof import("@aws-sdk/client-s3");
require("dotenv").config();

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`La variable d’environnement ${name} est manquante.`);
  }
  return value;
}

let r2Client: import("@aws-sdk/client-s3").S3Client | undefined;

function getR2Client(): import("@aws-sdk/client-s3").S3Client {
  if (!r2Client) {
    const accountId = requiredEnv("ACCOUNT_ID");
    const accessKeyId = requiredEnv("STORAGE_ACCESS_KEY_ID");
    const secretAccessKey = requiredEnv("STORAGE_SECRET_ACCESS_KEY");

    r2Client = new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId, secretAccessKey },
      forcePathStyle: true,
    });
  }

  return r2Client;
}

function getR2BucketName(): string {
  return requiredEnv("R2_BUCKET_NAME");
}

module.exports = { getR2Client, getR2BucketName };
