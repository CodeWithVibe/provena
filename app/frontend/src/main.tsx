import { Component, lazy, ReactNode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { api } from "./api";
import { I18nProvider, useI18n } from "./i18n";
import { Login } from "./Login";
import { EditMenu } from "./shared/EditMenu";
import "./styles.css";


function report(e: unknown) {
  const err = e instanceof Error ? e : new Error(String(e));
  api("/api/assistant/client-errors", {
    method: "POST", body: JSON.stringify({ message: err.message, stack: err.stack || "", url: location.pathname + location.search }),
  }).catch(() => undefined);
}

function ErrorPage({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <div className="error-page">
      <span className="mark big"><i className="ti ti-sparkles" aria-hidden="true" /></span>
      <h2>{t("error.page_title")}</h2>
      <p className="muted">{t("error.page_saved")}</p>
      <button className="chip primary big" onClick={onRetry}><i className="ti ti-refresh" aria-hidden="true" />{t("error.page_retry")}</button>
    </div>
  );
}

// If a screen fails to render, try once more on its own (answers are already saved), then show a friendly page.
class Boundary extends Component<{ children: ReactNode }, { failed: boolean; tries: number }> {
  state = { failed: false, tries: 0 };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) {
    console.error(e);
    report(e);
    if (this.state.tries === 0) setTimeout(() => this.setState({ failed: false, tries: 1 }), 50);
  }
  render() {
    if (!this.state.failed) return <Frag key={this.state.tries}>{this.props.children}</Frag>;
    if (this.state.tries === 0) return null;
    return <ErrorPage onRetry={() => window.location.reload()} />;
  }
}
const Frag = ({ children }: { children: ReactNode }) => <>{children}</>;

// Separate bundles: business units never download the platform code, and vice versa.
const Assistant = lazy(() => import("./assistant/AssistantApp"));
const Platform = lazy(() => import("./platform/PlatformApp"));

createRoot(document.getElementById("root")!).render(
  <I18nProvider>
    <EditMenu />
    <Boundary>
      <BrowserRouter>
        <Suspense fallback={<div className="boot" />}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/assistant/:item?" element={<Assistant />} />
            <Route path="/platform/:item?" element={<Platform />} />
            <Route path="*" element={<Navigate to="/login" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </Boundary>
  </I18nProvider>,
);
