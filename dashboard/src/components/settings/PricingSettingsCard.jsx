import React, { useEffect, useState } from "react";
import { copy, getCopyLocale } from "../../lib/copy";
import { getLocalApiAuthHeaders } from "../../lib/local-api-auth";
import { SectionCard } from "./Controls.jsx";

const PRICING_PATH = "/functions/tokentracker-pricing";

export function PricingSettingsCard() {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState("");

  useEffect(() => {
    let cancelled = false;
    fetch(PRICING_PATH, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Pricing status unavailable");
        const data = await response.json();
        if (!cancelled) setStatus(data);
      })
      .catch(() => { if (!cancelled) setFeedback("settings.pricing.load_failed"); });
    return () => { cancelled = true; };
  }, []);

  async function refresh() {
    setBusy(true);
    setFeedback("");
    try {
      const response = await fetch(PRICING_PATH, {
        method: "POST", headers: await getLocalApiAuthHeaders(), cache: "no-store",
      });
      const data = await response.json();
      if (data.source) setStatus(data);
      if (!response.ok || !data.ok) throw new Error("Pricing refresh failed");
      setFeedback("settings.pricing.updated");
    } catch {
      setFeedback("settings.pricing.failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard title={copy("settings.pricing.title")}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="text-sm text-oai-gray-600 dark:text-oai-gray-400">
          <p>{copy("settings.pricing.schedule")}</p>
          <p className="mt-1 text-xs">
            {status?.fetched_at
              ? copy("settings.pricing.last_updated", { time: new Date(status.fetched_at).toLocaleString(getCopyLocale()) })
              : copy("settings.pricing.fallback")}
          </p>
        </div>
        <button
          type="button" disabled={busy} onClick={() => void refresh()}
          className="rounded-lg border border-oai-gray-300 px-3 py-2 text-sm font-medium text-oai-black hover:bg-oai-gray-100 disabled:opacity-50 dark:border-oai-gray-700 dark:text-white dark:hover:bg-oai-gray-800"
        >
          {copy(busy ? "settings.pricing.updating" : "settings.pricing.button")}
        </button>
      </div>
      <p role="status" aria-live="polite" className="mt-2 text-sm text-oai-gray-600 dark:text-oai-gray-400">
        {feedback ? copy(feedback) : null}
      </p>
    </SectionCard>
  );
}
