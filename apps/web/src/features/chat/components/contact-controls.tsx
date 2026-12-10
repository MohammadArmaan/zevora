'use client';

import {
  ALIAS_MAX,
  REPORT_DETAILS_MAX,
  REPORT_EVIDENCE_MESSAGES,
  REPORT_REASONS,
  type ConversationDto,
  type ReportReason,
} from '@zevora/contracts';
import { Ban, Flag } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api/errors';
import { safetyApi, useRefreshPeople } from '../safety';

/** Your own settings for the other person: nickname, block and report. */
export function ContactControls({ conversation }: { conversation: ConversationDto }) {
  const { peer, contact } = conversation;
  const refresh = useRefreshPeople();
  const [name, setName] = useState(contact?.alias ?? '');
  const [reporting, setReporting] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!peer || !contact) return null;

  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      await refresh();
      toast.success(done);
      return true;
    } catch (error) {
      toast.error(errorMessage(error));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveName = (event: FormEvent) => {
    event.preventDefault();
    void run(
      () => safetyApi.setAlias(peer.id, name.trim() || null),
      name.trim() ? 'Nickname saved' : 'Nickname removed',
    );
  };

  const toggleBlock = () => {
    if (contact.blocked) {
      void run(() => safetyApi.unblock(peer.id), `${peer.displayName} unblocked`);
    } else if (
      window.confirm(
        `Block ${peer.displayName}? Neither of you will be able to message or call the other.`,
      )
    ) {
      void run(() => safetyApi.block(peer.id), `${peer.displayName} blocked`);
    }
  };

  return (
    <div className="grid w-full gap-4 border-t pt-4 text-left">
      <form onSubmit={saveName} className="grid gap-1.5">
        <Label htmlFor="nickname">Your name for them</Label>
        <div className="flex gap-2">
          <Input
            id="nickname"
            value={name}
            maxLength={ALIAS_MAX}
            placeholder={contact.realName}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" variant="outline" disabled={busy}>
            Save
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Only you see it. Leave it empty to use their own name.
        </p>
      </form>

      {reporting ? (
        <ReportForm
          conversation={conversation}
          busy={busy}
          onCancel={() => setReporting(false)}
          onSend={async (input) => {
            const sent = await run(
              () => safetyApi.report(peer.id, input),
              'Report sent. They are not told who reported them.',
            );
            if (sent) setReporting(false);
          }}
        />
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          <Button type="button" variant="outline" disabled={busy} onClick={toggleBlock}>
            <Ban /> {contact.blocked ? 'Unblock' : 'Block'}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="text-destructive"
            onClick={() => setReporting(true)}
          >
            <Flag /> Report
          </Button>
        </div>
      )}
    </div>
  );
}

function ReportForm({
  conversation,
  busy,
  onSend,
  onCancel,
}: {
  conversation: ConversationDto;
  busy: boolean;
  onSend: (input: Parameters<typeof safetyApi.report>[1]) => Promise<void>;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState<ReportReason>();
  const [details, setDetails] = useState('');
  const [block, setBlock] = useState(!conversation.contact?.blocked);

  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason) void onSend({ reason, details, conversationId: conversation.id, block });
      }}
    >
      <fieldset className="grid gap-1">
        <legend className="mb-1 text-sm font-medium">Why are you reporting them?</legend>
        {REPORT_REASONS.map((r) => (
          <label
            key={r.id}
            className="flex cursor-pointer items-center gap-2 rounded-xl px-2 py-1.5 text-sm hover:bg-accent"
          >
            <input
              type="radio"
              name="reason"
              className="accent-primary"
              checked={reason === r.id}
              onChange={() => setReason(r.id)}
            />
            {r.label}
          </label>
        ))}
      </fieldset>
      <Textarea
        aria-label="More details"
        placeholder="Anything else we should know (optional)"
        value={details}
        maxLength={REPORT_DETAILS_MAX}
        onChange={(e) => setDetails(e.target.value)}
      />
      {conversation.contact?.blocked ? null : (
        <label className="flex items-center justify-between gap-3 text-sm">
          Also block them
          <Switch checked={block} onCheckedChange={setBlock} />
        </label>
      )}
      <p className="text-xs text-muted-foreground">
        Their last {REPORT_EVIDENCE_MESSAGES} messages in this chat are saved with the report.
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="brand" disabled={!reason || busy}>
          Send report
        </Button>
      </div>
    </form>
  );
}
