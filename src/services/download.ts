import type * as WAWebJS from "whatsapp-web.js";

const path = require("path");
const fs = require("fs/promises");
const { createWriteStream } = require("node:fs");
const { pipeline } = require("node:stream/promises");


const messagesBeingDownloaded = new Set();

function safeFileName(value: string | number): string {
  const fileName = path
    .basename(String(value).replace(/\\/g, "/"))
    .replace(/[<>:"|?*\x00-\x1f]/g, "_")
    .trim();

  return fileName && fileName !== "." && fileName !== ".."
    ? fileName
    : "fichier";
}


 function showDownloadProgress(current: number, total: number, stats: any) {
  const width = 24;
  const percent = total === 0 ? 100 : Math.floor((current / total) * 100);
  const filled = Math.floor((percent / 100) * width);
  const bar = `${"=".repeat(filled)}${" ".repeat(width - filled)}`;
  const status = `Historique [${bar}] ${percent}% (${current}/${total}) | téléchargés : ${stats.downloaded}, déjà présents : ${stats.alreadyExists}, indisponibles : ${stats.unavailable}, erreurs : ${stats.failed}`;

  if (process.stdout.isTTY) {
    process.stdout.write(`\r${status}`);
    if (current === total) {
      process.stdout.write("\n");
    }
  } else if (current === 0 || current === total || current % 10 === 0) {
    console.log(status);
  }
}

async function downloadGroupMedia(message: WAWebJS.Message, groupFolder: string, downloadedFiles: Set<string>){
  const messageId = message.id._serialized;
  if (!message.hasMedia) {
    return "no-media";
  }
  const filePrefix = `${safeFileName(messageId)}_`;
  for (const fileName of downloadedFiles) {
    if (fileName.startsWith(filePrefix)) {
      return "already-exists";
    }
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
    const filePath = path.join(groupFolder, fileName);

    try {
      await pipeline(
        media.stream,
        createWriteStream(filePath, { flags: "wx" }),
      );
      downloadedFiles.add(fileName);
      return "downloaded";
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "EEXIST"
      ) {
        downloadedFiles.add(fileName);
        return "already-exists";
      }

      try {
        await fs.unlink(filePath);
      } catch (cleanupError) {
        if (
          typeof cleanupError !== "object" ||
          cleanupError === null ||
          !("code" in cleanupError) ||
          cleanupError.code !== "ENOENT"
        ) {
          console.error(
            `Impossible de supprimer le fichier partiel ${filePath} :`,
            cleanupError,
          );
        }
      }

      throw error;
    }
  } catch (error) {
    console.error(`Erreur de téléchargement du message ${messageId} :`, error);
    return "failed";
  } finally {
    messagesBeingDownloaded.delete(messageId);
  }
}

module.exports = { downloadGroupMedia, showDownloadProgress, safeFileName };
