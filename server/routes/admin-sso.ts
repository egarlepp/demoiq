import { Router } from "express";
import { ssoConfigs, type SsoConfig } from "@shared/schema";
import { AZURE_MULTI_TENANT, SSO_LABELS, SSO_PROVIDERS, isSsoProvider, ssoConfigBody, type SsoConfigView, type SsoProvider } from "@shared/sso";
import { requireRole } from "../auth/middleware";
import { hasProviderSettings, normalizeOktaIssuer, redirectUriFor, type SsoService } from "../auth/sso";
import type { Db } from "../db";
import type { Env } from "../env";
import { publicBaseUrl } from "../lib/public-url";
import { auditFromRequest } from "../lib/audit";
import { encryptSecret } from "../lib/crypto";
import { HttpError, ok, parseBody } from "../lib/http";

function view(baseUrl: string, provider: SsoProvider, row: SsoConfig | undefined): SsoConfigView {
  return {
    provider,
    label: SSO_LABELS[provider],
    enabled: row?.enabled ?? false,
    issuerUrl: row?.issuerUrl ?? "",
    tenantId: row?.tenantId ?? "",
    clientId: row?.clientId ?? "",
    clientSecretSet: Boolean(row?.clientSecret),
    allowNewUsers: row?.allowNewUsers ?? false,
    allowedDomains: row?.allowedDomains ?? [],
    defaultRole: row?.defaultRole ?? "rep",
    groupClaim: row?.groupClaim ?? "groups",
    roleMapping: Object.entries(row?.roleMapping ?? {}).map(([group, role]) => ({ group, role })),
    syncRoleOnSignIn: row?.syncRoleOnSignIn ?? false,
    redirectUri: redirectUriFor(baseUrl, provider),
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

function parseProvider(raw: unknown): SsoProvider {
  if (!isSsoProvider(raw)) throw new HttpError(404, "unknown_provider", "Unknown sign-in provider");
  return raw;
}

export function adminSsoRouter(db: Db, env: Env, sso: SsoService): Router {
  const router = Router();
  router.use(requireRole("admin"));

  router.get("/", async (req, res) => {
    const rows = await db.select().from(ssoConfigs);
    ok(res, {
      disabledByEnv: env.SSO_DISABLE,
      providers: SSO_PROVIDERS.map((p) => view(publicBaseUrl(env, req), p, rows.find((r) => r.provider === p))),
    });
  });

  router.put("/:provider", async (req, res) => {
    const provider = parseProvider(req.params.provider);
    const body = parseBody(ssoConfigBody, req.body);
    const existing = await sso.getRow(provider);

    let issuerUrl: string | null = null;
    let tenantId: string | null = null;
    if (provider === "okta" && body.issuerUrl) {
      issuerUrl = normalizeOktaIssuer(body.issuerUrl);
      const url = URL.canParse(issuerUrl) ? new URL(issuerUrl) : null;
      const local = env.NODE_ENV !== "production" && url?.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
      if (!url || (url.protocol !== "https:" && !local)) throw new HttpError(400, "invalid_issuer", "The Okta domain must be an https:// address");
    }
    if (provider === "azure" && body.tenantId) {
      if (AZURE_MULTI_TENANT.has(body.tenantId.toLowerCase())) {
        throw new HttpError(400, "invalid_tenant", "Use your directory (tenant) id or domain, not a multi-tenant endpoint");
      }
      if (!/^[A-Za-z0-9.-]{3,200}$/.test(body.tenantId)) throw new HttpError(400, "invalid_tenant", "That doesn't look like a tenant id or domain");
      tenantId = body.tenantId;
    }
    const clientSecret = body.clientSecret ? encryptSecret(body.clientSecret, env.ENCRYPTION_KEY) : (existing?.clientSecret ?? null);
    const values = {
      enabled: body.enabled,
      issuerUrl,
      tenantId,
      clientId: body.clientId || null,
      clientSecret,
      allowNewUsers: body.allowNewUsers,
      allowedDomains: [...new Set(body.allowedDomains)],
      defaultRole: body.defaultRole,
      groupClaim: body.groupClaim,
      roleMapping: Object.fromEntries(body.roleMapping.map((m) => [m.group, m.role])),
      syncRoleOnSignIn: body.syncRoleOnSignIn,
      updatedBy: req.user!.id,
      updatedAt: new Date(),
    };
    if (values.enabled && !hasProviderSettings({ provider, ...values })) {
      throw new HttpError(400, "incomplete", `Fill in the ${provider === "azure" ? "tenant" : "Okta domain"}, client id and client secret before turning sign-in on`);
    }
    if (values.allowNewUsers && values.allowedDomains.length === 0) {
      throw new HttpError(400, "domains_required", "List at least one email domain that may create accounts");
    }
    const [saved] = await db
      .insert(ssoConfigs)
      .values({ provider, ...values })
      .onConflictDoUpdate({ target: ssoConfigs.provider, set: values })
      .returning();
    sso.forget(provider);
    await auditFromRequest(db, req, {
      action: "sso.update",
      targetType: "sso",
      targetId: provider,
      detail: { enabled: values.enabled, allowNewUsers: values.allowNewUsers, secretChanged: Boolean(body.clientSecret) },
    });
    ok(res, view(publicBaseUrl(env, req), provider, saved));
  });

  /** Runs discovery with the saved settings, so an admin can check them before turning sign-in on. */
  router.post("/:provider/test", async (req, res) => {
    const provider = parseProvider(req.params.provider);
    const row = await sso.getRow(provider);
    if (!row || !hasProviderSettings(row)) throw new HttpError(400, "incomplete", "Save the settings first");
    sso.forget(provider);
    try {
      const config = await sso.discover(row);
      const meta = config.serverMetadata();
      ok(res, { ok: true, issuer: meta.issuer, authorizationEndpoint: meta.authorization_endpoint ?? null });
    } catch (err) {
      ok(res, { ok: false, message: err instanceof Error ? err.message : String(err) });
    }
  });


  return router;
}
