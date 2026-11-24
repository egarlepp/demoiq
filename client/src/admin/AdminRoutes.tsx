import { Route, Switch } from "wouter";
import { CONTENT_TYPES, type ContentType } from "@shared/schema";
import type { Me } from "../lib/api";
import { AdminLayout } from "./AdminLayout";
import { AuditPage } from "./AuditPage";
import { ContentAdmin } from "./ContentAdmin";
import { DocSourcesPage } from "./DocSourcesPage";
import { SettingsPage } from "./SettingsPage";
import { SignInSettingsPage } from "./SignInSettingsPage";
import { UsagePage } from "./UsagePage";
import { UsersPage } from "./UsersPage";

const isContentType = (t: string): t is ContentType => (CONTENT_TYPES as readonly string[]).includes(t);

function ContentRoute({ type, itemKey }: { type: string; itemKey?: string }) {
  if (!isContentType(type)) return <p className="text-muted">Unknown content type.</p>;
  return <ContentAdmin key={type} type={type} selectedKey={itemKey ? decodeURIComponent(itemKey) : null} />;
}

export function AdminRoutes({ me }: { me: Me }) {
  if (me.role !== "admin") {
    return <p className="p-6 text-muted">The admin console is for admins. Ask an admin if you need access.</p>;
  }
  return (
    <AdminLayout>
      <Switch>
        <Route path="/admin" component={UsagePage} />
        <Route path="/admin/content/:type">{(p) => <ContentRoute type={p.type} />}</Route>
        <Route path="/admin/content/:type/:key">{(p) => <ContentRoute type={p.type} itemKey={p.key} />}</Route>
        <Route path="/admin/users">
          <UsersPage me={me} />
        </Route>
        <Route path="/admin/sign-in" component={SignInSettingsPage} />
        <Route path="/admin/integrations" component={SettingsPage} />
        <Route path="/admin/docs" component={DocSourcesPage} />
        <Route path="/admin/audit" component={AuditPage} />
        <Route>
          <p className="text-muted">Page not found.</p>
        </Route>
      </Switch>
    </AdminLayout>
  );
}
