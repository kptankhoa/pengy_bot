import { getBlocklistName, muteGroupBlocklist } from 'libs/chatbot/moderation-handler';
import { createBot } from 'libs/telegram';
import { Message, MessageType } from 'models';
import { claimDiceRound, startDiceRound } from 'services/dice-round-service';
import { splitText } from 'utils/split-text';

type Bot = ReturnType<typeof createBot>;
type DiceCallback = {
  id: string;
  data?: string;
  from?: { id: number };
  message?: { message_id: number; message_thread_id?: number; chat: { id: number; type?: string } };
};

export const onDiceMessage = async (bot: Bot, msg: Message) => {
  const options = { reply_to_message_id: msg.message_id, message_thread_id: msg.message_thread_id };
  if (msg.chat.type === MessageType.PRIVATE) {
    return bot.sendMessage(msg.chat.id, 'Dùng /dice trong nhóm để chơi chẵn lẻ.', options);
  }

  const roundId = await startDiceRound(msg.chat.id, msg.from.id);
  const prefix = `dice:${msg.from.id}:${roundId}`;
  return bot.sendMessage(msg.chat.id, '🎲 Chọn Chẵn hoặc Lẻ. Đoán đúng thì blocklist của nhóm bị hạn chế nhắn tin 5 phút.', {
    ...options,
    reply_markup: { inline_keyboard: [[
      { text: 'Chẵn', callback_data: `${prefix}:even` },
      { text: 'Lẻ', callback_data: `${prefix}:odd` },
    ]] },
  });
};

export const onDiceCallback = async (bot: Bot, callback: DiceCallback) => {
  const { message, from } = callback;
  const match = callback.data?.match(/^dice:(\d{1,16}):([a-f0-9-]{36}):(even|odd)$/);
  const alert = (text: string) => bot.answerCallbackQuery(callback.id, { text, show_alert: true });
  if (!message || !from || !match || !['group', 'supergroup'].includes(message.chat.type ?? '')) {
    return alert('Nút xúc xắc không hợp lệ.');
  }
  const [, ownerId, roundId, guess] = match;
  if (String(from.id) !== ownerId) return alert('Chỉ người mở ván mới được chọn.');

  const chatId = message.chat.id;
  const messageId = message.message_id;
  try {
    if (!(await claimDiceRound(chatId, from.id, roundId))) {
      return alert('Ván này đã đóng. Dùng /dice để chơi ván mới.');
    }
  } catch (error) {
    console.error('Failed to claim dice round', error);
    return alert('Chưa lấy được ván xúc xắc. Vui lòng bấm lại.');
  }
  await bot.answerCallbackQuery(callback.id);

  let value: number;
  try {
    ({ dice: { value } } = await bot.sendDice(chatId, {
      message_thread_id: message.message_thread_id,
      reply_parameters: { message_id: messageId },
    }));
  } catch (error) {
    console.error('Failed to roll dice', error);
    return bot.editMessageText(chatId, messageId, 'Không tung được xúc xắc. Dùng /dice để chơi lại.', {
      reply_markup: { inline_keyboard: [] },
    });
  }

  const parity = value % 2 === 0 ? 'even' : 'odd';
  const correct = parity === guess;
  const result = `🎲 Xúc xắc ra ${value} (${parity === 'even' ? 'chẵn' : 'lẻ'}). ${correct ? 'Đoán đúng!' : 'Đoán sai!'}`;
  const detail = correct ? await applyDiceMute(chatId) : 'Hên đấy, xém thì khóa mõm';
  const [first, ...rest] = splitText(`${result}\n${detail}`);
  await bot.editMessageText(chatId, messageId, first, { reply_markup: { inline_keyboard: [] } });
  for (const chunk of rest) {
    await bot.sendMessage(chatId, chunk, { message_thread_id: message.message_thread_id });
  }
};

const applyDiceMute = async (chatId: number) => {
  try {
    const { total, mutedMembers } = await muteGroupBlocklist(chatId);
    if (!total) return 'Blocklist nhóm đang trống.';
    if (!mutedMembers.length) return 'Bot không hạn chế được thành viên nào trong blocklist.';
    return `Đã khóa mõm ${mutedMembers.map(getBlocklistName).join(', ')}!`;
  } catch (error) {
    console.error('Failed to apply dice mute', error);
    return 'Không thể áp dụng hạn chế cho blocklist.';
  }
};
