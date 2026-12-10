import {
  callNotesDtoSchema,
  callNotesStateSchema,
  callNotesSummarySchema,
} from '@zevora/contracts';
import { api } from '@/lib/api/client';

export const notesKey = (conversationId: string) => ['call-notes', conversationId] as const;

const path = (conversationId: string) => `/conversations/${conversationId}/call-notes`;

export const notesApi = {
  state: (conversationId: string) => api(path(conversationId), { schema: callNotesStateSchema }),
  start: (conversationId: string, botId: string) =>
    api(path(conversationId), { method: 'POST', body: { botId }, schema: callNotesDtoSchema }),
  consent: (conversationId: string, agree: boolean) =>
    api(`${path(conversationId)}/consent`, {
      method: 'PUT',
      body: { agree },
      schema: callNotesDtoSchema,
    }),
  audio: (conversationId: string, audio: Blob, at: number) => {
    const form = new FormData();
    form.append('at', String(at));
    form.append('audio', audio, 'speech');
    return api(`${path(conversationId)}/audio`, { method: 'POST', body: form });
  },
  soFar: (conversationId: string) =>
    api(`${path(conversationId)}/summary`, { method: 'POST', schema: callNotesSummarySchema }),
  stop: (conversationId: string) => api(path(conversationId), { method: 'DELETE' }),
};
