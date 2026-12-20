// Identification rows used in the answer area, side panel and policy updates:
// 1 prominent tags (status, region, classification, source type); 2 grey details; 3 clause and page.
import { useI18n } from "../i18n";

const STATUS_TONE: Record<string, string> = {
  EFFECTIVE: "ok", PENDING_EFFECTIVE: "info", SUPERSEDED: "muted", EXPIRED: "bad", WITHDRAWN: "bad",
};
const CLASS_TONE: Record<string, string> = { RESTRICTED: "warn", CONFIDENTIAL: "bad" };

export type MetaSource = {
  asset_id: string; version_number: string; lifecycle_status: string; region: string[]; classification: string;
  source_type: string; supersedes?: string | null; effective_date?: string | null; owner_dept?: string;
  issuing_body?: string | null; clause_no?: string | null; page?: number;
  extras?: { label_en: string; label_zh: string | null; value: unknown }[];
};

export function MetaRows({ s, rows = 3 }: { s: MetaSource; rows?: 1 | 2 | 3 }) {
  const { enumLabel, field, lang } = useI18n();
  const regions = s.region.filter((r) => r !== "ALL");
  const external = !s.asset_id.startsWith("INT-");
  return (
    <div className="meta-rows">
      <div className="meta-1">
        <span className={`mtag ${STATUS_TONE[s.lifecycle_status] || ""}`}>
          <i className="ti ti-circle-check" aria-hidden="true" />{enumLabel("lifecycle_status", s.lifecycle_status)}
        </span>
        <span className="mtag"><i className="ti ti-map-pin" aria-hidden="true" />
          {(regions.length ? regions : ["ALL"]).map((r) => enumLabel("region", r)).join(", ")}</span>
        <span className={`mtag ${CLASS_TONE[s.classification] || ""}`}>
          <i className="ti ti-lock" aria-hidden="true" />{enumLabel("classification", s.classification)}
        </span>
        <span className="mtag"><i className="ti ti-building-bank" aria-hidden="true" />{enumLabel("source_type", s.source_type)}</span>
      </div>
      {rows >= 2 && (
        <div className="meta-2">
          <span>{field("asset_id")} {s.asset_id}</span>
          <span>{field("version_number")} {s.version_number}</span>
          {s.supersedes && <span>{field("supersedes")} v{s.supersedes.split("@")[1]}</span>}
          {s.effective_date && <span>{field("effective_date")} {s.effective_date}</span>}
          {external ? s.issuing_body && <span>{field("issuing_body")} {s.issuing_body}</span>
            : s.owner_dept && <span>{field("owner_dept")} {enumLabel("department", s.owner_dept)}</span>}
          {(s.extras || []).map((x) => <span key={x.label_en}>{(lang === "zh" && x.label_zh) || x.label_en} {String(x.value)}</span>)}
        </div>
      )}
      {rows >= 3 && s.page && (
        <div className="meta-3"><span>{field("page")} {s.page}</span></div>
      )}
    </div>
  );
}
