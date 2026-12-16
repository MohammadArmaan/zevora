import {
  WORKSPACES_PER_ORGANIZATION,
  type CodeLanguage,
  type CodeRunResult,
  type ServerLanguage,
  type WorkspaceCreateInput,
  type WorkspaceDto,
  type WorkspaceKind,
  type WorkspaceList,
  type WorkspaceUpdateInput,
} from '@zevora/contracts';
import type { Prisma, PrismaClient } from '@zevora/db';
import type { Redis } from 'ioredis';
import { AppError } from '../../lib/app-error.js';
import type { EntitlementsService } from '../billing/entitlements.service.js';
import { liveEnterprise } from '../organizations/walls.js';
import type { RealtimeHub } from '../realtime/hub.js';
import type { CodeRunner } from './code-runner.js';
import type { WorkspaceDocs } from './workspace-docs.js';

/** Everything but the document itself, which is large and only the editors need. */
const summary = {
  id: true,
  organizationId: true,
  kind: true,
  title: true,
  language: true,
  createdById: true,
  updatedAt: true,
  createdBy: { select: { profile: { select: { displayName: true } } } },
} satisfies Prisma.WorkspaceSelect;
type Summary = Prisma.WorkspaceGetPayload<{ select: typeof summary }>;

interface Membership {
  organizationId: string;
  name: string;
  ownerId: string;
  manager: boolean;
  /** The owner's Enterprise plan is live. */
  canEdit: boolean;
}

const notFound = () => new AppError('NOT_FOUND', 'Not found');
const readOnly = () =>
  new AppError('FORBIDDEN', 'The Enterprise plan has ended, so this is read-only');

/** Shared boards and code files. Only members of the owning organisation ever see one. */
export class WorkspacesService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly entitlements: EntitlementsService,
    private readonly redis: Redis,
    private readonly hub: RealtimeHub,
    private readonly docs: WorkspaceDocs,
    private readonly runner: CodeRunner,
  ) {}

  async list(userId: string): Promise<WorkspaceList> {
    const memberships = await this.memberships(userId);
    const rows = await this.prisma.workspace.findMany({
      where: { organizationId: { in: memberships.map((m) => m.organizationId) } },
      select: summary,
      orderBy: { updatedAt: 'desc' },
    });
    const byId = new Map(memberships.map((m) => [m.organizationId, m]));
    return {
      items: rows.map((row) => toDto(userId, row, byId.get(row.organizationId)!)),
      organizations: memberships.map((m) => ({
        id: m.organizationId,
        name: m.name,
        canEdit: m.canEdit,
      })),
    };
  }

  /** The one access check: a stranger is told it does not exist. */
  async access(userId: string, id: string): Promise<WorkspaceDto> {
    const row = await this.prisma.workspace.findUnique({ where: { id }, select: summary });
    if (!row) throw notFound();
    const [membership] = await this.memberships(userId, row.organizationId);
    if (!membership) throw notFound();
    return toDto(userId, row, membership);
  }

  async create(userId: string, input: WorkspaceCreateInput): Promise<WorkspaceDto> {
    const [membership] = await this.memberships(userId, input.organizationId);
    if (!membership) throw notFound();
    if (!membership.canEdit) throw readOnly();
    const { organizationId, kind, title } = input;
    const count = await this.prisma.workspace.count({ where: { organizationId } });
    if (count >= WORKSPACES_PER_ORGANIZATION) {
      throw new AppError('CONFLICT', 'Your organisation has reached its limit. Delete one first.');
    }
    const row = await this.prisma.workspace.create({
      data: {
        organizationId,
        kind: kind === 'code' ? 'CODE' : 'BOARD',
        title,
        language: kind === 'code' ? (input.language ?? 'javascript') : null,
        createdById: userId,
      },
      select: summary,
    });
    return toDto(userId, row, membership);
  }

  async update(userId: string, id: string, input: WorkspaceUpdateInput): Promise<WorkspaceDto> {
    const current = await this.access(userId, id);
    if (!current.canEdit) throw readOnly();
    await this.prisma.workspace.update({
      where: { id },
      data: {
        title: input.title,
        language: current.kind === 'code' ? input.language : undefined,
      },
      select: { id: true },
    });
    return this.access(userId, id);
  }

  async remove(userId: string, id: string): Promise<void> {
    if (!(await this.access(userId, id)).canDelete) {
      throw new AppError('FORBIDDEN', 'Only its creator or an admin can delete this');
    }
    this.docs.forget(id);
    await this.prisma.workspace.deleteMany({ where: { id } });
    this.hub.closeWorkspace(id);
  }

  /** Compiles and runs on the outside service, out of the organisation's monthly allowance. */
  async run(
    userId: string,
    id: string,
    input: { language: ServerLanguage; code: string; stdin: string },
  ): Promise<CodeRunResult> {
    const workspace = await this.access(userId, id);
    if (workspace.kind !== 'code') throw notFound();
    if (!workspace.canEdit) throw readOnly();
    const organization = await this.prisma.organization.findUniqueOrThrow({
      where: { id: workspace.organizationId },
      select: { ownerId: true },
    });
    const { limits } = await this.entitlements.of(organization.ownerId);
    const month = new Date().toISOString().slice(0, 7);
    const key = `quota:code:${workspace.organizationId}:${month}`;
    const used = await this.redis.incr(key);
    if (used === 1) await this.redis.expire(key, 35 * 86_400);
    if (used > limits.codeRunsPerMonth) {
      await this.redis.decr(key);
      throw new AppError('PLAN_LIMIT_REACHED', 'Your organisation has used this month’s runs');
    }
    try {
      const result = await this.runner.run(input.language, input.code, input.stdin);
      return { ...result, remaining: limits.codeRunsPerMonth - used };
    } catch (error) {
      // Nothing ran, so nothing is counted.
      await this.redis.decr(key);
      throw error;
    }
  }

  private async memberships(userId: string, organizationId?: string): Promise<Membership[]> {
    const rows = await this.prisma.organizationMember.findMany({
      where: { userId, organizationId },
      select: {
        organizationId: true,
        role: true,
        organization: {
          select: {
            name: true,
            ownerId: true,
            owner: {
              select: {
                subscriptions: { where: liveEnterprise(), select: { id: true }, take: 1 },
              },
            },
          },
        },
      },
      orderBy: { joinedAt: 'asc' },
    });
    return rows.map((row) => ({
      organizationId: row.organizationId,
      name: row.organization.name,
      ownerId: row.organization.ownerId,
      manager: row.role !== 'MEMBER',
      canEdit: row.organization.owner.subscriptions.length > 0,
    }));
  }
}

function toDto(userId: string, row: Summary, membership: Membership): WorkspaceDto {
  return {
    id: row.id,
    organizationId: row.organizationId,
    organizationName: membership.name,
    kind: row.kind.toLowerCase() as WorkspaceKind,
    title: row.title,
    language: row.language as CodeLanguage | null,
    createdBy: row.createdBy?.profile?.displayName ?? null,
    updatedAt: row.updatedAt.toISOString(),
    canEdit: membership.canEdit,
    canDelete: membership.manager || row.createdById === userId,
  };
}
