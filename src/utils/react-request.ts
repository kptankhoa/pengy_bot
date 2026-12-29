// Runs on lowercased, accent-free text so "thả" and "tha" both match.
const SEND_REACTION = /\b(?:tha|gui|nem|quang|phang|cho|send|drop|throw|give|react)\b.{0,20}\b(?:stickers?|nhan dan|emojis?|cam xuc|reactions?)\b|\btha tim\b/;
// A bare "react" could be about the library, so it needs a request word after it or must end the message
const REACT = /\breact\b(?:[\s!.?]*$| (?:di|to|cai|tin|giup|coi|nao|phat|this|that|it|please)\b)/;

export const getReactRequest = (text: string): 'sticker' | 'emoji' | undefined => {
  const plain = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
  if (plain.startsWith('/') || !(SEND_REACTION.test(plain) || REACT.test(plain))) return;
  return /\b(?:stickers?|nhan dan)\b/.test(plain) ? 'sticker' : 'emoji';
};
