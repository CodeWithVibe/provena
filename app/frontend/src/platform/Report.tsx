// Exported reports for management: a cover (title, period, date, prepared by) and the report body, printed to PDF by the
// browser. The page underneath stays as it was, so closing the print dialog returns to it.
import { ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Me } from "../api";
import { useI18n } from "../i18n";
import { Logo } from "../shared/Shell";

export function ExportReport({ me, title, period, asOf, body, label }: {
  me: Me; title: string; period: string; asOf: string; body: () => ReactNode; label?: string;
}) {
  const { t, accountName, enumLabel } = useI18n();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!on) return;
    document.body.classList.add("print-mode");
    const done = () => { document.body.classList.remove("print-mode"); setOn(false); };
    window.addEventListener("afterprint", done);
    const timer = setTimeout(() => window.print(), 400);      // let charts render first
    return () => { clearTimeout(timer); window.removeEventListener("afterprint", done); document.body.classList.remove("print-mode"); };
  }, [on]);
  return (
    <>
      <button className="chip primary export-btn" data-tip={t("report.export_tip")} onClick={() => setOn(true)}>
        <i className="ti ti-file-type-pdf" aria-hidden="true" />{label || t("report.export_pdf")}</button>
      {on && createPortal(
        <div className="print-report">
          <section className="print-cover">
            <div className="pc-brand"><Logo iface="PLATFORM" /><span className="muted">{t("app.name")}</span></div>
            <div className="pc-main">
              <h1>{title}</h1>
              <table className="pc-meta"><tbody>
                <tr><th>{t("report.period")}</th><td>{period}</td></tr>
                <tr><th>{t("report.as_of")}</th><td>{asOf}</td></tr>
                <tr><th>{t("report.prepared_by")}</th><td>{accountName(me.account.account_id)} · {enumLabel("department", me.account.department || "")}</td></tr>
                <tr><th>{t("report.classification")}</th><td>{enumLabel("classification", "GENERAL")}</td></tr>
              </tbody></table>
            </div>
            <p className="pc-note">{t("app.simulation_notice")}</p>
          </section>
          <section className="print-body">
            <h2>{title}<span>{period}</span></h2>
            {body()}
          </section>
        </div>, document.body)}
    </>
  );
}
