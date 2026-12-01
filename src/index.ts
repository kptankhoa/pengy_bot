import { handleUpdate, runMuteRestores } from 'libs/chatbot';
import { webhookSecret } from 'const/settings';
import { PRICE_ALERT_CHAT_ID, PRICE_ALERT_TOPIC_ID } from 'const/chat';
import { createBot } from 'libs/telegram';
import { getPriceMessage } from 'libs/message-handler/price-message-handler';
import { getLotteryMessage } from 'libs/message-handler/lottery-message-handler';

const bot = createBot();

const postLotteryResults = async (scheduledTime: number) => {
  // Both Workers use the same cron configuration. Let the primary Telegram bot publish the bulletin.
  const { username } = await bot.getMe();
  if (username.toLowerCase() !== 'pengy_bot') return;

  const message = await getLotteryMessage(new Date(scheduledTime));
  await bot.sendMessage(PRICE_ALERT_CHAT_ID, message, {
    message_thread_id: PRICE_ALERT_TOPIC_ID,
    link_preview_options: { is_disabled: true },
  });
};

export default {
  async fetch(request: Request, _env: unknown, ctx: ExecutionContext) {
    // Set via setWebhook's secret_token; an unset WEBHOOK_SECRET rejects everything.
    if (!webhookSecret || request.method !== 'POST' || request.headers.get('x-telegram-bot-api-secret-token') !== webhookSecret) {
      return new Response('forbidden', { status: 403 });
    }
    const update = await request.json<Parameters<typeof handleUpdate>[0]>();
    // Ack immediately so Telegram doesn't retry while the LLM is thinking.
    ctx.waitUntil(handleUpdate(update).catch(console.error));
    return new Response('ok');
  },
  async scheduled(controller: ScheduledController, _env: unknown, ctx: ExecutionContext) {
    if (controller.cron === '* * * * *') {
      return ctx.waitUntil(runMuteRestores().catch(console.error));
    }
    if (controller.cron === '0 10 * * *') {
      return ctx.waitUntil(postLotteryResults(controller.scheduledTime));
    }
    ctx.waitUntil(getPriceMessage()
      .then((message) => bot.sendMessage(PRICE_ALERT_CHAT_ID, message, { message_thread_id: PRICE_ALERT_TOPIC_ID }))
      .catch((error) => console.error('Daily price notification failed', error)));
  }
};
