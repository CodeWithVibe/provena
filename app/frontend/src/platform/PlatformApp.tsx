// Second-line Knowledge Management Platform: the same frame for all three roles, each with its own menu.
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Me } from "../api";
import { useI18n } from "../i18n";
import { Shell } from "../shared/Shell";
import { CompareTab, DiscussionTab, OriginalTab } from "./Panel";
import { Detail, RequestList, RequestPage } from "./Requests";
import { ChunkingCheck, FieldConfiguration, IndexBuild, ModelsTools, ParsingCheck, ReleaseRecords, RetrievalQuality, SystemStatus,
  TestEnvironment } from "./Tech";
import { AdoptionDashboard, FeedbackTickets, KnowledgeGaps, QualityReport, Readiness } from "./Ops";
import { AuditLog } from "./Audit";
import { Catalogue, Lifecycle, Glossary, KnowledgeGraph, MetadataStandard, PolicyQueries } from "./Views";

export default function PlatformApp() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("metadata");
  const [max, setMax] = useState(false);
  const [focusField, setFocusField] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const { item } = useParams();
  // the side panel belongs to a request: closed until one is opened, and closed again on leaving it
  useEffect(() => { if (item !== "request") { setOpen(false); setMax(false); setDetail(null); } }, [item]);

  const page = (item: string | undefined, m: Me) => {
    if (me !== m) setTimeout(() => setMe(m));
    switch (item) {
      case undefined: return <Overview me={m} />;
      case "request": {
        const id = params.get("id") || "";
        return <RequestPage key={id} me={m} id={id} focusField={focusField}
          setFocusField={(c) => { setFocusField(c); if (c) document.querySelector(`.form-row.focus`)?.scrollIntoView({ block: "center" }); }}
          openPanel={(x) => { setTab(x); setOpen(true); }}
          onLoaded={(d) => { setDetail(d); if (d && !open && window.innerWidth > 1100) setOpen(true); }} />;
      }
      case "audit_log": return <AuditLog />;
      case "to_submit": return <RequestList me={m} stages={["SUBMISSION", "BACKFILL"]} canCreate />;
      case "to_approve": return <RequestList me={m} stages={["APPROVAL"]} />;
      case "to_catalogue": return <RequestList me={m} stages={["CATALOGUING", "ASSESSMENT"]} />;
      case "to_accept": return <RequestList me={m} stages={["ACCEPTANCE", "RELEASE", "ENABLEMENT"]} />;
      case "to_ingest": return <RequestList me={m} stages={["INGESTION", "IMPLEMENTATION"]} />;
      case "lifecycle_management": return <Lifecycle me={m} />;
      case "asset_catalogue": return <Catalogue me={m} />;
      case "glossary": return <Glossary />;
      case "knowledge_graph": return <KnowledgeGraph />;
      case "metadata_standard": return <MetadataStandard party={m.account.party || "ALL"} />;
      case "policy_queries": return <PolicyQueries />;
      case "term_graph_feedback": return <PolicyQueries title="menu.term_graph_feedback" />;
      case "adoption_dashboard": return <AdoptionDashboard me={m} />;
      case "quality_report": return <QualityReport me={m} />;
      case "knowledge_gaps": return <KnowledgeGaps me={m} />;
      case "feedback_tickets": return <FeedbackTickets me={m} />;
      case "readiness_assessment": return <Readiness me={m} />;
      case "parsing_check": return <ParsingCheck />;
      case "chunking_check": return <ChunkingCheck />;
      case "index_build": return <IndexBuild me={m} />;
      case "test_environment": return <TestEnvironment me={m} />;
      case "release_records": return <ReleaseRecords me={m} />;
      case "retrieval_quality": return <RetrievalQuality me={m} />;
      case "system_status": return <SystemStatus />;
      case "models_tools": return <ModelsTools me={m} />;
      case "field_configuration": return <FieldConfiguration />;
      default:
        return <div className="page"><h2>{t(`menu.${item}`)}</h2><p className="muted">{t("page.coming_soon")}</p></div>;
    }
  };
  const onRequest = !!params.get("id") && !!detail;
  const body = !onRequest || !me ? <p className="muted pad">{t("panel.open_request")}</p>
    : tab === "metadata" ? <CompareTab d={detail!} me={me} focusField={focusField} setFocusField={setFocusField} />
      : tab === "source_text" ? <OriginalTab d={detail!} /> : <DiscussionTab d={detail!} me={me} />;
  return (
    <Shell
      iface="PLATFORM"
      extraItems={["request"]}
      panelTabs={[{ key: "metadata" }, { key: "source_text" }, { key: "discussion", icon: "messages" }]}
      panel={{ open, setOpen, tab, setTab, body, max, setMax }}
      render={page}
    />
  );
}

function Overview({ me }: { me: Me }) {
  const { t } = useI18n();
  return (
    <div className="page">
      {me.menu.map((g) => (
        <section key={g.group} className="overview-group">
          <h3>{t(`group.${g.group}`)}</h3>
          <div className="cards">
            {g.items.map((it) => <Link key={it} to={`/platform/${it}`} className="area"><b>{t(`menu.${it}`)}</b><span className="area-desc">{t(`home.${it}`)}</span></Link>)}
          </div>
        </section>
      ))}
    </div>
  );
}
