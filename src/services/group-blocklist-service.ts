import { doc, getDoc, runTransaction } from 'firebase/firestore/lite';
import { collectionName } from 'const/firebase';
import { db } from 'libs/firebase';

export interface BlockedMember {
  userId: number;
  name?: string;
  username?: string;
  banOnBannedKeyword?: boolean;
  banOnEmoji?: boolean;
  blockCommands?: boolean;
}

export type BlocklistSetting = 'banOnBannedKeyword' | 'banOnEmoji' | 'blockCommands';

export const isBlocklistSettingEnabled = (member: BlockedMember, setting: BlocklistSetting) =>
  setting === 'banOnEmoji' ? member.banOnEmoji === true : member[setting] !== false;

const getBlocklistDoc = (chatId: number) => doc(db, collectionName.group_blocklists, String(chatId));
const cache = new Map<number, { expiresAt: number; members: BlockedMember[] }>();

const readMembers = (members: unknown): BlockedMember[] => Array.isArray(members)
  ? members.filter((member): member is BlockedMember =>
    !!member && typeof member === 'object' && Number.isSafeInteger((member as BlockedMember).userId))
  : [];

export const getGroupBlocklist = async (chatId: number): Promise<BlockedMember[]> => {
  const cached = cache.get(chatId);
  if (cached && cached.expiresAt > Date.now()) return [...cached.members];
  const snapshot = await getDoc(getBlocklistDoc(chatId));
  const members = readMembers(snapshot.data()?.members);
  if (cache.get(chatId) === cached) {
    cache.set(chatId, { expiresAt: Date.now() + 30_000, members });
  }
  return [...members];
};

const changeBlocklist = async <T>(chatId: number, change: (members: BlockedMember[]) => T | undefined) => {
  const ref = getBlocklistDoc(chatId);
  const result = await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(ref);
    const members = readMembers(snapshot.data()?.members);
    const changed = change(members);
    if (changed !== undefined) transaction.set(ref, { members }, { merge: true });
    return changed;
  });
  cache.set(chatId, { expiresAt: 0, members: [] });
  return result;
};

export const addGroupBlockedMember = async (chatId: number, member: BlockedMember): Promise<boolean> => {
  // Firestore rejects `undefined` fields. A user added by ID has no profile
  // metadata, so only persist the fields that are actually available.
  const normalizedMember: BlockedMember = {
    userId: member.userId,
    ...(member.name !== undefined ? { name: member.name } : {}),
    ...(member.username !== undefined ? { username: member.username } : {}),
    banOnBannedKeyword: member.banOnBannedKeyword ?? true,
    banOnEmoji: member.banOnEmoji ?? false,
    blockCommands: member.blockCommands ?? true,
  };
  return (await changeBlocklist(chatId, members => {
    if (members.some(item => item.userId === member.userId)) return;
    members.push(normalizedMember);
    return true;
  })) ?? false;
};

export const toggleGroupBlockedMemberSetting = (chatId: number, userId: number, setting: BlocklistSetting) =>
  changeBlocklist(chatId, members => {
    const index = members.findIndex(member => member.userId === userId);
    if (index < 0) return;
    const member = members[index];
    const updated = { ...member, [setting]: !isBlocklistSettingEnabled(member, setting) };
    members[index] = updated;
    return updated;
  });

export const removeGroupBlockedMember = async (chatId: number, userId: number): Promise<boolean> => {
  return (await changeBlocklist(chatId, members => {
    const remaining = members.filter(member => member.userId !== userId);
    if (remaining.length === members.length) return;
    members.splice(0, members.length, ...remaining);
    return true;
  })) ?? false;
};
