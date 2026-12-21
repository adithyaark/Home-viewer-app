const KEY = "hc.telegram";

export function loadTelegramSettings() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}

export function saveTelegramSettings(data) {
  localStorage.setItem(KEY, JSON.stringify({
    botToken: data.botToken.trim(),
    chatId: data.chatId.trim(),
  }));
}

function endpoint(token, method) {
  return `https://api.telegram.org/bot${encodeURIComponent(token)}/${method}`;
}

async function telegramRequest(token, method, body) {
  const response = await fetch(endpoint(token, method), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  let result;
  try { result = await response.json(); }
  catch { throw new Error(`Telegram returned HTTP ${response.status}.`); }
  if (!response.ok || !result.ok) {
    throw new Error(result.description || `Telegram returned HTTP ${response.status}.`);
  }
  return result;
}

async function telegramUpload(token, method, form) {
  const response = await fetch(endpoint(token, method), {
    method: "POST",
    body: form,
  });
  let result;
  try { result = await response.json(); }
  catch { throw new Error(`Telegram returned HTTP ${response.status}.`); }
  if (!response.ok || !result.ok) {
    throw new Error(result.description || `Telegram returned HTTP ${response.status}.`);
  }
  return result;
}

export async function sendTelegramMessage(text, settings = loadTelegramSettings()) {
  if (!settings.botToken || !settings.chatId) {
    throw new Error("Telegram bot token and chat ID are not configured.");
  }
  await telegramRequest(settings.botToken, "sendMessage", {
    chat_id: settings.chatId,
    text,
    disable_web_page_preview: true,
  });
}

export async function sendTelegramPhoto(blob, caption, settings = loadTelegramSettings()) {
  if (!settings.botToken || !settings.chatId) {
    throw new Error("Telegram bot token and chat ID are not configured.");
  }
  const form = new FormData();
  form.append("chat_id", settings.chatId);
  form.append("caption", caption);
  form.append("photo", blob, "home-camera.jpg");
  await telegramUpload(settings.botToken, "sendPhoto", form);
}

export async function testTelegram(settings) {
  if (!settings.botToken || !settings.chatId) {
    throw new Error("Enter a bot token and chat ID.");
  }
  const me = await telegramRequest(settings.botToken, "getMe", {});
  await sendTelegramMessage(
    `Home Camera Telegram test from @${me.result.username || "your bot"}.`,
    settings,
  );
}
