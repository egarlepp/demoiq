import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleDashed,
  ClipboardCheck,
  KeyRound,
  Plug,
  PlugZap,
  Settings,
  Sparkles,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Link } from "wouter";
import type { DocSourceView } from "@shared/doc-sources";
import type { SsoConfigView } from "@shared/sso";
import { Button, Card, ErrorNote, Spinner, cx } from "../components/ui";
import { api } from "../lib/api";
import { useSettings, type SettingView } from "./adminApi";
import { CriteriaIqIcons } from "./CriteriaIqIcons";
import { inputClass } from "./fields";
import { formatDate } from "./format";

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
            <CheckCircle2 className="size-4" aria-hidden /> Connected. Demos will be logged as “{test.data.activityType}
            ”.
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
    mutationFn: (value: string | null) =>
      api<SettingView>(`/admin/settings/${setting.key}`, { method: "PUT", body: { value } }),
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
          {setting.configured ? (
            <CheckCircle2 className="size-3.5 text-success" aria-hidden />
          ) : (
            <CircleDashed className="size-3.5" aria-hidden />
          )}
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
            placeholder={
              setting.secret && setting.configured
                ? "Saved. Type a new value to replace it."
                : PLACEHOLDERS[setting.key]
            }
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

type Status = { tone: "ok" | "off" | "warn"; label: string };

function StatusBadge({ status }: { status: Status }) {
  const Icon = status.tone === "ok" ? CheckCircle2 : status.tone === "warn" ? XCircle : CircleDashed;
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        status.tone === "ok" && "border-success/40 bg-success/10 text-success",
        status.tone === "warn" && "border-warn/40 bg-warn/10 text-warn",
        status.tone === "off" && "border-border bg-subtle text-muted",
      )}
    >
      <Icon className="size-3.5" aria-hidden /> {status.label}
    </span>
  );
}

/**
 * One integration, laid out like ImpactIQ's Admin → Integrations cards: an icon tile that turns
 * green when connected, the name and what it does, a status badge, and either a Configure toggle
 * that opens the settings in place or a link to the page that holds them.
 */
function IntegrationCard({
  icon: Icon,
  name,
  description,
  status,
  href,
  children,
}: {
  icon: LucideIcon;
  name: string;
  description: ReactNode;
  status: Status;
  href?: string;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3 p-4 sm:p-5">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className={cx(
              "flex size-9 shrink-0 items-center justify-center rounded-lg",
              status.tone === "ok" ? "bg-success/15 text-success" : "bg-subtle text-muted",
            )}
            aria-hidden
          >
            <Icon className="size-4" />
          </span>
          <div className="min-w-0">
            <h2 className="font-medium">{name}</h2>
            <p className="mt-0.5 max-w-prose text-sm text-muted">{description}</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <StatusBadge status={status} />
          {href ? (
            <Link
              href={href}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs hover:bg-subtle"
            >
              <Settings className="size-3.5" aria-hidden /> Configure <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => setOpen((o) => !o)}
              aria-expanded={open}
              aria-controls={bodyId}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs hover:bg-subtle"
            >
              <Settings className="size-3.5" aria-hidden /> Configure
              {open ? <ChevronUp className="size-3.5" aria-hidden /> : <ChevronDown className="size-3.5" aria-hidden />}
            </button>
          )}
        </div>
      </div>
      {open && !href && (
        <div id={bodyId} className="divide-y divide-border border-t border-border px-4 sm:px-5">
          {children}
        </div>
      )}
    </Card>
  );
}

const set = (settings: SettingView[], key: string) => settings.find((s) => s.key === key);
const isSet = (settings: SettingView[], key: string) => Boolean(set(settings, key)?.configured);

function rowsFor(settings: SettingView[], prefix: string) {
  return settings
    .filter((s) => s.key.startsWith(prefix))
    .map((s) => <SettingRow key={`${s.key}:${s.updatedAt ?? ""}`} setting={s} />);
}

interface SsoAdminData {
  disabledByEnv: boolean;
  providers: SsoConfigView[];
}

export function SettingsPage() {
  const settings = useSettings();
  const sso = useQuery({ queryKey: ["admin", "sso"], queryFn: () => api<SsoAdminData>("/admin/sso") });
  const docs = useQuery({
    queryKey: ["admin", "doc-sources"],
    queryFn: () => api<DocSourceView[]>("/admin/docs/sources"),
  });

  if (settings.isPending) return <Spinner />;
  if (settings.isError) return <ErrorNote error={settings.error} />;
  const all = settings.data;

  const connected = (ok: boolean, partly: boolean): Status =>
    ok
      ? { tone: "ok", label: "Connected" }
      : partly
        ? { tone: "warn", label: "Incomplete" }
        : { tone: "off", label: "Not connected" };
  const aiProvider = String(set(all, "ai.provider")?.value ?? "none");
  const aiStatus = connected(
    aiProvider !== "none" && isSet(all, "ai.apiKey"),
    aiProvider !== "none" || isSet(all, "ai.apiKey"),
  );
  const iqStatus = connected(
    isSet(all, "impactiq.baseUrl") && isSet(all, "impactiq.apiKey"),
    isSet(all, "impactiq.baseUrl") || isSet(all, "impactiq.apiKey"),
  );
  const ciqStatus = connected(
    isSet(all, "criteriaiq.baseUrl") && isSet(all, "criteriaiq.apiKey"),
    isSet(all, "criteriaiq.baseUrl") || isSet(all, "criteriaiq.apiKey"),
  );

  const ssoStatus = (provider: SsoConfigView | undefined): Status =>
    sso.data?.disabledByEnv
      ? { tone: "off", label: "Turned off on the server" }
      : provider?.enabled
        ? { tone: "ok", label: "On" }
        : { tone: "off", label: "Off" };
  const sources = docs.data ?? [];
  const syncing = sources.filter((d) => d.enabled);
  const docsStatus: Status = !docs.data
    ? { tone: "off", label: "…" }
    : syncing.length
      ? {
          tone: syncing.some((d) => d.lastSyncStatus === "error") ? "warn" : "ok",
          label: `${syncing.length} ${syncing.length === 1 ? "source" : "sources"}`,
        }
      : { tone: "off", label: "None" };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Integrations</h1>
        <p className="text-sm text-muted">
          Connect DemoIQ to sign-in, ImpactIQ, CriteriaIQ, an AI provider and your product documentation. Keys are
          stored encrypted and are never shown again after saving.
        </p>
      </div>

      {(["okta", "azure"] as const).map((p) => {
        const provider = sso.data?.providers.find((v) => v.provider === p);
        return (
          <IntegrationCard
            key={p}
            icon={KeyRound}
            name={p === "okta" ? "Okta single sign-on" : "Microsoft Entra ID single sign-on"}
            description={`Lets people sign in with ${p === "okta" ? "Okta" : "their Microsoft work account"}. Set up on the Sign-in page.`}
            status={ssoStatus(provider)}
            href="/admin/sign-in"
          />
        );
      })}

      <IntegrationCard
        icon={iqStatus.tone === "ok" ? PlugZap : Plug}
        name="ImpactIQ"
        description="Each finished demo lands in ImpactIQ as a draft activity for the presenter (matched by email), who links the opportunity and approves it there; ImpactIQ then logs it to the CRM. Setup offers the presenter's ImpactIQ demo types. The key comes from an ImpactIQ App Admin: My Settings → API Keys, scope activities:log. The activity type defaults to Demo."
        status={iqStatus}
      >
        {rowsFor(all, "impactiq.")}
        <ImpactIqTest />
      </IntegrationCard>

      <IntegrationCard
        icon={ClipboardCheck}
        name="CriteriaIQ"
        description='When a demo ends with "POC or trial", the presenter can file a CriteriaIQ evaluation request from the wrap-up page (matched by email). CriteriaIQ tells the account team, and its team turns the request into a project. The key comes from CriteriaIQ: Integrations → n8n, DemoIQ preset (scope evaluation-requests:write).'
        status={ciqStatus}
      >
        {rowsFor(all, "criteriaiq.")}
        <CriteriaIqTest />
        <CriteriaIqIcons ready={isSet(all, "criteriaiq.baseUrl") && isSet(all, "criteriaiq.apiKey")} />
      </IntegrationCard>

      <IntegrationCard
        icon={Sparkles}
        name="AI provider"
        description="When Rescue Me has no saved answer, it drafts one from the synced documentation and links to the pages it used. The model is optional: Anthropic defaults to claude-opus-5-5; for Azure OpenAI, put the deployment name."
        status={aiStatus}
      >
        {rowsFor(all, "ai.")}
        <AiTest />
      </IntegrationCard>

      <IntegrationCard
        icon={BookOpen}
        name="Documentation sources"
        description="GitHub repositories and websites DemoIQ copies so Rescue Me can answer from your product documentation."
        status={docsStatus}
        href="/admin/docs"
      />
    </div>
  );
}
