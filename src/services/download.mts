import { HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import type * as WAWebJS from "whatsapp-web.js";

const { getR2Client, getR2BucketName } = require("./r2") as {
  getR2Client: () => import("@aws-sdk/client-s3").S3Client;
  getR2BucketName: () => string;
};

const path = require("path");

const messagesBeingDownloaded = new Set<string>();

type DownloadResult =
  | "no-media"
  | "already-exists"
  | "in-progress"
  | "unavailable"
  | "downloaded"
  | "failed";

type DownloadStats = {
  downloaded: number;
  alreadyExists: number;
  unavailable: number;
  failed: number;
};

function safeFileName(value: string | number): string {
  const fileName = path
    .basename(String(value).replace(/\\/g, "/"))
    .replace(/[<>:"|?*\x00-\x1f]/g, "_")
    .trim();

  return fileName && fileName !== "." && fileName !== ".."
    ? fileName
    : "fichier";
}

async function saveFile(
  file: WAWebJS.MessageMediaStream,
  bucketName: string,
  key: string,
): Promise<void> {
  await getR2Client().send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: file.stream,
      ContentType: file.mimetype,
    }),
  );
}

function isObjectNotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }

  if (
    "name" in error &&
    (error.name === "NotFound" || error.name === "NoSuchKey")
  ) {
    return true;
  }

  if (!("$metadata" in error)) {
    return false;
  }

  const metadata = error.$metadata;
  return (
    typeof metadata === "object" &&
    metadata !== null &&
    "httpStatusCode" in metadata &&
    metadata.httpStatusCode === 404
  );
}

async function objectExists(bucketName: string, key: string): Promise<boolean> {
  try {
    await getR2Client().send(
      new HeadObjectCommand({ Bucket: bucketName, Key: key }),
    );
    return true;
  } catch (error) {
    if (isObjectNotFound(error)) {
      return false;
    }
    throw error;
  }
}

function showDownloadProgress(
  current: number,
  total: number,
  stats: DownloadStats,
): void {
  const width = 24;
  const safeTotal = Math.max(0, Math.trunc(total));
  const safeCurrent = Math.max(0, Math.min(safeTotal, Math.trunc(current)));
  const percent =
    safeTotal === 0 ? 100 : Math.floor((safeCurrent / safeTotal) * 100);
  const filled = Math.floor((percent / 100) * width);
  const bar = `${"=".repeat(filled)}${" ".repeat(width - filled)}`;
  const status = `Historique [${bar}] ${percent}% (${safeCurrent}/${safeTotal}) | téléchargés : ${stats.downloaded}, déjà présents : ${stats.alreadyExists}, indisponibles : ${stats.unavailable}, erreurs : ${stats.failed}`;

  if (process.stdout.isTTY) {
    process.stdout.write(`\r${status}`);
    if (safeCurrent === safeTotal) {
      process.stdout.write("\n");
    }
  } else if (
    safeCurrent === 0 ||
    safeCurrent === safeTotal ||
    safeCurrent % 10 === 0
  ) {
    console.log(status);
  }
}

async function downloadGroupMedia(
  message: WAWebJS.Message,
): Promise<DownloadResult> {
  const messageId = message.id._serialized;
  if (!message.hasMedia) {
    return "no-media";
  }
  if (messagesBeingDownloaded.has(messageId)) {
    return "in-progress";
  }

  messagesBeingDownloaded.add(messageId);
  try {
    const media = await message.downloadMediaStream({ chunkSize: 1024 * 1024 });
    if (!media) {
      console.warn(`Média indisponible pour le message ${messageId}.`);
      return "unavailable";
    }

    const fileName = `${safeFileName(messageId)}_${safeFileName(
      media.filename || "fichier",
    )}`;
    const key = `mydocs/${fileName}`;
    const bucketName = getR2BucketName();

    try {
      if (await objectExists(bucketName, key)) {
        return "already-exists";
      }

      await saveFile(media, bucketName, key);
      return "downloaded";
    } finally {
      media.stream.destroy();
    }
  } catch (error) {
    console.error(`Erreur de téléchargement du message ${messageId} :`, error);
    return "failed";
  } finally {
    messagesBeingDownloaded.delete(messageId);
  }
}

module.exports = { downloadGroupMedia, showDownloadProgress, safeFileName };
