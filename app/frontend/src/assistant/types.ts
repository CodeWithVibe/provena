// Shapes returned by /api/assistant/*. Field codes follow the metadata standard.
export type Cite = {
  ref: string; chunk_id: string; version_id: string; asset_id: string; title_en: string; title_zh: string | null;
  version_number: string; clause_no: string | null; page: number; bbox: Rect[] | null; text: string;
  classification: string; lifecycle_status: string; region: string[]; source_type: string;
  effective_date: string | null; supersedes: string | null; owner_dept: string; issuing_body: string | null; score: number;
  last_review_date?: string | null;
  extras?: { label_en: string; label_zh: string | null; value: unknown }[];
};
export type Rect = { page: number; x0: number; top: number; x1: number; bottom: number; page_w: number; page_h: number };
export type Term = {
  term_id: string; name_en: string; name_zh: string | null; definition_en: string; definition_zh: string | null;
  region: string[]; source_clause: string | null;
};
export type Turn = {
  turn_id: number; conversation_id: string; question: string; starred: boolean; feedback: string | null;
  as_of: string; compare_date: string | null; regions: string[]; mode: string; outside_access: number; retrieved: number;
  steps: { expanded_query: string[]; query_terms: string[]; by_source: Record<string, number>; reranked: number };
  evidence: Cite[]; notices: Cite[]; catalogue?: { ref: string; line: string }[]; terms: Term[]; refused: boolean; points: string[]; summary: string;
  followups: string[]; cited: number[]; reason: string | null;
  intent?: string; reply?: string[]; suggest?: { en: string; zh: string }[]; closing?: boolean;
};
export type Conversation = { conversation_id: string; title: string; pinned?: boolean; updated_at: string };
export type AskOptions = { mode: "CURRENT" | "AS_OF" | "COMPARE"; as_of: string; regions: string[] };
