import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Redirect, Route, Switch, useLocation } from "wouter";
import { AdminRoutes } from "./admin/AdminRoutes";
import { AppShell } from "./components/AppShell";
import { ThemeSwitch } from "./components/ThemeSwitch";
import { ErrorNote, Spinner } from "./components/ui";
import { api, type Me } from "./lib/api";
import { DiscoveryPage } from "./pages/DiscoveryPage";
import { HomePage } from "./pages/HomePage";
import { LibraryPage } from "./pages/LibraryPage";
import { FirstRunPage } from "./pages/FirstRunPage";
import { LoginPage } from "./pages/LoginPage";
import { RunPage } from "./pages/RunPage";
import { RunSheetPage } from "./pages/RunSheetPage";
import { SetupPage } from "./pages/SetupPage";
import { SsoResultPage } from "./pages/SsoResultPage";
import { WrapUpPage } from "./pages/WrapUpPage";

export function App() {
  const queryClient = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me | null>("/auth/me") });
  // Only asked when nobody is signed in: a new install shows the first-run setup instead of the sign-in form.
  const setup = useQuery({
    queryKey: ["setup-status"],
    queryFn: () => api<{ needsSetup: boolean }>("/setup/status"),
    enabled: me.isSuccess && !me.data,
  });
  const [location, navigate] = useLocation();
  const onSignedIn = () => {
    if (location.startsWith("/sso/")) navigate("/");
    void queryClient.invalidateQueries({ queryKey: ["me"] });
  };

  if (me.isPending) return <Spinner />;
  if (me.isError) {
    return (
      <div className="p-6">
        <ErrorNote error={new Error(`Could not reach DemoIQ: ${me.error.message}`)} />
      </div>
    );
  }
  if (!me.data) {
    if (setup.isPending) return <Spinner />;
    if (setup.data?.needsSetup) {
      return (
        <div className="min-h-screen px-4 pb-10">
          <div className="flex justify-end py-4">
            <ThemeSwitch />
          </div>
          <FirstRunPage
            onDone={() => {
              navigate("/");
              void queryClient.invalidateQueries({ queryKey: ["setup-status"] });
              void queryClient.invalidateQueries({ queryKey: ["me"] });
            }}
          />
        </div>
      );
    }
    return (
      <div className="min-h-screen">
        <div className="flex justify-end p-4">
          <ThemeSwitch />
        </div>
        {location.startsWith("/sso/result") ? <SsoResultPage onSignedIn={onSignedIn} /> : <LoginPage onSignedIn={onSignedIn} />}
      </div>
    );
  }

  const signOut = async () => {
    await api("/auth/logout", { method: "POST" });
    queryClient.clear();
    await queryClient.invalidateQueries({ queryKey: ["me"] });
  };

  return (
    <AppShell me={me.data} onSignOut={() => void signOut()}>
      <Switch>
        <Route path="/" component={HomePage} />
        <Route path="/library">
          <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
            <LibraryPage />
          </main>
        </Route>
        <Route path="/demo/new" component={SetupPage} />
        <Route path="/demo/:id/discovery">{(p) => <DiscoveryPage id={p.id} />}</Route>
        <Route path="/demo/:id/run">{(p) => <RunPage id={p.id} />}</Route>
        <Route path="/demo/:id/wrap-up">{(p) => <WrapUpPage id={p.id} />}</Route>
        <Route path="/demo/:id/print">{(p) => <RunSheetPage id={p.id} />}</Route>
        <Route path="/sso/result">
          <Redirect to="/" />
        </Route>
        <Route path="/admin">
          <AdminRoutes me={me.data} />
        </Route>
        <Route path="/admin/*">
          <AdminRoutes me={me.data} />
        </Route>
        <Route>
          <p className="p-6 text-muted">Page not found.</p>
        </Route>
      </Switch>
    </AppShell>
  );
}
