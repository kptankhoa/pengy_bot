import { STICKER_SET, telegramToken } from 'const/settings';
import { Message, RoleEnum } from 'models';
import { handleTextMessage } from 'libs/message-handler';
import { NOTI_GROUP_ID, pepeStickerMap } from 'const/chat';
import { Sticker } from 'models/sticker';
import {
  checkChatIdExist,
  ensureChatConfig,
  loadChatConfigs,
} from 'libs/firebase';
import { addNewMessage, getGroupBlocklist, loadChatBots, pickReaction, setBotReplyIdMode } from 'services';
import { createBot } from 'libs/telegram';
import { cached } from 'utils/cache-util';
import { getReactRequest } from 'utils/react-request';
import {
  handleBlockedUserEmoji,
  handleBlockedUserMessage,
  handleModerationCommand,
  runMuteRestores,
} from 'libs/chatbot/moderation-handler';
import { onBlocklistCallback } from 'libs/message-handler/blocklist-message-handler';
import { onDiceCallback } from 'libs/message-handler/dice-message-handler';

const bot = createBot();
export { runMuteRestores };

// Bot tokens are "<bot id>:<secret>"
const botId = telegramToken.split(':')[0];

const loadStickers = cached(async () => {
  const res = await bot.getStickerSet(STICKER_SET);
  [...(res?.stickers || [])]
    .reverse()
    .forEach((sticker: Sticker) => pepeStickerMap.set(sticker.emoji, sticker.file_id));
}, 60 * 60_000);

const notifyNewChatId = async (msg: Message) => {
  const chatId = msg.chat.id;
  if (!(await checkChatIdExist(chatId))) {
    const newMsgNoti = 'Mới có chat mới';
    const json = JSON.stringify(msg, null, 2);
    await bot.sendMessage(NOTI_GROUP_ID, `${newMsgNoti}\n${json}`, {
      entities: [{ offset: newMsgNoti.length + 1, length: json.length, type: 'code' }],
    });
  }
};

interface CallbackQuery {
  id: string;
  data?: string;
  from?: { id: number };
  message?: { message_id: number; message_thread_id?: number; chat: { id: number; type?: string }; reply_to_message?: Message };
}

// Per-isolate guard against double taps on the same retry button
const retrying = new Set<number>();

export const handleUpdate = async (update: { message?: Message; edited_message?: Message; callback_query?: CallbackQuery }) => {
  const callback = update.callback_query;
  if (callback?.data === 'retry') {
    await bot.answerCallbackQuery(callback.id);
    const failedReply = callback.message;
    const original = failedReply?.reply_to_message;
    if (!failedReply || !original?.text || retrying.has(failedReply.message_id)) {
      return;
    }
    retrying.add(failedReply.message_id);
    await bot.deleteMessage(failedReply.chat.id, failedReply.message_id);
    return run(original);
  }
  if (callback?.data?.startsWith('bl:')) {
    return onBlocklistCallback(bot, callback);
  }
  if (callback?.data?.startsWith('dice:')) {
    return onDiceCallback(bot, callback);
  }
  if (update.message?.text) {
    return run(update.message);
  }
  const message = update.edited_message ?? update.message;
  if (message && message.chat.type !== 'private' && (message.text || message.caption)) {
    return handleBlockedUserEmoji(message, await getGroupBlocklist(message.chat.id));
  }
};

const REACTION_COOLDOWN_MS = 3 * 60_000;
// Share of judged messages that may get a sticker instead of an emoji reaction
const STICKER_CHANCE = 0.2;
// shortcut: per-isolate cooldown, move to Firestore if reactions come too often
const lastReactionAt = new Map<number, number>();

const reactToMessage = async (msg: Message, request?: ReturnType<typeof getReactRequest>) => {
  const chatId = msg.chat.id;
  const onCooldown = () => !request && Date.now() - (lastReactionAt.get(chatId) ?? 0) < REACTION_COOLDOWN_MS;
  // Very short messages ("ok", "haha") aren't worth an LLM call
  if ((!request && msg.text.trim().length < 10) || onCooldown()) return;
  // "react to this" sent as a reply is about the replied-to message, unless that is the bot's own
  // or the topic header Telegram attaches to every topic message
  const replied = msg.reply_to_message;
  const subject = request && replied && !replied.forum_topic_created && String(replied.from?.id) !== botId ? replied : undefined;
  const messageId = subject?.message_id ?? msg.message_id;
  const text = subject ? `Request: ${msg.text.slice(0, 200)}\nMessage to react to: ${subject.text ?? subject.caption ?? '(no text)'}` : msg.text;
  const useSticker = request ? request === 'sticker' : Math.random() < STICKER_CHANCE;
  if (useSticker) await loadStickers().catch(console.error);
  const emoji = await pickReaction(text, useSticker ? [...pepeStickerMap.keys()] : [], !!request);
  // Another message may have got a reaction while the LLM was thinking
  if (!emoji || onCooldown()) return;
  lastReactionAt.set(chatId, Date.now());
  const stickerId = useSticker && pepeStickerMap.get(emoji);
  const target = `${stickerId ? 'with sticker ' : ''}${emoji} to message ${messageId} in ${chatId}`;
  let stickerMessageId: number | undefined;
  try {
    if (stickerId) {
      const sent: Message = await bot.sendSticker(chatId, stickerId, { reply_to_message_id: messageId });
      stickerMessageId = sent.message_id;
    } else {
      await bot.setMessageReaction(chatId, messageId, emoji);
    }
    console.log(`reacted ${target}`);
  } catch (error: any) {
    // error.message carries Telegram's own description
    console.error(`failed to react ${target}: ${error.message}`);
    return;
  }
  // Give the default character the context, so it can follow up when someone replies
  const { from, text: subjectText, caption } = subject ?? msg;
  const now = Date.now();
  await Promise.all([
    addNewMessage(chatId, 'pengy', messageId, {
      name: from?.username || from?.first_name || '',
      content: subjectText ?? caption ?? '(no text)',
      role: RoleEnum.USER
    }, now),
    // A bare emoji is also how the character's own sticker replies are stored; reactions have no message id
    addNewMessage(chatId, 'pengy', stickerMessageId ?? `${messageId}_reaction`, { name: 'pengy', content: emoji, role: RoleEnum.ASSISTANT }, now + 1),
    stickerMessageId && setBotReplyIdMode(chatId, stickerMessageId, 'pengy')
  ]);
};

const run = async (msg: Message) => {
  console.log(
    `user ${msg.from?.id} (@${msg.from?.username || msg.from?.first_name}) in ${msg.chat.type} ${msg.chat.id}`,
  );
  if (await handleModerationCommand(msg)) return;
  const groupBlockedUsers = msg.chat.type === 'private' ? [] : await getGroupBlocklist(msg.chat.id);
  if (await handleBlockedUserEmoji(msg, groupBlockedUsers)) return;
  if (await handleBlockedUserMessage(msg, groupBlockedUsers)) return;

  const isForBot =
    msg.chat.type === 'private' || msg.text.startsWith('/') || String(msg.reply_to_message?.from?.id) === botId;
  // Also matches a username mention such as @pengy_bot
  const reactRequest = isForBot || /(?:\b|_)bot\b/i.test(msg.text) ? getReactRequest(msg.text) : undefined;
  if (reactRequest) return reactToMessage(msg, reactRequest);
  // As admin the bot sees every group message; like privacy mode, only answer commands and replies to the bot.
  // The rest may get an emoji reaction.
  if (msg.chat.type !== 'private' && !isForBot) {
    return reactToMessage(msg);
  }
  const stopTyping = bot.startTyping(msg.chat.id);
  try {
    await processMessage(msg);
  } finally {
    stopTyping();
  }
};

const processMessage = async (msg: Message) => {
  await Promise.all([
    loadChatBots(),
    loadChatConfigs(),
    loadStickers().catch(console.error),
    notifyNewChatId(msg).catch(console.error),
  ]);
  await ensureChatConfig(msg.chat.id);
  await handleTextMessage(bot, msg);
};
