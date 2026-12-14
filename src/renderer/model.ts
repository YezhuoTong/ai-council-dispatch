export type Role = {
  id: string;
  name: string;
  description: string;
  runtime: string;
  model: string;
  effort: string;
  access: 'read-only' | 'workspace-write';
  canDelegate: boolean;
  automatic?: boolean;
  enabled: boolean;
  color: string;
  portrait?: string;
  riderPortrait?: string;
  helmetPortrait?: string;
  crewPortrait?: string;
  heroPortrait?: string;
  highPortrait?: string;
  athleticPortrait?: string;
  confirmEdits?: boolean;
  skills?: string[];
};
export type Runtime = {
  id: string;
  available: boolean;
  path?: string;
  version?: string;
  models: { id: string; efforts?: string[]; default?: boolean }[];
  capabilities: Record<string, unknown>;
  reason?: string;
  auth?: unknown;
  alternatives?: string[];
  pathAliases?: string[];
  quota?: {
    source: string;
    updatedAt: string;
    windows: {
      name: string;
      remainingPercent: number | null;
      minutes: number | null;
      resetAt: string | null;
    }[];
  } | null;
};
export type Conversation = {
  id: string;
  title: string;
  project: string;
  roleId: string;
  status: string;
  updatedAt: string;
};
export type Task = {
  id: string;
  createdAt: string;
  rootId?: string;
  project?: string;
  conversationId: string;
  parentId?: string;
  roleId: string;
  runtime: string;
  title: string;
  status: string;
  sessionId?: string;
  access: string;
  allowed?: string[];
  role?: Role;
  spec?: { task?: string; input_refs?: string[]; expected_deliverable?: string; done_when?: string; independent?: boolean; materials?: unknown[] };
};
export type EventRow = {
  id: string;
  runtime?: string | null;
  seq: number;
  conversationId: string;
  taskId: string;
  attemptId: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: string;
};
export type Attempt = {
  id: string;
  taskId: string;
  state: string;
  cwd?: string;
  sessionId?: string;
  turnId?: string;
  requestedModel?: string;
  version?: string;
  executable?: string;
  observedModel?: string;
  usage?: unknown;
};
export type Decision = {
  id: string;
  conversationId: string;
  taskId: string;
  status: string;
  detail: unknown;
};
export type Artifact = {
  id: string;
  partial?: number | boolean;
  conversationId: string;
  taskId: string;
  path: string;
  size: number;
  sha256: string;
};
export type Resource = {
  id: string;
  name: string;
  kind: 'rule' | 'skill';
  source: string;
  body: string;
  previousBody?: string;
  enabled: boolean;
  roleIds: string[];
  project?: string;
};
export type TemplateContent = {
  text: string;
  mentions: string[];
  mentionSpans?: import('../main/template-mentions.mjs').MentionSpan[];
  independent?: boolean;
};
export type Template = TemplateContent & { id: string; name: string; roleId: string };
export type Settings = {
  portraitTheme?: import('./portraits').PortraitTheme;
  compactRiders?: boolean;
  largeMentionFaces?: boolean;
  athleticPose?: import('./portraits').AthleticPose;
  favoritePortraits?: string[];
  paths: Record<string, string>;
  defaultRoleId: string;
  maxConcurrent: number;
  maxDepth: number;
  maxChildren: number;
  maxReviews: number;
  dataDir?: string;
};
export type PortraitOutfit = {
  id: string;
  name: string;
  theme: import('./portraits').PortraitTheme;
  compactRiders: boolean;
  picks: Record<string, string>;
  createdAt: string;
};
export type Snapshot = {
  portraitOutfits?: PortraitOutfit[];
  roles: Role[];
  runtimes: Runtime[];
  project: string;
  resources: Resource[];
  templates: Template[];
  settings: Settings;
  conversations: Conversation[];
  tasks: Task[];
  attempts: Attempt[];
  events: EventRow[];
  decisions: Decision[];
  artifacts: Artifact[];
  bridge?: unknown;
  dataDir?: string;
  legacyDataDirs?: string[];
};
export type Preview = {
  name: string;
  kind: 'text' | 'markdown' | 'diff' | 'image' | 'html' | 'url';
  url?: string;
  content?: string;
};
declare global {
  interface Window {
    dispatch: {
      call: (method: string, payload?: unknown) => Promise<any>;
      onChange: (listener: () => void) => () => void;
      onPreviewError?: (listener: (error: { frame: string; message: string }) => void) => () => void;
    };
  }
}
export const api = (method: string, payload?: unknown) => window.dispatch.call(method, payload);
export type Act = <T>(action: () => Promise<T>) => Promise<T | undefined>;
export const displayRuntime = (id?: string) =>
  ({ codex: 'Codex', antigravity: 'Antigravity', claude: 'Claude Code' })[id || ''] || id || '待绑定';
export const modelLabel = (role?: Pick<Role, 'runtime' | 'model'>) =>
  role?.runtime === 'antigravity' && role.model === 'claude-opus-5-5'
    ? 'Claude Opus 5.5' : role?.model || '运行时默认';
export const states: Record<string, string> = {
  queued: '已排队',
  running: '执行中',
  waiting_children: '等待交接',
  waiting_user: '等待确认',
  completed: '已完成',
  failed: '失败',
  interrupted: '中断待核对',
  cancelled: '已停止',
  needs_review: '待核查',
  partial: '部分结果',
  cancelling: '正在停止',
};
export const activeStates = ['queued', 'running', 'waiting_children', 'waiting_user', 'cancelling'];
export const basename = (path?: string) => path?.split(/[\\/]/).filter(Boolean).pop() || '选择项目';
export const stringify = (v: unknown) =>
  typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v, null, 2);
export function roleReason(role: Role | undefined, runtimes: Runtime[]): string {
  if (!role) return '未选择职位';
  if (!role.enabled) return '职位已停用';
  const rt = runtimes.find((x) => x.id === role.runtime);
  if (!rt?.available) return rt?.reason || (rt ? '运行时不可用' : '等待检测运行时');
  if (role.access === 'read-only' && rt.capabilities?.readOnly === false) return '当前运行时不能强制只读';
  if (role.access === 'workspace-write' && rt.capabilities?.workspaceWrite === false) return '当前运行时不支持项目写入';
  return '';
}
export function eventText(e: EventRow) {
  return typeof e.payload?.text === 'string' ? e.payload.text : '';
}
export function messageRows(events: EventRow[]) {
  const rows: {
    id: string;
    eventIds: string[];
    type: string;
    text: string;
    taskId: string;
    payload: Record<string, unknown>;
  }[] = [];
  const answers = new Map<string, number>();
  for (const e of events) {
    if (e.type === 'text' || e.type === 'answer') {
      const key = e.attemptId || e.taskId;
      const n = answers.get(key);
      if (n === undefined) {
        answers.set(key, rows.length);
        rows.push({
          id: e.id,
          eventIds: [e.id],
          type: 'answer',
          text: eventText(e),
          taskId: e.taskId,
          payload: e.payload,
        });
      } else {
        rows[n].eventIds.push(e.id);
        rows[n].text = e.type === 'answer' ? eventText(e) : rows[n].text + eventText(e);
      }
    } else if (['user', 'error'].includes(e.type))
      rows.push({
        id: e.id,
        eventIds: [e.id],
        type: e.type,
        text: eventText(e),
        taskId: e.taskId,
        payload: e.payload,
      });
  }
  return rows;
}
