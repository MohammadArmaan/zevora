'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { displayNameSchema, visibilitySchema, type MeDto } from '@zevora/contracts';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/api/errors';
import { useUpdateProfile } from '@/features/auth/api';

const schema = z.object({
  displayName: displayNameSchema,
  about: z.string().max(160, 'Use at most 160 characters'),
  motto: z.string().max(60, 'Use at most 60 characters'),
  lastSeenVisibility: visibilitySchema,
  profilePhotoVisibility: visibilitySchema,
  readReceiptsEnabled: z.boolean(),
});
type Values = z.input<typeof schema>;

const VISIBILITY_LABELS = {
  EVERYONE: 'Everyone',
  CONTACTS: 'My contacts',
  NOBODY: 'Nobody',
} as const;

function VisibilitySelect({
  id,
  value,
  onChange,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-40">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(VISIBILITY_LABELS).map(([key, label]) => (
          <SelectItem key={key} value={key}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ProfileForm({ me }: { me: MeDto }) {
  const update = useUpdateProfile();
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    values: {
      displayName: me.profile.displayName,
      about: me.profile.about ?? '',
      motto: me.profile.motto ?? '',
      lastSeenVisibility: me.profile.lastSeenVisibility,
      profilePhotoVisibility: me.profile.profilePhotoVisibility,
      readReceiptsEnabled: me.profile.readReceiptsEnabled,
    },
  });
  const { errors, isDirty } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await update.mutateAsync({
        ...values,
        about: values.about.trim() || null,
        motto: values.motto.trim() || null,
      });
      toast.success('Profile saved');
    } catch (error) {
      toast.error(errorMessage(error));
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-5" noValidate>
      <FormField
        label="Display name"
        error={errors.displayName?.message}
        {...form.register('displayName')}
      />
      <div className="grid gap-1.5">
        <Label htmlFor="motto">Motto</Label>
        <Input
          id="motto"
          maxLength={60}
          placeholder="A short line that sums you up"
          {...form.register('motto')}
        />
        {errors.motto ? <p className="text-sm text-destructive">{errors.motto.message}</p> : null}
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="about">Bio</Label>
        <Textarea
          id="about"
          rows={2}
          maxLength={160}
          placeholder="Tell people a little about yourself"
          {...form.register('about')}
        />
        {errors.about ? <p className="text-sm text-destructive">{errors.about.message}</p> : null}
      </div>

      <fieldset className="grid gap-4 rounded-lg border p-4">
        <legend className="px-1 text-sm font-medium">Privacy</legend>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="lastSeen">Who can see my last seen</Label>
          <Controller
            control={form.control}
            name="lastSeenVisibility"
            render={({ field }) => (
              <VisibilitySelect id="lastSeen" value={field.value} onChange={field.onChange} />
            )}
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <Label htmlFor="photo">Who can see my profile photo</Label>
          <Controller
            control={form.control}
            name="profilePhotoVisibility"
            render={({ field }) => (
              <VisibilitySelect id="photo" value={field.value} onChange={field.onChange} />
            )}
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <Label htmlFor="receipts">Read receipts</Label>
            <p className="text-xs text-muted-foreground">
              If off, you also won&apos;t see others&apos; read receipts.
            </p>
          </div>
          <Controller
            control={form.control}
            name="readReceiptsEnabled"
            render={({ field }) => (
              <Switch id="receipts" checked={field.value} onCheckedChange={field.onChange} />
            )}
          />
        </div>
      </fieldset>

      <div>
        <Button type="submit" disabled={!isDirty || update.isPending}>
          {update.isPending ? 'Saving…' : 'Save changes'}
        </Button>
      </div>
    </form>
  );
}
