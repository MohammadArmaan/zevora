import type { ChatBotSettings, ConversationDto, UpdateGroupInput } from '@zevora/contracts';
import { conversationDtoSchema } from '@zevora/contracts';
import { api } from '@/lib/api/client';

const base = (conversationId: string) => `/conversations/${conversationId}`;

export const groupsApi = {
  update: (conversationId: string, input: UpdateGroupInput): Promise<ConversationDto> =>
    api(base(conversationId), { method: 'PATCH', body: input, schema: conversationDtoSchema }),
  addMembers: (conversationId: string, memberIds: string[]) =>
    api(`${base(conversationId)}/members`, { method: 'POST', body: { memberIds } }),
  /** Removing yourself is leaving. */
  removeMember: (conversationId: string, userId: string) =>
    api(`${base(conversationId)}/members/${userId}`, { method: 'DELETE' }),
  setRole: (conversationId: string, userId: string, role: 'ADMIN' | 'MEMBER') =>
    api(`${base(conversationId)}/members/${userId}`, { method: 'PATCH', body: { role } }),
  setBotSettings: (conversationId: string, botId: string, input: ChatBotSettings) =>
    api(`${base(conversationId)}/bot-settings/${botId}`, { method: 'PUT', body: input }),
};
