// Thin API client. The token is kept for the browser tab only (sessionStorage).

export type Account = {
  account_id: string;
  role: string;
  department: string;
  interface: "ASSISTANT" | "PLATFORM";
  party: string | null;
  max_classification: string;
};
export type MenuGroup = { group: string | null; items: string[] };
export type Me = { account: Account; visible_classifications: string[]; menu: MenuGroup[] };
export type Todo = { request_id: string; title: string; title_zh?: string | null; workflow_stage: string; status: string; kind: string; field_code?: string };
export type Reminder = { kind: string; date: string; asset_id: string; version_number: string; title: string; title_zh: string | null };
export type Activity = { request_id: string; title: string; title_zh: string | null; actor_account: string; action: string; stage: string; date: string };
export type InboxItem = { kind: string; id: string; text: string; date: string; to: string };
export type Notifications = { todo: Todo[]; reminders: Reminder[]; activity: Activity[]; messages: InboxItem[] };

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

const TOKEN = "provena.token";
export const session = {
  get: () => sessionStorage.getItem(TOKEN),
  set: (t: string) => sessionStorage.setItem(TOKEN, t),
  clear: () => sessionStorage.removeItem(TOKEN),
};

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const token = session.get();
  if (token) headers.Authorization = `Bearer ${token}`;
  let r: Response;
  try {
    r = await fetch(path, { ...init, headers });
  } catch {
    throw new ApiError(0, "error.network");
  }
  if (!r.ok) {
    const body = await r.json().catch(() => ({}));
    throw new ApiError(r.status, body?.detail?.code || "error.network");
  }
  return r.json();
}
