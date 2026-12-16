import { z } from 'zod';

/** People in one organisation, its owner included. */
export const ORG_SEATS = 25;

export const orgRoleSchema = z.enum(['owner', 'admin', 'member']);
export type OrgRole = z.infer<typeof orgRoleSchema>;

export const organizationMemberSchema = z.object({
  userId: z.string(),
  displayName: z.string(),
  username: z.string().nullable(),
  role: orgRoleSchema,
});
export type OrganizationMemberDto = z.infer<typeof organizationMemberSchema>;

export const organizationSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Your role in it. */
  role: orgRoleSchema,
  /** False once the owner's Enterprise plan has ended: nobody can be added. */
  active: z.boolean(),
  seats: z.number().int(),
  members: z.array(organizationMemberSchema),
  /** The organisation's group chats you are in, the one for everyone first. */
  groups: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      memberCount: z.number().int(),
      /** Everyone in the organisation is in it, and nobody can leave. */
      general: z.boolean(),
    }),
  ),
  /** Empty unless you are an owner or admin. */
  invites: z.array(
    z.object({ id: z.string(), invitedAs: z.string(), expiresAt: z.iso.datetime() }),
  ),
});
export type OrganizationDto = z.infer<typeof organizationSchema>;

export const organizationsOverviewSchema = z.object({
  organizations: z.array(organizationSchema),
  /** Invitations waiting for you. */
  invitations: z.array(
    z.object({
      id: z.string(),
      organizationId: z.string(),
      organizationName: z.string(),
      invitedBy: z.string(),
      invitedByUsername: z.string().nullable(),
    }),
  ),
  /** You have an Enterprise plan and no organisation of your own yet. */
  canCreate: z.boolean(),
});
export type OrganizationsOverview = z.infer<typeof organizationsOverviewSchema>;

export const organizationInputSchema = z.object({ name: z.string().trim().min(2).max(60) });
export type OrganizationInput = z.infer<typeof organizationInputSchema>;

/** `CONFIRM <your username>`, typed out before anything that locks or unlocks accounts. */
export const organizationConfirmationSchema = z.object({ confirmation: z.string().max(100) });
export const organizationCreateInputSchema = organizationInputSchema.extend(
  organizationConfirmationSchema.shape,
);

/** An email address, or a Zevora username with or without the @. */
export const organizationInviteInputSchema = z.object({
  person: z.string().trim().toLowerCase().min(3).max(254),
});

export const organizationRoleInputSchema = z.object({ role: z.enum(['admin', 'member']) });
