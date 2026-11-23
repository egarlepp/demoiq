import { useMutation, useQueryClient } from "@tanstack/react-query";
import { KeyRound, UserPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { ROLES, type Role } from "@shared/roles";
import { SSO_LABELS } from "@shared/sso";
import { Modal } from "../components/Modal";
import { Button, Card, ErrorNote, Spinner, cx } from "../components/ui";
import { api, type Me } from "../lib/api";
import { useAdminUsers, type AdminUser } from "./adminApi";
import { Field, TextInput, inputClass } from "./fields";
import { formatDate } from "./format";

const ROLE_LABEL: Record<Role, string> = { rep: "Sales rep", se: "Sales engineer", admin: "Admin" };

function useUserMutation<TVars>(fn: (vars: TVars) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ["admin", "users"] }) });
}

function NewUserModal({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ email: "", displayName: "", role: "rep" as Role, password: "" });
  const create = useUserMutation(() => api("/admin/users", { method: "POST", body: form }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(undefined, { onSuccess: onClose });
  };
  return (
    <Modal title="Add a user" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 p-4">
        <Field label="Email" htmlFor="nu-email" hint="Use their work email. It links their demos to ImpactIQ and CriteriaIQ.">
          <input id="nu-email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className={inputClass} />
        </Field>
        <Field label="Name" htmlFor="nu-name">
          <TextInput id="nu-name" value={form.displayName} onChange={(v) => setForm({ ...form, displayName: v })} />
        </Field>
        <Field label="Role" htmlFor="nu-role">
          <select id="nu-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })} className={inputClass}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Temporary password" htmlFor="nu-pw" hint="At least 12 characters. Share it privately.">
          <input id="nu-pw" type="password" autoComplete="new-password" required minLength={12} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputClass} />
        </Field>
        {create.isError && <ErrorNote error={create.error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={create.isPending}>
            Add user
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const [password, setPassword] = useState("");
  const reset = useUserMutation(() => api(`/admin/users/${user.id}`, { method: "PATCH", body: { password } }));
  return (
    <Modal title={`Reset password for ${user.displayName}`} onClose={onClose}>
      <form
        className="space-y-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          reset.mutate(undefined, { onSuccess: onClose });
        }}
      >
        <Field label="New password" htmlFor="rp-pw" hint="At least 12 characters. Their other sessions stay signed in.">
          <input id="rp-pw" type="password" autoComplete="new-password" required minLength={12} value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
        </Field>
        {reset.isError && <ErrorNote error={reset.error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={reset.isPending}>
            Set password
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function UsersPage({ me }: { me: Me }) {
  const users = useAdminUsers();
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<AdminUser | null>(null);
  const [query, setQuery] = useState("");
  const update = useUserMutation(({ id, body }: { id: string; body: Record<string, unknown> }) => api(`/admin/users/${id}`, { method: "PATCH", body }));

  const q = query.trim().toLowerCase();
  const visible = (users.data ?? []).filter((u) => !q || u.displayName.toLowerCase().includes(q) || u.email.includes(q));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Users</h1>
          <p className="text-sm text-muted">Reps and SEs run demos. Admins also edit content and settings.</p>
        </div>
        <Button variant="primary" onClick={() => setAdding(true)}>
          <UserPlus className="size-4" aria-hidden /> Add user
        </Button>
      </div>
      <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name or email" aria-label="Search users" className={cx(inputClass, "max-w-sm")} />
      {update.isError && <ErrorNote error={update.error} />}
      {users.isPending ? (
        <Spinner />
      ) : users.isError ? (
        <ErrorNote error={users.error} />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border">
              <tr className="text-left text-xs text-muted">
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Role</th>
                <th className="px-4 py-2 font-medium">Last sign-in</th>
                <th className="px-4 py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {visible.map((u) => (
                <tr key={u.id} className={cx(u.disabledAt && "text-muted")}>
                  <td className="px-4 py-2.5">
                    {u.displayName}
                    {u.id === me.id && <span className="ml-1.5 text-xs text-muted">(you)</span>}
                    {u.disabledAt && <span className="ml-1.5 rounded-full border border-border px-2 py-0.5 text-[11px]">Disabled</span>}
                    {u.ssoProvider && (
                      <span className="ml-1.5 rounded-full border border-info/40 bg-info/10 px-2 py-0.5 text-[11px] text-info">
                        {SSO_LABELS[u.ssoProvider]} sign-in
                      </span>
                    )}
                    <span className="block text-xs text-muted">{u.email}</span>
                  </td>
                  <td className="px-4 py-2.5">
                    <select
                      aria-label={`Role for ${u.displayName}`}
                      value={u.role}
                      disabled={update.isPending || u.id === me.id}
                      title={u.id === me.id ? "Ask another admin to change your own role" : undefined}
                      onChange={(e) => update.mutate({ id: u.id, body: { role: e.target.value } })}
                      className={cx(inputClass, "w-auto py-1")}
                    >
                      {ROLES.map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap text-muted">{u.lastLoginAt ? formatDate(u.lastLoginAt) : "Never"}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex justify-end gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => setResetting(u)} title="Set a new password">
                        <KeyRound className="size-3.5" aria-hidden />
                        <span className="sr-only sm:not-sr-only">Password</span>
                      </Button>
                      {u.ssoProvider && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={update.isPending}
                          title={
                            u.hasPassword
                              ? "Detach their single sign-on identity. They can link again by signing in with it and confirming their password."
                              : "Detach their single sign-on identity. They have no password, so set one first or they can't sign in."
                          }
                          onClick={() => update.mutate({ id: u.id, body: { unlinkSso: true } })}
                        >
                          Unlink
                        </Button>
                      )}
                      {u.id !== me.id && (
                        <Button
                          size="sm"
                          variant={u.disabledAt ? "secondary" : "danger"}
                          disabled={update.isPending}
                          onClick={() => update.mutate({ id: u.id, body: { disabled: !u.disabledAt } })}
                        >
                          {u.disabledAt ? "Enable" : "Disable"}
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {adding && <NewUserModal onClose={() => setAdding(false)} />}
      {resetting && <ResetPasswordModal user={resetting} onClose={() => setResetting(null)} />}
    </div>
  );
}
