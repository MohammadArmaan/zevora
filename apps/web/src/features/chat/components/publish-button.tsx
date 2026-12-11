'use client';

import type { BotDto } from '@zevora/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api/errors';
import { botKeys, botsApi } from '../bots';

/** Makes a bot findable by everyone, or takes it private again. */
export function PublishButton({ bot }: { bot: BotDto }) {
  const queryClient = useQueryClient();
  const publish = useMutation({
    mutationFn: () => botsApi.setPublished(bot.id, !bot.published),
    onSuccess: async (updated) => {
      await queryClient.invalidateQueries({ queryKey: botKeys });
      toast.success(
        updated.published
          ? `Anyone can now find @${updated.handle}`
          : `@${updated.handle} is private again`,
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <Button
      size="sm"
      variant={bot.published ? 'ghost' : 'brand'}
      disabled={publish.isPending}
      onClick={() => {
        if (
          !bot.published &&
          !window.confirm(
            `Publish ${bot.name}? Anyone can find and message it. Its instructions stay private.`,
          )
        )
          return;
        publish.mutate();
      }}
    >
      {bot.published ? 'Unpublish' : 'Publish'}
    </Button>
  );
}
