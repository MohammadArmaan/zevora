import { z } from 'zod';
import { idSchema } from './common';

export const callKindSchema = z.enum(['VOICE', 'VIDEO']);
export type CallKind = z.infer<typeof callKindSchema>;

export const callDtoSchema = z.object({
  id: idSchema,
  conversationId: idSchema,
  kind: callKindSchema,
  callerId: idSchema,
  calleeId: idSchema,
  status: z.enum(['RINGING', 'ACTIVE']),
});
export type CallDto = z.infer<typeof callDtoSchema>;

export const iceServerSchema = z.object({
  urls: z.array(z.string()),
  username: z.string().optional(),
  credential: z.string().optional(),
});
export type IceServer = z.infer<typeof iceServerSchema>;

export const callInviteInputSchema = z.object({
  conversationId: idSchema,
  kind: callKindSchema,
});
export const callIdInputSchema = z.object({ callId: idSchema });

/**
 * WebRTC negotiation messages, relayed untouched between the two people on a call.
 * The server only checks their shape and size.
 */
export const callSignalSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('offer'), sdp: z.string().max(30_000) }),
  z.object({ type: z.literal('answer'), sdp: z.string().max(30_000) }),
  z.object({
    type: z.literal('candidate'),
    candidate: z
      .object({
        candidate: z.string().max(2_000),
        sdpMid: z.string().max(100).nullable().optional(),
        sdpMLineIndex: z.number().int().nullable().optional(),
        usernameFragment: z.string().max(100).nullable().optional(),
      })
      .nullable(),
  }),
]);
export type CallSignal = z.infer<typeof callSignalSchema>;

export const callSignalInputSchema = z.object({ callId: idSchema, data: callSignalSchema });
export const callMediaStateSchema = z.object({
  callId: idSchema,
  audio: z.boolean(),
  video: z.boolean(),
  screen: z.boolean(),
});
export type CallMediaState = z.infer<typeof callMediaStateSchema>;

export const callEndReasonSchema = z.enum([
  'ENDED',
  'DECLINED',
  'CANCELLED',
  'MISSED',
  'DISCONNECTED',
]);
export type CallEndReason = z.infer<typeof callEndReasonSchema>;
