import { z } from 'zod';
import { idSchema } from './common';

/**
 * Code files and whiteboards an organisation's members edit together.
 * `runs: 'browser'` executes on the reader's own device; `server` sends the code to the
 * compile service.
 */
export const CODE_LANGUAGES = [
  { id: 'javascript', label: 'JavaScript', runs: 'browser' },
  { id: 'typescript', label: 'TypeScript', runs: 'browser' },
  { id: 'python', label: 'Python', runs: 'browser' },
  { id: 'html', label: 'HTML preview', runs: 'browser' },
  { id: 'c', label: 'C', runs: 'server' },
  { id: 'cpp', label: 'C++', runs: 'server' },
  { id: 'java', label: 'Java', runs: 'server' },
  { id: 'go', label: 'Go', runs: 'server' },
  { id: 'rust', label: 'Rust', runs: 'server' },
  { id: 'csharp', label: 'C#', runs: 'server' },
  { id: 'php', label: 'PHP', runs: 'server' },
  { id: 'ruby', label: 'Ruby', runs: 'server' },
] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number]['id'];
export type ServerLanguage = Extract<(typeof CODE_LANGUAGES)[number], { runs: 'server' }>['id'];

export const codeLanguageSchema = z.enum(
  CODE_LANGUAGES.map((l) => l.id) as [CodeLanguage, ...CodeLanguage[]],
);
export const serverLanguageSchema = z.enum(
  CODE_LANGUAGES.filter((l) => l.runs === 'server').map((l) => l.id) as [
    ServerLanguage,
    ...ServerLanguage[],
  ],
);

export const WORKSPACES_PER_ORGANIZATION = 200;
/** Largest document kept for one board or file. */
export const WORKSPACE_STATE_MAX_BYTES = 1_500_000;
/** Largest single change sent over the socket. */
export const WORKSPACE_UPDATE_MAX_BYTES = 400_000;

export const workspaceKindSchema = z.enum(['code', 'board']);
export type WorkspaceKind = z.infer<typeof workspaceKindSchema>;

export const workspaceSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  organizationName: z.string(),
  kind: workspaceKindSchema,
  title: z.string(),
  language: codeLanguageSchema.nullable(),
  createdBy: z.string().nullable(),
  updatedAt: z.iso.datetime(),
  /** False once the owner's Enterprise plan has ended: it can still be read. */
  canEdit: z.boolean(),
  canDelete: z.boolean(),
});
export type WorkspaceDto = z.infer<typeof workspaceSchema>;

export const workspaceListSchema = z.object({
  items: z.array(workspaceSchema),
  /** Organisations you can create in. Empty when you belong to none. */
  organizations: z.array(z.object({ id: z.string(), name: z.string(), canEdit: z.boolean() })),
});
export type WorkspaceList = z.infer<typeof workspaceListSchema>;

const title = z.string().trim().min(1).max(80);

export const workspaceCreateInputSchema = z.object({
  organizationId: idSchema,
  kind: workspaceKindSchema,
  title,
  language: codeLanguageSchema.optional(),
});
export type WorkspaceCreateInput = z.infer<typeof workspaceCreateInputSchema>;

export const workspaceUpdateInputSchema = z
  .object({ title: title.optional(), language: codeLanguageSchema.optional() })
  .refine((v) => v.title !== undefined || v.language !== undefined, 'Nothing to change');
export type WorkspaceUpdateInput = z.infer<typeof workspaceUpdateInputSchema>;

export const codeRunInputSchema = z.object({
  language: serverLanguageSchema,
  code: z.string().min(1).max(60_000),
  stdin: z.string().max(10_000).default(''),
});
export type CodeRunInput = z.input<typeof codeRunInputSchema>;

export const codeRunResultSchema = z.object({
  output: z.string(),
  /** Compiler messages and standard error. */
  errors: z.string(),
  exitCode: z.number().int().nullable(),
  durationMs: z.number().int(),
  /** Server runs left this month for the organisation. */
  remaining: z.number().int(),
});
export type CodeRunResult = z.infer<typeof codeRunResultSchema>;

// ── Socket payloads ───────────────────────────────────────────────────────
const bytes = (max: number) =>
  z.custom<Uint8Array>(
    (v) => v instanceof Uint8Array && v.byteLength > 0 && v.byteLength <= max,
    'Invalid data',
  );

export const workspaceJoinSchema = z.object({
  id: idSchema,
  /** The Yjs client id, so others can drop this cursor when you leave. */
  clientId: z.number().int().min(0),
});
export const workspaceIdSchema = z.object({ id: idSchema });
export const workspaceUpdateSchema = z.object({
  id: idSchema,
  update: bytes(WORKSPACE_UPDATE_MAX_BYTES),
});
export const workspaceAwarenessSchema = z.object({ id: idSchema, update: bytes(8_000) });
