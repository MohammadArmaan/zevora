'use client';

import { organizationSchema, organizationsOverviewSchema, type OrgRole } from '@zevora/contracts';
import { api } from '@/lib/api/client';

export const organizationsKey = ['organizations'] as const;

export const organizationsApi = {
  overview: () => api('/organizations', { schema: organizationsOverviewSchema }),
  create: (name: string, confirmation: string) =>
    api('/organizations', {
      method: 'POST',
      body: { name, confirmation },
      schema: organizationSchema,
    }),
  destroy: (id: string, confirmation: string) =>
    api(`/organizations/${id}`, { method: 'DELETE', body: { confirmation } }),
  rename: (id: string, name: string) =>
    api(`/organizations/${id}`, { method: 'PATCH', body: { name }, schema: organizationSchema }),
  invite: (id: string, person: string) =>
    api(`/organizations/${id}/invites`, { method: 'POST', body: { person } }),
  cancelInvite: (id: string, inviteId: string) =>
    api(`/organizations/${id}/invites/${inviteId}`, { method: 'DELETE' }),
  accept: (inviteId: string, confirmation: string) =>
    api(`/organization-invites/${inviteId}/accept`, { method: 'POST', body: { confirmation } }),
  decline: (inviteId: string) => api(`/organization-invites/${inviteId}`, { method: 'DELETE' }),
  setRole: (id: string, userId: string, role: Exclude<OrgRole, 'owner'>) =>
    api(`/organizations/${id}/members/${userId}`, { method: 'PATCH', body: { role } }),
  remove: (id: string, userId: string) =>
    api(`/organizations/${id}/members/${userId}`, { method: 'DELETE' }),
};
