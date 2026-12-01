import type { createBot } from 'libs/telegram';
import type { Message } from 'models';

const drawDateFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh',
  weekday: 'short',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const prizes = [
  { key: 'db', label: 'Đặc biệt', count: 1, digits: 6 },
  { key: 'g1', label: 'Giải nhất', count: 1, digits: 5 },
  { key: 'g2', label: 'Giải nhì', count: 1, digits: 5 },
  { key: 'g3', label: 'Giải ba', count: 2, digits: 5 },
  { key: 'g4', label: 'Giải tư', count: 7, digits: 5 },
  { key: 'g5', label: 'Giải năm', count: 1, digits: 4 },
  { key: 'g6', label: 'Giải sáu', count: 3, digits: 4 },
  { key: 'g7', label: 'Giải bảy', count: 1, digits: 3 },
  { key: 'g8', label: 'Giải tám', count: 1, digits: 2 },
];

const formatStation = (name: string, data: Record<string, unknown>) => {
  const lines = [name];
  for (const prize of prizes) {
    const numbers = data[prize.key];
    if (!Array.isArray(numbers) || numbers.length !== prize.count || numbers.some(number =>
      typeof number !== 'string' || number.length !== prize.digits || !/^\d+$/.test(number)
    )) return;
    lines.push(`${prize.label}: ${numbers.join(' · ')}`);
  }
  return lines.join('\n');
};

type ApiDraw = { date: string; cityName?: string; data?: Record<string, unknown> };

const getApiResults = async (date: string, expectedStations: number) => {
  const signal = AbortSignal.timeout(5_000);
  const getDraw = async (path: string) => {
    const response = await fetch(`https://api.xosovnm.net/api/lottery/${path}?${new URLSearchParams({ date })}`, { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const body = await response.json<{ success?: boolean; data?: ApiDraw[] | null }>();
    if (body.success === false) throw new Error('Xổ Số VN returned an error');
    return body.data?.find(draw => draw.date === date);
  };

  const names = (await getDraw('region/mien-nam'))?.data?.city;
  if (!Array.isArray(names) || names.length !== expectedStations ||
    !names.every((name): name is string => typeof name === 'string' && name.trim() !== '')) return;

  const stations = names.map(name => {
    const slug = name.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '')
      .replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    return { name, slug: /^(tp|thanh-pho)-(ho-chi-minh|hcm)$/.test(slug) ? 'tp-hcm' : slug };
  });
  if (new Set(stations.map(station => station.slug)).size !== expectedStations) return;

  const results = await Promise.all(stations.map(async ({ name, slug }) => {
    // The regional API flattens prize arrays across stations. The city endpoint identifies the station explicitly.
    const draw = await getDraw(`city/${slug}`);
    if (draw?.cityName !== slug || !draw.data) return;
    return formatStation(name, draw.data);
  }));
  if (results.every(Boolean)) return results.join('\n\n');
};

export const getLotteryMessage = async (now = new Date()): Promise<string> => {
  const { day, month, year, weekday } = Object.fromEntries(
    drawDateFormat.formatToParts(now).map(({ type, value }) => [type, value]),
  );
  const date = `${day}/${month}/${year}`;
  const header = `🎟 KẾT QUẢ XỔ SỐ MIỀN NAM · ${date}`;
  try {
    const results = await getApiResults(date, weekday === 'Sat' ? 4 : 3);
    if (results) return `${header}\n\n${results}\n\nNguồn: Xổ Số VN · https://www.xosovnm.net/`;
    return `${header}\n\nChưa có kết quả đầy đủ. Bạn có thể dùng /xs để kiểm tra lại sau.`;
  } catch (error) {
    console.error('Lottery results request failed for Xổ Số VN', error);
    return `${header}\n\nChưa truy cập được API Xổ Số VN. Bạn có thể dùng /xs để thử lại sau.`;
  }
};

export const onLotteryMessage = async (bot: ReturnType<typeof createBot>, msg: Message) =>
  bot.sendMessage(msg.chat.id, await getLotteryMessage(), {
    reply_to_message_id: msg.message_id,
    message_thread_id: msg.message_thread_id,
    link_preview_options: { is_disabled: true },
  });
