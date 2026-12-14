import {
  gifListSchema,
  memeFeedSchema,
  memeListSchema,
  messageDtoSchema,
  stickerListSchema,
} from '@zevora/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, apiBlob } from '@/lib/api/client';
import { sendFiles, stageFile } from './actions';
import { applyMessageToList, insertMessage } from './cache';

export const funApi = {
  stickers: () => api('/stickers', { schema: stickerListSchema }),
  uploadSticker: (file: File) => {
    const form = new FormData();
    form.set('file', file, file.name);
    return api('/stickers', { method: 'POST', body: form, schema: stickerListSchema });
  },
  keepSticker: (messageId: string) =>
    api('/stickers/from-message', { method: 'POST', body: { messageId } }),
  removeSticker: (id: string) => api(`/stickers/${id}`, { method: 'DELETE' }),
  memes: () => api('/fun/memes', { schema: memeListSchema }),
  memeFeed: (sub: string) =>
    api(`/fun/meme-feed?sub=${encodeURIComponent(sub)}`, { schema: memeFeedSchema }),
  memeFeedFile: (id: string) => apiBlob(`/fun/meme-feed/${id}/image`),
  memeImage: (id: string) => apiBlob(`/fun/memes/${id}/image`),
  gifs: (q: string, kind: 'gif' | 'sticker' = 'gif') =>
    api(`/fun/gifs?q=${encodeURIComponent(q)}&kind=${kind}`, { schema: gifListSchema }),
  gifFile: (id: string) => apiBlob(`/fun/gifs/${id}/file`),
};

export async function sendSticker(
  queryClient: QueryClient,
  conversationId: string,
  stickerId: string,
  replyToMessageId?: string,
) {
  const { message } = await api(`/conversations/${conversationId}/messages`, {
    method: 'POST',
    body: {
      clientMessageId: crypto.randomUUID(),
      type: 'STICKER',
      stickerId,
      ...(replyToMessageId ? { replyToMessageId } : {}),
    },
    schema: z.object({ message: messageDtoSchema }),
  });
  insertMessage(queryClient, message);
  applyMessageToList(queryClient, message);
}

/** GIFs and finished memes go through the ordinary photo pipeline. */
export const sendPicture = (
  queryClient: QueryClient,
  conversationId: string,
  data: Blob,
  name: string,
  replyToMessageId?: string,
) =>
  sendFiles(
    queryClient,
    conversationId,
    [stageFile(new File([data], name, { type: data.type }))],
    '',
    replyToMessageId ? { replyToMessageId } : {},
  );
