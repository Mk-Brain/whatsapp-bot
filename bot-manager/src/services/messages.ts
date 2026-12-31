import type * as WAWebJS from "whatsapp-web.js";

const repliedMessageIds: Set<string> = new Set();

async function replyToMessage(message: WAWebJS.Message) {
  if (
    message.fromMe ||
    message.from === "status@broadcast" ||
    message.from.endsWith("@g.us")
  ) {
    return;
  }

  const body = message.body.trim().toLocaleLowerCase();
  const replies: Record<string, string> = {
    salut: "salut! Comment ça va?",
    bonjour: "bonjour! Comment ça va?",
    yo: "yep",
  };
  const reply = replies[body];
  const messageId = message.id._serialized;

  if (!reply || repliedMessageIds.has(messageId)) {
    return;
  }

  repliedMessageIds.add(messageId);
  try {
    await message.reply(reply);
  } catch (error) {
    console.error("Impossible d’envoyer la réponse :", error);
  }
}

module.exports = { replyToMessage };