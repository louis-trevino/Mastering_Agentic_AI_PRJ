import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { navigate, useLocalStorage, useRoute } from "./hooks";
import type { AppConfig, ReportSummary, ResearchSettings } from "./types";
import Header from "./components/Header";
import HomeView from "./components/HomeView";
import ReportView from "./components/ReportView";
import ReportsDrawer from "./components/ReportsDrawer";
import RunView from "./components/RunView";
import Toast, { type ToastMessage } from "./components/Toast";

const DEFAULT_SETTINGS: ResearchSettings = { num_competitors: 3, news_days: 90, review: true, use_cache: true };

export default function App() {
  const route = useRoute();
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [configError, setConfigError] = useState("");
  const [settings, setSettings] = useLocalStorage("mkt-settings", DEFAULT_SETTINGS);
  const [reports, setReports] = useState<ReportSummary[]>([]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);

  const refreshReports = useCallback(() => {
    api.reports().then(setReports, () => setReports([]));
  }, []);

  useEffect(() => {
    api.config().then(
      (cfg) => {
        setConfig(cfg);
        setConfigError("");
      },
      (err: Error) => setConfigError(err.message),
    );
    refreshReports();
  }, [refreshReports]);

  // Keep stored settings within the server's limits
  useEffect(() => {
    if (config && settings.num_competitors > config.max_competitors)
      setSettings({ ...settings, num_competitors: config.max_competitors });
  }, [config, settings, setSettings]);

  const onRunFinished = useCallback(
    (reportId: string) => {
      refreshReports();
      navigate({ kind: "report", id: reportId }, { replace: true });
    },
    [refreshReports],
  );

  const clearCache = async () => {
    try {
      const { removed } = await api.clearCache();
      setToast({ text: `Removed ${removed} cached ${removed === 1 ? "entry" : "entries"}` });
    } catch (err) {
      setToast({ text: (err as Error).message, error: true });
    }
  };

  return (
    <div className="app">
      <Header
        model={config?.model}
        reportCount={reports.length}
        onHome={() => navigate({ kind: "home" })}
        onOpenReports={() => setDrawerOpen(true)}
      />

      {configError && (
        <div className="banner banner-error" role="alert">
          {configError}
        </div>
      )}

      <main className="main">
        {route.kind === "home" && (
          <HomeView
            config={config}
            settings={settings}
            onSettingsChange={setSettings}
            recentReports={reports.slice(0, 4)}
          />
        )}
        {route.kind === "run" && (
          <RunView key={route.id} runId={route.id} maxCompetitors={config?.max_competitors ?? 5} onFinished={onRunFinished} />
        )}
        {route.kind === "report" && <ReportView key={route.id} reportId={route.id} />}
      </main>

      <ReportsDrawer
        open={drawerOpen}
        reports={reports}
        activeId={route.kind === "report" ? route.id : null}
        cacheTtlHours={config?.cache_ttl_hours}
        onClose={() => setDrawerOpen(false)}
        onOpen={(id) => {
          setDrawerOpen(false);
          navigate({ kind: "report", id });
        }}
        onClearCache={clearCache}
      />

      <Toast message={toast} onDone={() => setToast(null)} />
    </div>
  );
}
