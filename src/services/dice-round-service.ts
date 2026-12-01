import { doc, runTransaction, setDoc } from 'firebase/firestore/lite';
import { collectionName } from 'const/firebase';
import { telegramToken } from 'const/settings';
import { db } from 'libs/firebase/firebase';

const botId = telegramToken.split(':')[0];
const roundRef = (chatId: number, userId: number) =>
  doc(db, collectionName.dice_rounds, `${botId}_${chatId}_${userId}`);

export const startDiceRound = async (chatId: number, userId: number) => {
  const id = crypto.randomUUID();
  await setDoc(roundRef(chatId, userId), { id });
  return id;
};

export const claimDiceRound = (chatId: number, userId: number, id: string) => {
  const ref = roundRef(chatId, userId);
  return runTransaction(db, async (transaction) => {
    const round = await transaction.get(ref);
    if (round.data()?.id !== id) return false;
    transaction.delete(ref);
    return true;
  });
};
