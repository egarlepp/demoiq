import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import { useState } from "react";
import { Button, Card, ErrorNote, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { useSettings, type SettingView } from "./adminApi";
import { inputClass } from "./fields";
import { formatDate } from "./format";

const GROUPS: { title: string; prefix: string; about: string }[] = [
  {
    title: "AI provider",
    prefix: "ai.",
    about:
      "When Rescue Me has no saved answer, it drafts one from the synced documentation and links to the pages it used. The model is optional: Anthropic defaults to claude-opus-5-5; for Azure OpenAI, put the deployment name.",
  },
  {
    title: "ImpactIQ",
    prefix: "impactiq.",
    about:
      "Each finished demo lands in ImpactIQ as a draft activity for the presenter (matched by email), who links the opportunity and approves it there; ImpactIQ then logs it to the CRM. The key comes from an ImpactIQ App Admin: My Settings → API Keys, scope activities:log. The activity type defaults to Demo.",
  },
  {
    title: "CriteriaIQ",
    prefix: "criteriaiq.",
    about:
      'When a demo ends with "POC or trial", the presenter can file a CriteriaIQ evaluation request from the wrap-up page (matched by email). CriteriaIQ tells the account team, and its team turns the request into a project. The key comes from CriteriaIQ: Integrations → n8n, DemoIQ preset (scope evaluation-requests:write).',
  },
];

const PLACEHOLDERS: Record<string, string> = {
  "impactiq.baseUrl": "https://impactiq.example.com",
  "impactiq.apiKey": "iqk_…",
  "impactiq.activityType": "Demo",
  "criteriaiq.baseUrl": "https://criteriaiq.example.com",
};

const SELECT_OPTIONS: Record<string, { value: string; label: string }[]> = {
  "ai.provider": [
    { value: "none", label: "None" },
    { value: "anthropic", label: "Anthropic (Claude)" },
    { value: "openai", label: "OpenAI" },
    { value: "azure-openai", label: "Azure OpenAI" },
  ],
};

interface AiTestResult {
  ok: boolean;
  provider?: string;
  model?: string;
  message?: string;
}

function AiTest() {
  const test = useMutation({ mutationFn: () => api<AiTestResult>("/admin/ai/test", { method: "POST" }) });
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <Button type="button" size="sm" onClick={() => test.mutate()} disabled={test.isPending}>
        {test.isPending ? "Testing…" : "Test connection"}
      </Button>
      {test.data &&
        (test.data.ok ? (
          <span className="flex items-center gap-1.5 text-sm text-success" role="status">
            <CheckCircle2 className="size-4" aria-hidden /> Connected. {test.data.model} answered.
          </span>
        ) : (
          <span className="flex items-start gap-1.5 text-sm text-danger" role="alert">
            <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {test.data.message}
          </span>
        ))}
      {test.isError && <ErrorNote error={test.error} />}
    </div>
  );
}

interface ImpactIqTestResult {
  ok: boolean;
  activityType?: string;
  message?: string;
}

function ImpactIqTest() {
  const test = useMutation({ mutationFn: () => api<ImpactIqTestResult>("/admin/impactiq/test", { method: "POST" }) });
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <Button type="button" size="sm" onClick={() => test.mutate()} disabled={test.isPending}>
        {test.isPending ? "Testing…" : "Test connection"}
      </Button>
      {test.data &&
        (test.data.ok ? (
          <span className="flex items-center gap-1.5 text-sm text-success" role="status">
            <CheckCircle2 className="size-4" aria-hidden /> Connected. Demos will be logged as “{test.data.activityType}”.
          </span>
        ) : (
          <span className="flex items-start gap-1.5 text-sm text-danger" role="alert">
            <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {test.data.message}
          </span>
        ))}
      {test.isError && <ErrorNote error={test.error} />}
    </div>
  );
}

interface CriteriaIqTestResult {
  ok: boolean;
  solutions?: number;
  message?: string;
}

function CriteriaIqTest() {
  const test = useMutation({ mutationFn: () => api<CriteriaIqTestResult>("/admin/criteriaiq/test", { method: "POST" }) });
  return (
    <div className="flex flex-wrap items-center gap-3 py-3">
      <Button type="button" size="sm" onClick={() => test.mutate()} disabled={test.isPending}>
        {test.isPending ? "Testing…" : "Test connection"}
      </Button>
      {test.data &&
        (test.data.ok ? (
          <span className="flex items-center gap-1.5 text-sm text-success" role="status">
            <CheckCircle2 className="size-4" aria-hidden /> Connected. CriteriaIQ offers {test.data.solutions} solution
            {test.data.solutions === 1 ? "" : "s"} for POCs.
          </span>
        ) : (
          <span className="flex items-start gap-1.5 text-sm text-danger" role="alert">
            <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {test.data.message}
          </span>
        ))}
      {test.isError && <ErrorNote error={test.error} />}
    </div>
  );
}

function SettingRow({ setting }: { setting: SettingView }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(setting.secret ? "" : String(setting.value ?? ""));
  const [saved, setSaved] = useState(false);
  const save = useMutation({
    mutationFn: (value: string | null) => api<SettingView>(`/admin/settings/${setting.key}`, { method: "PUT", body: { value } }),
    onSuccess: (_d, value) => {
      setSaved(true);
      if (setting.secret || value === null) setDraft("");
      return qc.invalidateQueries({ queryKey: ["admin", "settings"] });
    },
  });
  const id = `setting-${setting.key}`;
  const options = SELECT_OPTIONS[setting.key];
  const unchanged = !setting.secret && draft === String(setting.value ?? "");

  return (
    <div className="grid gap-2 py-3 sm:grid-cols-[12rem_1fr] sm:items-start">
      <div>
        <label htmlFor={id} className="text-sm font-medium">
          {setting.label}
        </label>
        <p className="mt-0.5 flex items-center gap-1 text-xs text-muted">
          {setting.configured ? <CheckCircle2 className="size-3.5 text-success" aria-hidden /> : <CircleDashed className="size-3.5" aria-hidden />}
          {setting.configured ? `Set${setting.updatedAt ? ` ${formatDate(setting.updatedAt)}` : ""}` : "Not set"}
        </p>
      </div>
      <form
        className="flex flex-wrap items-start gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setSaved(false);
          save.mutate(draft.trim());
        }}
      >
        {options ? (
          <select id={id} value={draft} onChange={(e) => setDraft(e.target.value)} className={`${inputClass} max-w-xs`}>
            <option value="" disabled>
              Choose…
            </option>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            id={id}
            type={setting.secret ? "password" : "text"}
            autoComplete="off"
            value={draft}
            placeholder={setting.secret && setting.configured ? "Saved. Type a new value to replace it." : PLACEHOLDERS[setting.key]}
            onChange={(e) => {
              setDraft(e.target.value);
              setSaved(false);
            }}
            className={`${inputClass} max-w-md min-w-0 flex-1`}
          />
        )}
        <Button type="submit" size="sm" disabled={save.isPending || !draft.trim() || unchanged}>
          Save
        </Button>
        {setting.configured && (
          <Button type="button" size="sm" variant="ghost" disabled={save.isPending} onClick={() => save.mutate(null)}>
            Clear
          </Button>
        )}
        {saved && !save.isPending && <span className="self-center text-xs text-success">Saved</span>}
        {save.isError && (
          <div className="basis-full">
            <ErrorNote error={save.error} />
          </div>
        )}
      </form>
    </div>
  );
}

export function SettingsPage() {
  const settings = useSettings();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Integrations</h1>
        <p className="text-sm text-muted">Keys are stored encrypted and are never shown again after saving.</p>
      </div>
      {settings.isPending ? (
        <Spinner />
      ) : settings.isError ? (
        <ErrorNote error={settings.error} />
      ) : (
        GROUPS.map((g) => (
          <Card key={g.prefix} className="px-4 py-2 sm:px-5">
            <div className="border-b border-border py-3">
              <h2 className="font-semibold">{g.title}</h2>
              <p className="text-sm text-muted">{g.about}</p>
            </div>
            <div className="divide-y divide-border">
              {settings.data
                .filter((s) => s.key.startsWith(g.prefix))
                .map((s) => (
                  <SettingRow key={`${s.key}:${s.updatedAt ?? ""}`} setting={s} />
                ))}
              {g.prefix === "ai." && <AiTest />}
              {g.prefix === "impactiq." && <ImpactIqTest />}
              {g.prefix === "criteriaiq." && <CriteriaIqTest />}
            </div>
          </Card>
        ))
      )}
    </div>
  );
}
