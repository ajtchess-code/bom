"use client";
// Nickname prefixes, connected roles, and the check that compares every member with them.
import { useState } from "react";
import DiscordOptionsSelect from "./DiscordOptionsSelect";
import RoleTagPicker from "./RoleTagPicker";

const roleName = (id: string, roles: any[]) => roles.find((r) => String(r.id) === String(id))?.name ?? `Deleted role ${id}`;

export default function GuildRules({ api, meta: adminMeta, toast, refresh, refreshOptions: refreshDiscordOptions, refreshing: refreshingOptions }: {
  api: (path: string, init?: RequestInit) => Promise<any>; meta: any; toast: (message: string) => void;
  refresh: () => Promise<void>; refreshOptions: () => Promise<void>; refreshing: boolean;
}) {
  const [audit, setAudit] = useState<any>(null),
    [auditing, setAuditing] = useState(false),
    [prefixRole, setPrefixRole] = useState(""),
    [prefix, setPrefix] = useState(""),
    [sourceRole, setSourceRole] = useState(""),
    [destRoles, setDestRoles] = useState<string[]>([]);
  const discord = adminMeta?.discord ?? { roles: [] };
  async function runAudit() {
    setAuditing(true);
    try {
      setAudit(await api("/audit"));
      toast("Prefix and Role Connections audit complete. Review each issue before applying changes.");
    } catch (e: any) {
      toast(e.message);
    } finally {
      setAuditing(false);
    }
  }
  async function applyAudit(uid: string, applyPrefix: boolean, applyConnections: boolean) {
    try {
      await api(`/audit/${encodeURIComponent(uid)}/apply`, {
        method: "POST",
        body: JSON.stringify({ applyPrefix, applyConnections }),
      });
      toast("Selected correction applied to Discord.");
      await runAudit();
    } catch (e: any) {
      toast(e.message);
    }
  }
  async function savePrefix() {
    if (!prefixRole) return;
    try {
      await api(`/prefixes/${prefixRole}`, { method: "PUT", body: JSON.stringify({ prefix }) });
      toast("Guild Prefix rule saved and applied.");
      await refresh();
    } catch (e: any) {
      toast(e.message);
    }
  }
  async function deletePrefix(roleId: string) {
    try {
      await api(`/prefixes/${roleId}`, { method: "DELETE" });
      toast("Guild Prefix rule removed.");
      await refresh();
    } catch (e: any) {
      toast(e.message);
    }
  }
  async function saveConnection() {
    if (!sourceRole) return;
    try {
      await api(`/connections/${sourceRole}`, {
        method: "PUT",
        body: JSON.stringify({ destinationRoleIds: destRoles }),
      });
      toast("Role Connection saved and applied to current role holders.");
      await refresh();
    } catch (e: any) {
      toast(e.message);
    }
  }
  async function deleteConnection(roleId: string) {
    try {
      await api(`/connections/${roleId}`, { method: "DELETE" });
      toast("Role Connection removed. Roles already granted to members were left in place.");
      await refresh();
    } catch (e: any) {
      toast(e.message);
    }
  }
  return (
    <>
          <article className="membershipPanel prefixAuditPanel">
            <header>
              <span className="eyebrow">ADMIRALTY AUDIT</span>
              <h2>Guild Prefix & Role Connections Audit</h2>
              <p>
                Scan every Discord member for duplicate/mismatched prefixes and missing linked roles. Nothing
                changes until you approve an individual correction.
              </p>
            </header>
            <button className="goldButton" type="button" disabled={auditing} onClick={() => void runAudit()}>
              {auditing ? "Scanning Discord…" : "Scan All Members"}
            </button>
            {audit && (
              <>
                <p>
                  {audit.scanned} members scanned · {audit.totalIssues} issues found
                  {audit.truncated ? " · first 600 displayed" : ""}
                </p>
                <div className="prefixAuditQueue">
                  {audit.issues.map((x: any) => (
                    <article key={x.userId}>
                      <div>
                        <b>{x.current}</b>
                        <small>Suggested: {x.proposed}</small>
                        <small>{x.reasons.join(" · ")}</small>
                        {x.missingRoleNames?.length > 0 && (
                          <small>Missing linked roles: {x.missingRoleNames.join(", ")}</small>
                        )}
                      </div>
                      <div className="controlRow">
                        {x.current !== x.proposed && !x.conflict && (
                          <button
                            type="button"
                            className="outlineButton"
                            onClick={() => void applyAudit(x.userId, true, false)}
                          >
                            Fix Prefix
                          </button>
                        )}
                        {x.missingRoleIds?.length > 0 && (
                          <button
                            type="button"
                            className="outlineButton"
                            onClick={() => void applyAudit(x.userId, false, true)}
                          >
                            Add Connected Roles
                          </button>
                        )}
                        {x.conflict && <small>Conflicting guild roles — resolve manually first</small>}
                      </div>
                    </article>
                  ))}
                  {!audit.issues.length && <p className="uiEmpty">No prefix or connection problems found.</p>}
                </div>
              </>
            )}
          </article>
          <article className="membershipPanel">
            <header>
              <span className="eyebrow">GUILD PREFIX</span>
              <h2>Nickname Prefix Rules</h2>
              <p>
                Highest matching Discord role wins when a member has multiple configured prefixes. Existing
                members are reconciled when a rule changes.
              </p>
            </header>
            <div className="inlineAdminForm">
              <DiscordOptionsSelect
                onRefresh={() => void refreshDiscordOptions()}
                refreshing={refreshingOptions}
                value={prefixRole}
                onChange={(e: any) => setPrefixRole(e.target.value)}
              >
                <option value="">Choose role</option>
                {discord.roles.map((r: any) => (
                  <option value={r.id} key={r.id}>
                    {r.name}
                  </option>
                ))}
              </DiscordOptionsSelect>
              <input value={prefix} onChange={(e: any) => setPrefix(e.target.value)} placeholder="[BOM]" />
              <button className="primaryAction" disabled={!prefixRole} onClick={() => void savePrefix()}>
                Save rule
              </button>
            </div>
            <div className="ruleList">
              {(adminMeta?.prefixes ?? []).map((r: any) => (
                <div key={r.role_id}>
                  <span>
                    <b>{r.prefix}</b>
                    <small>{roleName(r.role_id, discord.roles)}</small>
                  </span>
                  <button className="textButton dangerText" onClick={() => void deletePrefix(r.role_id)}>
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </article>

          <article className="membershipPanel">
            <header>
              <span className="eyebrow">ROLE CONNECTIONS</span>
              <h2>Connected Roles</h2>
              <p>
                Receiving the source role grants up to five linked roles. Just like the Python bot, removing
                the source role does not remove roles already granted.
              </p>
            </header>
            <div className="inlineAdminForm connectionForm">
              <DiscordOptionsSelect
                onRefresh={() => void refreshDiscordOptions()}
                refreshing={refreshingOptions}
                value={sourceRole}
                onChange={(e: any) => setSourceRole(e.target.value)}
              >
                <option value="">Source role</option>
                {discord.roles.map((r: any) => (
                  <option value={r.id} key={r.id}>
                    {r.name}
                  </option>
                ))}
              </DiscordOptionsSelect>
              <RoleTagPicker
                roles={discord.roles.filter((r: any) => r.id !== sourceRole)}
                value={destRoles}
                max={5}
                onChange={setDestRoles}
                onRefresh={() => void refreshDiscordOptions()}
              />
              <button className="primaryAction" disabled={!sourceRole} onClick={() => void saveConnection()}>
                Save connection
              </button>
            </div>
            <div className="ruleList">
              {(adminMeta?.connections ?? []).map((r: any) => (
                <div key={r.source_role_id}>
                  <span>
                    <b>{roleName(r.source_role_id, discord.roles)}</b>
                    <small>
                      →{" "}
                      {(r.destination_role_ids ?? [])
                        .map((id: string) => roleName(id, discord.roles))
                        .join(", ") || "No linked roles"}
                    </small>
                  </span>
                  <button
                    className="textButton dangerText"
                    onClick={() => void deleteConnection(r.source_role_id)}
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          </article>
    </>
  );
}
