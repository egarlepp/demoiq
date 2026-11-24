import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Copy, Plus, Trash2, XCircle } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ROLES, type Role } from "@shared/roles";
import type { SsoConfigBody, SsoConfigView, SsoProvider } from "@shared/sso";
import { Button, Card, ErrorNote, Spinner } from "../components/ui";
import { api } from "../lib/api";
import { Field, TextInput, Toggle, inputClass } from "./fields";

interface SsoAdminData {
  disabledByEnv: boolean;
  providers: SsoConfigView[];
}

const ROLE_LABEL: Record<Role, string> = {
  rep: "Sales rep",
  se: "Sales engineer",
  admin: "Admin",
};

const SETUP: Record<
  SsoProvider,
  { title: string; steps: string[]; groupsHint: string }
> = {
  okta: {
    title: "Okta",
    steps: [
      "In Okta, create an OIDC Web Application with the authorization code grant.",
      "Add the sign-in redirect URI below, and assign the people or groups who should use DemoIQ.",
      "Copy the client id and client secret here, then test and turn sign-in on.",
    ],
    groupsHint:
      'To map groups, add a "groups" claim to the ID token in Okta (for example, a filter that matches DemoIQ groups).',
  },
  azure: {
    title: "Microsoft Entra ID",
    steps: [
      "In Entra ID, register an app for accounts in this directory only, with the redirect URI below as a Web redirect URI.",
      "Create a client secret under Certificates & secrets.",
      "Copy the directory (tenant) id, application (client) id and secret here, then test and turn sign-in on.",
    ],
    groupsHint:
      "Entra sends group object ids, not names, unless the groups claim is set to send names. Use whichever it sends.",
  },
};

function toForm(v: SsoConfigView): Required<SsoConfigBody> {
  return {
    enabled: v.enabled,
    issuerUrl: v.issuerUrl,
    tenantId: v.tenantId,
    clientId: v.clientId,
    clientSecret: "",
    allowNewUsers: v.allowNewUsers,
    allowedDomains: v.allowedDomains,
    defaultRole: v.defaultRole === "admin" ? "se" : v.defaultRole,
    groupClaim: v.groupClaim,
    roleMapping: v.roleMapping,
    syncRoleOnSignIn: v.syncRoleOnSignIn,
  };
}

function ProviderCard({ view }: { view: SsoConfigView }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(() => toForm(view));
  const [domainsText, setDomainsText] = useState(
    view.allowedDomains.join(", "),
  );
  const [copied, setCopied] = useState(false);
  const setup = SETUP[view.provider];
  const id = (name: string) => `sso-${view.provider}-${name}`;

  const save = useMutation({
    mutationFn: () => {
      const allowedDomains = domainsText
        .split(/[\s,;]+/)
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      const roleMapping = form.roleMapping.filter((m) => m.group.trim());
      return api<SsoConfigView>(`/admin/sso/${view.provider}`, {
        method: "PUT",
        body: { ...form, allowedDomains, roleMapping },
      });
    },
    onSuccess: () => {
      setForm((f) => ({ ...f, clientSecret: "" }));
      return qc.invalidateQueries({ queryKey: ["admin", "sso"] });
    },
  });
  const test = useMutation({
    mutationFn: () =>
      api<{ ok: boolean; issuer?: string; message?: string }>(
        `/admin/sso/${view.provider}/test`,
        { method: "POST" },
      ),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    test.reset();
    save.mutate();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(view.redirectUri);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Card className="p-4 sm:p-5">
      <form onSubmit={submit} className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">{setup.title}</h2>
            <p className="text-sm text-muted">
              {view.enabled
                ? `On. People see "Sign in with ${view.label}".`
                : "Off."}
            </p>
          </div>
          <Toggle
            id={id("enabled")}
            checked={form.enabled}
            onChange={(v) => setForm({ ...form, enabled: v })}
            label="Turn on"
          />
        </div>

        <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
          {setup.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>

        <Field
          label="Redirect URI"
          hint="Taken from the address you opened DemoIQ on. If it isn't the one users sign in at, set PUBLIC_APP_URL."
        >
          <div className="flex gap-2">
            <input
              readOnly
              value={view.redirectUri}
              aria-label="Redirect URI"
              className={`${inputClass} font-mono text-xs`}
            />
            <Button
              type="button"
              size="sm"
              onClick={() => void copy()}
              title="Copy"
            >
              <Copy className="size-3.5" aria-hidden />{" "}
              {copied ? "Copied" : "Copy"}
            </Button>
          </div>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          {view.provider === "okta" ? (
            <Field
              label="Okta domain"
              htmlFor={id("issuer")}
              hint="Like acme.okta.com, or a custom authorization server URL."
            >
              <TextInput
                id={id("issuer")}
                value={form.issuerUrl}
                placeholder="acme.okta.com"
                onChange={(v) => setForm({ ...form, issuerUrl: v })}
              />
            </Field>
          ) : (
            <Field
              label="Directory (tenant) id"
              htmlFor={id("tenant")}
              hint="The GUID, or a verified domain like acme.com."
            >
              <TextInput
                id={id("tenant")}
                value={form.tenantId}
                onChange={(v) => setForm({ ...form, tenantId: v })}
              />
            </Field>
          )}
          <Field label="Client id" htmlFor={id("client")}>
            <TextInput
              id={id("client")}
              value={form.clientId}
              onChange={(v) => setForm({ ...form, clientId: v })}
            />
          </Field>
          <Field
            label="Client secret"
            htmlFor={id("secret")}
            hint={
              view.clientSecretSet
                ? "Saved and encrypted. Leave blank to keep it."
                : "Stored encrypted."
            }
          >
            <input
              id={id("secret")}
              type="password"
              autoComplete="off"
              value={form.clientSecret}
              placeholder={view.clientSecretSet ? "••••••••" : undefined}
              onChange={(e) =>
                setForm({ ...form, clientSecret: e.target.value })
              }
              className={inputClass}
            />
          </Field>
        </div>

        <fieldset className="space-y-3 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-medium">New people</legend>
          <Toggle
            id={id("jit")}
            checked={form.allowNewUsers}
            onChange={(v) => setForm({ ...form, allowNewUsers: v })}
            label="Create a DemoIQ account the first time someone signs in"
          />
          <p className="text-xs text-muted">
            When this is off, only people an admin has already added can sign
            in. People who already have a DemoIQ account confirm their password
            once to link it.
          </p>
          {form.allowNewUsers && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Allowed email domains"
                htmlFor={id("domains")}
                hint="Comma-separated, like acme.com, acme.co.uk"
              >
                <TextInput
                  id={id("domains")}
                  value={domainsText}
                  onChange={setDomainsText}
                />
              </Field>
              <Field
                label="Role for new people"
                htmlFor={id("role")}
                hint="Unless a group below gives a higher one."
              >
                <select
                  id={id("role")}
                  value={form.defaultRole}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      defaultRole: e.target.value as "rep" | "se",
                    })
                  }
                  className={inputClass}
                >
                  <option value="rep">{ROLE_LABEL.rep}</option>
                  <option value="se">{ROLE_LABEL.se}</option>
                </select>
              </Field>
            </div>
          )}
        </fieldset>

        <fieldset className="space-y-3 rounded-lg border border-border p-4">
          <legend className="px-1 text-sm font-medium">Groups to roles</legend>
          <p className="text-xs text-muted">
            {setup.groupsHint} The highest matching role wins.
          </p>
          <Field label="Groups claim name" htmlFor={id("claim")}>
            <TextInput
              id={id("claim")}
              value={form.groupClaim}
              onChange={(v) => setForm({ ...form, groupClaim: v })}
            />
          </Field>
          {form.roleMapping.map((m, i) => (
            <div
              key={i}
              className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2"
            >
              <input
                aria-label={`Group ${i + 1}`}
                value={m.group}
                placeholder="Group name or id"
                onChange={(e) =>
                  setForm({
                    ...form,
                    roleMapping: form.roleMapping.map((x, j) =>
                      j === i ? { ...x, group: e.target.value } : x,
                    ),
                  })
                }
                className={inputClass}
              />
              <select
                aria-label={`Role for group ${i + 1}`}
                value={m.role}
                onChange={(e) =>
                  setForm({
                    ...form,
                    roleMapping: form.roleMapping.map((x, j) =>
                      j === i ? { ...x, role: e.target.value as Role } : x,
                    ),
                  })
                }
                className={`${inputClass} w-auto`}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    roleMapping: form.roleMapping.filter((_, j) => j !== i),
                  })
                }
                className="rounded-md p-2 text-muted hover:bg-subtle hover:text-danger"
                aria-label={`Remove group ${i + 1}`}
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
          ))}
          <div>
            <button
              type="button"
              onClick={() =>
                setForm({
                  ...form,
                  roleMapping: [
                    ...form.roleMapping,
                    { group: "", role: "rep" },
                  ],
                })
              }
              className="inline-flex items-center gap-1 text-sm text-primary hover:underline"
            >
              <Plus className="size-4" aria-hidden /> Add group
            </button>
          </div>
          <div className="border-t border-border pt-3">
            <Toggle
              id={id("sync")}
              checked={form.syncRoleOnSignIn}
              onChange={(v) => setForm({ ...form, syncRoleOnSignIn: v })}
              label="Update roles from groups at every sign-in"
            />
          </div>
          <p className="text-xs text-muted">
            Off: groups set the role only when an account is created, and admins
            manage roles on the Users page afterwards. On: role changes made there are
            overwritten at the next sign-in. The last admin is never demoted.
          </p>
        </fieldset>

        {save.isError && <ErrorNote error={save.error} />}
        {test.data &&
          (test.data.ok ? (
            <p
              className="flex items-center gap-2 text-sm text-success"
              role="status"
            >
              <CheckCircle2 className="size-4" aria-hidden /> Connected to{" "}
              {test.data.issuer}
            </p>
          ) : (
            <p
              className="flex items-start gap-2 text-sm text-danger"
              role="alert"
            >
              <XCircle className="mt-0.5 size-4 shrink-0" aria-hidden />{" "}
              {test.data.message}
            </p>
          ))}
        {test.isError && <ErrorNote error={test.error} />}

        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={save.isPending}>
            {save.isPending ? "Saving…" : "Save"}
          </Button>
          <Button
            type="button"
            disabled={test.isPending || !view.clientSecretSet}
            onClick={() => test.mutate()}
            title={view.clientSecretSet ? undefined : "Save the settings first"}
          >
            {test.isPending ? "Testing…" : "Test connection"}
          </Button>
          {save.isSuccess && !save.isPending && (
            <span className="text-xs text-success">Saved</span>
          )}
        </div>
      </form>
    </Card>
  );
}

export function SignInSettingsPage() {
  const data = useQuery({
    queryKey: ["admin", "sso"],
    queryFn: () => api<SsoAdminData>("/admin/sso"),
  });
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Sign-in</h1>
        <p className="text-sm text-muted">
          Let people sign in with Okta or Microsoft Entra ID. Email and password
          sign-in stays available, so an admin can always get in.
        </p>
      </div>
      {data.data?.disabledByEnv && (
        <p
          className="rounded-lg border border-warn/40 bg-warn/10 p-3 text-sm text-warn"
          role="status"
        >
          Single sign-on is switched off on the server (SSO_DISABLE=true).
          Settings can be saved but nobody can use them until that is removed.
        </p>
      )}
      {data.isPending ? (
        <Spinner />
      ) : data.isError ? (
        <ErrorNote error={data.error} />
      ) : (
        data.data.providers.map((p) => (
          <ProviderCard key={p.provider} view={p} />
        ))
      )}
    </div>
  );
}
