// Telegram Bot API client for stock channel posting (Node-only).
import fs from 'node:fs';

const API_BASE = 'https://api.telegram.org/bot';

const scrub = (message, token) =>
  token ? String(message).split(String(token)).join('[token]') : String(message);

export async function telegramApi(token, method, payload, timeoutMs = 15000) {
  const url = `${API_BASE}${token}/${method}`;
  const init = { method: 'POST', signal: AbortSignal.timeout(timeoutMs) };
  if (payload instanceof FormData) {
    init.body = payload;
  } else {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(payload || {});
  }
  let res;
  try {
    res = await fetch(url, init);
  } catch (err) {
    const reason = err?.name === 'TimeoutError' ? 'timed out' : 'network error';
    throw new Error(`Telegram request failed: ${reason}`);
  }
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON response */
  }
  if (!res.ok || body?.ok === false) {
    const message = body?.description || `Telegram error ${res.status}`;
    throw new Error(scrub(message, token));
  }
  return body?.result;
}

export async function checkTelegramChannel({ token, chatId }) {
  await telegramApi(token, 'getMe', {});
  const chat = await telegramApi(token, 'getChat', { chat_id: chatId });
  if (chat?.type !== 'channel') {
    throw new Error("That chat is not a Telegram channel. Use the channel's @username or numeric id.");
  }
  return { title: chat.title || '', username: chat.username || '' };
}

export async function sendTelegramProduct({ token, chatId, post, imagePath }) {
  if (post?.mode === 'photo' && imagePath) {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    form.append('caption', post.text);
    const bytes = fs.readFileSync(imagePath);
    form.append('photo', new Blob([bytes], { type: 'image/jpeg' }), 'product.jpg');
    return telegramApi(token, 'sendPhoto', form);
  }
  return telegramApi(token, 'sendMessage', { chat_id: chatId, text: post?.text ?? '' });
}
