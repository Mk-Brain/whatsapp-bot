const { HeadObjectCommand, PutObjectCommand } = require("@aws-sdk/client-s3") as typeof import("@aws-sdk/client-s3");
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
  content: Buffer,
  bucketName: string,
  key: string,
): Promise<void> {
  await getR2Client().send(
    new PutObjectCommand({
      Bucket: bucketName,
      Key: key,
      Body: content,
      ContentType: file.mimetype,
    }),
  );
}

async function readMedia(file: WAWebJS.MessageMediaStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of file.stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function logDownloadStep<T>(
  messageId: string,
  step: string,
  action: () => Promise<T>,
): Promise<T> {
  const startedAt = Date.now();
  console.info(`[Téléchargement ${messageId}] ${step} : début.`);
  try {
    const result = await action();
    console.info(
      `[Téléchargement ${messageId}] ${step} : terminé en ${Date.now() - startedAt} ms.`,
    );
    return result;
  } catch (error) {
    console.error(
      `[Téléchargement ${messageId}] ${step} : exception après ${Date.now() - startedAt} ms.`,
      error,
    );
    throw error;
  }
}

function subjectPrefix(value: string): string {
  const prefix = value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!prefix) {
    throw new Error("Le classeur a renvoyé une matière invalide.");
  }
  return prefix;
}

async function classifyMedia(
  file: WAWebJS.MessageMediaStream,
  content: Buffer,
): Promise<string | undefined> {
  const timeoutMs = Number(process.env.CLASSEUR_TIMEOUT_MS ?? 600_000);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0) {
    throw new Error("CLASSEUR_TIMEOUT_MS doit être un entier positif.");
  }

  const form = new FormData();
  form.append(
    "file",
    new Blob([Uint8Array.from(content)], {
      type: file.mimetype || "application/octet-stream",
    }),
    file.filename || "fichier",
  );
  const endpoint =
    process.env.CLASSEUR_CLASSIFY_URL?.trim() ||
    "http://127.0.0.1:8000/classify-course/";
  const startedAt = Date.now();
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(
        `Le classeur n'a pas répondu en ${timeoutMs} ms pour ${file.filename || "fichier"}.`,
        { cause: error },
      );
    }
    throw error;
  }

  if (response.status === 400 || response.status === 422) {
    console.warn(
      `Fichier non classifiable, rangement dans rangeLate/ (HTTP ${response.status}, ${Date.now() - startedAt} ms).`,
    );
    return undefined;
  }
  if (!response.ok) {
    throw new Error(`Le classeur a répondu avec le statut HTTP ${response.status}.`);
  }

  const result: unknown = await response.json();
  if (
    typeof result !== "object" ||
    result === null ||
    !("matiere_principale" in result) ||
    typeof result.matiere_principale !== "string"
  ) {
    throw new Error("La réponse du classeur ne contient pas de matière valide.");
  }
  console.info(
    `Fichier classifié en ${Date.now() - startedAt} ms : ${file.filename || "fichier"}.`,
  );
  return subjectPrefix(result.matiere_principale);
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
    const media = await logDownloadStep(
      messageId,
      "Récupération du média depuis WhatsApp",
      () => message.downloadMediaStream({ chunkSize: 1024 * 1024 }),
    );
    if (!media) {
      console.warn(`Média indisponible pour le message ${messageId}.`);
      return "unavailable";
    }

    try {
      const fileName = `${safeFileName(messageId)}_${safeFileName(
        media.filename || "fichier",
      )}`;
      console.info(
        `[Téléchargement ${messageId}] Média reçu : ${media.filename || "fichier"} (${media.mimetype}).`,
      );
      const content = await logDownloadStep(
        messageId,
        "Lecture du flux média",
        () => readMedia(media),
      );
      console.info(
        `[Téléchargement ${messageId}] Taille du média : ${content.length} octets.`,
      );
      const subject = await logDownloadStep(
        messageId,
        "Classification du fichier",
        () => classifyMedia(media, content),
      );
      const key = `${subject ?? "rangeLate"}/${fileName}`;
      const bucketName = await logDownloadStep(
        messageId,
        "Lecture de la configuration du bucket R2",
        async () => getR2BucketName(),
      );

      const alreadyExists = await logDownloadStep(
        messageId,
        `Vérification de l'objet R2 ${key}`,
        () => objectExists(bucketName, key),
      );
      if (alreadyExists) {
        console.info(
          `[Téléchargement ${messageId}] Objet déjà présent dans R2 : ${key}.`,
        );
        return "already-exists";
      }

      await logDownloadStep(
        messageId,
        `Envoi de l'objet vers R2 ${key}`,
        () => saveFile(media, content, bucketName, key),
      );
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
