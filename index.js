require("dotenv").config();

const { Client, LocalAuth } = require("whatsapp-web.js");
const qrcode = require("qrcode-terminal");
const fs = require("node:fs/promises");
const path = require("node:path");
const readline = require("node:readline/promises");

let groupId = process.env.WHATSAPP_GROUP_ID?.trim() || "";
const downloadsPath = path.join(__dirname, "downloads");
const messagesBeingDownloaded = new Set();

function safeFileName(value) {
  const fileName = path
    .basename(String(value).replace(/\\/g, "/"))
    .replace(/[<>:"|?*\x00-\x1f]/g, "_")
    .trim();

  return fileName && fileName !== "." && fileName !== ".."
    ? fileName
    : "fichier";
}

function showDownloadProgress(current, total, stats) {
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

async function downloadGroupMedia(message, groupFolder) {
  const messageId = message.id._serialized;
  if (!message.hasMedia) {
    return "no-media";
  }
  if (messagesBeingDownloaded.has(messageId)) {
    return "in-progress";
  }

  messagesBeingDownloaded.add(messageId);
  try {
    const media = await message.downloadMedia();
    if (!media) {
      console.warn(`Média indisponible pour le message ${messageId}.`);
      return "unavailable";
    }

    const fileName = `${safeFileName(messageId)}_${safeFileName(
      media.filename || "fichier",
    )}`;
    const filePath = path.join(groupFolder, fileName);

    try {
      await fs.writeFile(filePath, Buffer.from(media.data, "base64"), {
        flag: "wx",
      });
      return "downloaded";
    } catch (error) {
      if (error.code === "EEXIST") {
        return "already-exists";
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

// Create a new client instance
const client = new Client({
  authStrategy: new LocalAuth({
    dataPath: "./.wwebjs_auth",
  }),
  puppeteer: {
    executablePath: "/usr/bin/google-chrome",
    headless: process.env.WHATSAPP_HEADLESS !== "false",
    protocolTimeout: 300000,
  },
});

// When the client is ready, run this code (only once)
client.once("ready", async () => {
  console.log("Client prêt ! WhatsApp est connecté.");

  try {
    const chats = await client.getChats();
    const groups = chats.filter((chat) => chat.isGroup);

    if (groups.length === 0) {
      console.error("Aucun groupe WhatsApp disponible dans cette session.");
      return;
    }

    if (!groupId) {
      console.log("Groupes disponibles :");
      groups.forEach((group) =>
        console.log(`${group.name} : ${group.id._serialized}`),
      );

      if (!process.stdin.isTTY) {
        console.error(
          "Terminal interactif indisponible. Relancez avec WHATSAPP_GROUP_ID='identifiant-du-groupe'.",
        );
        return;
      }

      const prompt = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      try {
        groupId = (
          await prompt.question(
            "Entre l’identifiant du groupe à télécharger : ",
          )
        ).trim();
      } finally {
        prompt.close();
      }
    }

    const group = groups.find((chat) => chat.id._serialized === groupId);
    if (!group) {
      console.error(`Identifiant de groupe introuvable : ${groupId}`);
      return;
    }

    const groupFolder = path.join(downloadsPath, safeFileName(group.name));
    await fs.mkdir(groupFolder, { recursive: true });
    console.log(
      `Récupération des fichiers disponibles de « ${group.name} »...`,
    );

    const messages = await group.fetchMessages({ limit: Infinity });
    const mediaMessages = messages.filter((message) => message.hasMedia);
    console.log(
      `${messages.length} messages analysés ; ${mediaMessages.length} contiennent un média.`,
    );
    const stats = {
      downloaded: 0,
      alreadyExists: 0,
      unavailable: 0,
      failed: 0,
    };

    if (mediaMessages.length === 0) {
      console.log("Aucun fichier média dans l’historique accessible.");
    } else {
      showDownloadProgress(0, mediaMessages.length, stats);
      for (let index = 0; index < mediaMessages.length; index += 1) {
        const result = await downloadGroupMedia(
          mediaMessages[index],
          groupFolder,
        );
        if (result === "downloaded") stats.downloaded += 1;
        if (result === "already-exists" || result === "in-progress") {
          stats.alreadyExists += 1;
        }
        if (result === "unavailable") stats.unavailable += 1;
        if (result === "failed") stats.failed += 1;
        showDownloadProgress(index + 1, mediaMessages.length, stats);
      }
    }
    console.log("Récupération de l’historique terminée.");
  } catch (error) {
    console.error("Impossible de préparer/récupérer le groupe :", error);
  }
});

client.on("authenticated", () => {
  console.log("Authentification réussie.");
});

client.on("auth_failure", (message) => {
  console.error("Échec de l'authentification :", message);
});

// When the client received QR-Code
client.on("qr", (qr) => {
  console.log(
    "QR Code reçu, veuillez le scanner avec votre application WhatsApp.",
  );
  qrcode.generate(qr, { small: true });
});

// Listening to all incoming messages
client.on("message", (message) => {
  console.log("De: " + message.from);
  console.log(message.body);
});

client.on("message", async (message) => {
  if (!groupId || message.from !== groupId || !message.hasMedia) {
    return;
  }

  try {
    const group = await client.getChatById(groupId);
    const groupFolder = path.join(downloadsPath, safeFileName(group.name));
    await fs.mkdir(groupFolder, { recursive: true });
    console.log(
      `Nouveau fichier détecté dans « ${group.name} »; téléchargement...`,
    );
    const result = await downloadGroupMedia(message, groupFolder);
    if (result === "downloaded") {
      console.log(`Nouveau fichier téléchargé dans « ${group.name} ».`);
    }
  } catch (error) {
    console.error("Impossible d’enregistrer le fichier du groupe :", error);
  }
});

client.on("message", async (message) => {
  try {
    if (message.fromMe) {
      return;
    }
    if (message.from === "status@broadcast") {
      return;
    }
    if (message.body.trim().toLocaleLowerCase() === "salut") {
      await message.reply("salut! Comment ça va?");
    }
    if (message.body.trim().toLocaleLowerCase() === "bonjour") {
      await message.reply("bonjour! Comment ça va?");
    }
    if (message.body.trim().toLocaleLowerCase() === "yo") {
      await message.reply("yo");
    }
  } catch (error) {
    console.error("Impossible d’envoyer la réponse :", error);
  }
});

client.on("disconnected", (reason) => {
  console.warn("Déconnecté de WhatsApp :", reason);
});

async function start() {
  await client.initialize();
}

start();
