"use client";
// Membership settings and the approval queues (Admin > Membership).
import { useEffect, useState } from "react";
import CommandIcon from "./CommandIcon";
import DiscordPreview from "./DiscordPreview";
import { SaveBar } from "./DesignSystem";
import DiscordOptionsSelect from "./DiscordOptionsSelect";
import RoleTagPicker from "./RoleTagPicker";
import SettingToggle from "./SettingToggle";
import MediaRequestPanel from "./MediaRequestPanel";
import AwayAdminPanel from "./AwayAdminPanel";

type ApiError = { message?: string; error?: string };
async function api(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const response = await fetch(`/api/internal/membership${path}`, { ...init, headers, cache: "no-store" });
  const text = await response.text();
  let body: any = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { error: text };
  }
  if (!response.ok)
    throw new Error(
      (body as ApiError).message ?? (body as ApiError).error ?? `Request failed (${response.status})`,
    );
  return body;
}
const hex = (n: any) =>
  `#${Number(n ?? 0)
    .toString(16)
    .padStart(6, "0")
    .slice(-6)
    .toUpperCase()}`;
export default function MembershipDashboard({
  initialRoster,
  adminData,
  initialRequests,
}: {
  initialRoster: { groups?: { members: { id: string; name: string }[] }[] };
  adminData: any;
  initialRequests: any[];
}) {
  const [requests, setRequests] = useState(initialRequests);
  const [adminMeta, setAdminMeta] = useState<any>(adminData),
    [adminState, setAdminState] = useState<any>(adminData?.settings ?? {});
  const [refreshingOptions, setRefreshingOptions] = useState(false),
    [notice, setNotice] = useState("");
  const discord = adminMeta?.discord ?? { roles: [], textChannels: [], categories: [] };
  async function refreshDiscordOptions() {
    setRefreshingOptions(true);
    try {
      const fresh = await api("/discord-context");
      setAdminMeta((current: any) => ({ ...current, discord: fresh.discord }));
      toast("Discord options refreshed. Unsaved changes preserved.");
    } catch (e: any) {
      toast(e.message);
    } finally {
      setRefreshingOptions(false);
    }
  }
  async function refresh() {
    const [q, meta] = await Promise.all([api("/custom-roles"), api("/settings")]);
    setRequests(q);
    setAdminMeta(meta);
    setAdminState(meta.settings ?? {});
  }
  function toast(message: string) {
    setNotice(message);
    window.setTimeout(() => setNotice((current) => (current === message ? "" : current)), 5500);
  }
  async function decide(id: string, approved: boolean) {
    try {
      await api(`/custom-roles/${id}/decision`, { method: "POST", body: JSON.stringify({ approved }) });
      toast(`Role request ${approved ? "approved" : "declined"}.`);
      await refresh();
    } catch (e: any) {
      toast(e.message);
    }
  }
  async function saveSettings() {
    try {
      await api("/settings", {
        method: "PUT",
        body: JSON.stringify({
          welcomeEnabled: Boolean(adminState.welcome_enabled),
          welcomeChannelId: adminState.welcome_channel_id || null,
          applicationUrl: adminState.application_url || null,
          tradeUrl: adminState.trade_url || null,
          tradeRoleId: adminState.trade_role_id || null,
          diplomacyEnabled: Boolean(adminState.diplomacy_enabled),
          diplomacyCategoryId: adminState.diplomacy_category_id || null,
          diplomacyRoleId: adminState.diplomacy_role_id || null,
          diplomacyArchiveChannelId: adminState.diplomacy_archive_channel_id || null,
          diplomacyVoiceEnabled: Boolean(adminState.diplomacy_voice_enabled),
          customRolesEnabled: Boolean(adminState.custom_roles_enabled),
          customRoleApprovalChannelId: adminState.custom_role_approval_channel_id || null,
          customRoleApprovalRoleId: adminState.custom_role_approval_role_id || null,
          customRoleAnchorRoleId: adminState.custom_role_anchor_role_id || null,
          memberRoleId: adminState.member_role_id || null,
          allianceRoleId: adminState.alliance_role_id || null,
          memberConsoleChannelId: adminState.member_console_channel_id || null,
          rosterEnabled: Boolean(adminState.roster_enabled),
          officerRoleIds: adminState.officer_role_ids ?? [],
          leaveEnabled: Boolean(adminState.leave_enabled),
          leaveOfficerRoleId: adminState.leave_officer_role_id || null,
          leaveReminderChannelId: adminState.leave_reminder_channel_id || null,
          afkRoleId: adminState.afk_role_id || null,
          bom2MemberRoleId: adminState.bom2_member_role_id || null,
          bom2AfkRoleId: adminState.bom2_afk_role_id || null,
          leaveMemberRoleIds: adminState.leave_member_role_ids ?? [],
        }),
      });
      toast("Membership settings saved. Discord panels will repair themselves automatically.");
      await refresh();
    } catch (e: any) {
      toast(e.message);
    }
  }
  const memberLabel = (id: string) =>
    initialRoster.groups?.flatMap((g) => g.members).find((m) => m.id === String(id))?.name ?? id;
  const adminDirty = Boolean(
    JSON.stringify(adminState) !== JSON.stringify(adminMeta?.settings ?? {}),
  );
  useEffect(() => {
    window.dispatchEvent(new CustomEvent("bom:dirty", { detail: { dirty: adminDirty } }));
    return () => {
      window.dispatchEvent(new CustomEvent("bom:dirty", { detail: { dirty: false } }));
    };
  }, [adminDirty]);

  return (
    <div className="membershipExperience">
      {notice && (
        <button className="notice membershipNotice" onClick={() => setNotice("")}>
          {notice}
        </button>
      )}
      <section className="membershipAdmin">
          <article className="membershipPanel welcomeAdminCard">
            <header>
              <span className="eyebrow">WELCOME SYSTEM</span>
              <h2>Welcome & Diplomacy</h2>
              <p>
                The Welcome panel stays at the bottom of its channel and automatically renders the latest
                joiner&apos;s display name, Discord avatar and the official BOM shield.
              </p>
            </header>
            <div className="welcomeAdminSplit">
              <div className="adminFormGrid">
                <SettingToggle
                  label="Welcome panel enabled"
                  checked={Boolean(adminState.welcome_enabled)}
                  onChange={(next) => setAdminState({ ...adminState, welcome_enabled: next })}
                />
                <label>
                  Welcome channel
                  <DiscordOptionsSelect
                    onRefresh={() => void refreshDiscordOptions()}
                    refreshing={refreshingOptions}
                    value={adminState.welcome_channel_id ?? ""}
                    onChange={(e: any) =>
                      setAdminState({ ...adminState, welcome_channel_id: e.target.value || null })
                    }
                  >
                    <option value="">Choose channel</option>
                    {discord.textChannels.map((c: any) => (
                      <option value={c.id} key={c.id}>
                        #{c.name}
                      </option>
                    ))}
                  </DiscordOptionsSelect>
                </label>
                <label>
                  Apply to BOM fallback URL
                  <input
                    value={adminState.application_url ?? ""}
                    onChange={(e: any) => setAdminState({ ...adminState, application_url: e.target.value })}
                    placeholder="Used only when native Recruitment is disabled"
                  />
                  <small>
                    When Recruitment is enabled, the Welcome button starts the native BOM application flow.
                  </small>
                </label>
                <label>
                  Trade with Misfits role
                  <DiscordOptionsSelect
                    onRefresh={() => void refreshDiscordOptions()}
                    refreshing={refreshingOptions}
                    value={adminState.trade_role_id ?? ""}
                    onChange={(e: any) =>
                      setAdminState({ ...adminState, trade_role_id: e.target.value || null })
                    }
                  >
                    <option value="">Choose Trade role</option>
                    {discord.roles.map((r: any) => (
                      <option value={r.id} key={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </DiscordOptionsSelect>
                  <small>
                    Clicking Trade with Misfits on the Welcome panel grants this role immediately.
                  </small>
                </label>
                <SettingToggle
                  label="Diplomacy enabled"
                  checked={Boolean(adminState.diplomacy_enabled)}
                  onChange={(next) => setAdminState({ ...adminState, diplomacy_enabled: next })}
                />
                <label>
                  Diplomacy category
                  <DiscordOptionsSelect
                    onRefresh={() => void refreshDiscordOptions()}
                    refreshing={refreshingOptions}
                    value={adminState.diplomacy_category_id ?? ""}
                    onChange={(e: any) =>
                      setAdminState({ ...adminState, diplomacy_category_id: e.target.value || null })
                    }
                  >
                    <option value="">Choose category</option>
                    {discord.categories.map((c: any) => (
                      <option value={c.id} key={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </DiscordOptionsSelect>
                </label>
                <label>
                  Diplomacy Admiralty role
                  <DiscordOptionsSelect
                    onRefresh={() => void refreshDiscordOptions()}
                    refreshing={refreshingOptions}
                    value={adminState.diplomacy_role_id ?? ""}
                    onChange={(e: any) =>
                      setAdminState({ ...adminState, diplomacy_role_id: e.target.value || null })
                    }
                  >
                    <option value="">Choose role</option>
                    {discord.roles.map((r: any) => (
                      <option value={r.id} key={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </DiscordOptionsSelect>
                </label>
                <label>
                  Transcript archive
                  <DiscordOptionsSelect
                    onRefresh={() => void refreshDiscordOptions()}
                    refreshing={refreshingOptions}
                    value={adminState.diplomacy_archive_channel_id ?? ""}
                    onChange={(e: any) =>
                      setAdminState({ ...adminState, diplomacy_archive_channel_id: e.target.value || null })
                    }
                  >
                    <option value="">No archive channel</option>
                    {discord.textChannels.map((c: any) => (
                      <option value={c.id} key={c.id}>
                        #{c.name}
                      </option>
                    ))}
                  </DiscordOptionsSelect>
                </label>
                <SettingToggle
                  label="Create diplomacy voice room"
                  checked={Boolean(adminState.diplomacy_voice_enabled)}
                  onChange={(next) => setAdminState({ ...adminState, diplomacy_voice_enabled: next })}
                />
              </div>
              <div className="liveEmbedPreviewPanel">
                <span className="cardKicker">LIVE DISCORD PREVIEW</span>
                <DiscordPreview
                  title="Welcome to Band of Misfits"
                  description="Welcome, @captain! The panel below has the fastest routes to apply, trade, or contact diplomacy."
                  image="/branding/defaults/welcome-preview.png"
                  welcomeName={adminState.welcome_last_joiner_name || "Captain"}
                  welcomeAvatar={adminState.welcome_last_joiner_avatar || null}
                  buttons={["I am in the Alliance", "Trade with Misfits", "Diplomacy"]}
                  componentsV2
                />
                <small>
                  Updates immediately as you change Welcome settings. Saving is still required before Discord
                  is changed.
                </small>
              </div>
            </div>
          </article>

          <article className="membershipPanel">
            <header>
              <span className="eyebrow">ROSTER & CONTROL DESK</span>
              <h2>Guild Membership & Discord Control Desk</h2>
              <p>
                Choose the roster role and the channel that owns the persistent BOM Control Desk. The desk
                combines Leave, Discord-role requests, the roster and Music controls, and automatically
                stays at the bottom of the channel.
              </p>
            </header>
            <div className="adminFormGrid">
              <SettingToggle
                label="Guild Roster enabled"
                checked={Boolean(adminState.roster_enabled)}
                onChange={(next) => setAdminState({ ...adminState, roster_enabled: next })}
              />
              <label>
                BOM member role
                <DiscordOptionsSelect
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                  value={adminState.member_role_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, member_role_id: e.target.value || null })
                  }
                >
                  <option value="">All non-bot server members</option>
                  {discord.roles.map((r: any) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
              </label>
              <label>
                Alliance dashboard role
                <DiscordOptionsSelect
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                  value={adminState.alliance_role_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, alliance_role_id: e.target.value || null })
                  }
                >
                  <option value="">No alliance-role access</option>
                  {discord.roles.map((r: any) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
                <small>
                  Events, Music, Port Battles and read-only Guilds & Alliances. Guild members keep their
                  normal access.
                </small>
              </label>
              <label>
                BOM Control Desk channel
                <DiscordOptionsSelect
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                  value={adminState.member_console_channel_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, member_console_channel_id: e.target.value || null })
                  }
                >
                  <option value="">Do not post a Control Desk</option>
                  {discord.textChannels.map((c: any) => (
                    <option value={c.id} key={c.id}>
                      #{c.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
              </label>
              <SettingToggle
                label="Leave of Absence enabled"
                checked={Boolean(adminState.leave_enabled)}
                onChange={(next) => setAdminState({ ...adminState, leave_enabled: next })}
              />
              <label>
                Extra guild member roles to remove on leave
                <RoleTagPicker
                  roles={discord.roles.filter((r: any) => r.id !== adminState.afk_role_id)}
                  value={adminState.leave_member_role_ids ?? []}
                  max={12}
                  onChange={(value: string[]) =>
                    setAdminState({ ...adminState, leave_member_role_ids: value })
                  }
                  onRefresh={() => void refreshDiscordOptions()}
                />
                <small>
                  Optional: e.g. separate BoM 2 membership role. Only roles the user actually holds are
                  removed, and exactly those roles return later.
                </small>
              </label>
              <label>
                BOM AFK role
                <DiscordOptionsSelect
                  value={adminState.afk_role_id ?? ""}
                  onChange={(e: any) => setAdminState({ ...adminState, afk_role_id: e.target.value || null })}
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                >
                  <option value="">Select AFK role</option>
                  {discord.roles.map((r: any) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
                <small>
                  For members with the BOM member role. Membership and AFK roles must be distinct.
                </small>
              </label>
              <label>
                BoM 2 member role
                <DiscordOptionsSelect
                  value={adminState.bom2_member_role_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, bom2_member_role_id: e.target.value || null })
                  }
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                >
                  <option value="">Not configured</option>
                  {discord.roles.map((r: any) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
                <small>Membership role for players in the BoM 2nd guild.</small>
              </label>
              <label>
                BoM 2 AFK role
                <DiscordOptionsSelect
                  value={adminState.bom2_afk_role_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, bom2_afk_role_id: e.target.value || null })
                  }
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                >
                  <option value="">Not configured</option>
                  {discord.roles.map((r: any) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
                <small>
                  AFK role assigned instead of BoM 2 membership. Select both BoM 2 fields together.
                </small>
              </label>
              <div className="awayNotice">
                For extended AFK periods, members should apply in-game to the <b>BoM 2nd guild</b>. This is a
                reminder, not an automatic in-game transfer.
              </div>
              <label>
                Leave officer role
                <DiscordOptionsSelect
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                  value={adminState.leave_officer_role_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, leave_officer_role_id: e.target.value || null })
                  }
                >
                  <option value="">Server managers only</option>
                  {discord.roles.map((r: any) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
                <small>Receives the private leave thread and can mark members returned.</small>
              </label>
              <label>
                Leave return reminders
                <DiscordOptionsSelect
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                  value={adminState.leave_reminder_channel_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, leave_reminder_channel_id: e.target.value || null })
                  }
                >
                  <option value="">Use the Control Desk channel</option>
                  {discord.textChannels.map((c: any) => (
                    <option value={c.id} key={c.id}>
                      #{c.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
                <small>
                  When a return date arrives, the member gets Extend Leave / I Have Returned controls here.
                </small>
              </label>
              <label>
                Officer roster roles
                <RoleTagPicker
                  roles={discord.roles}
                  value={adminState.officer_role_ids ?? []}
                  onChange={(ids) => setAdminState({ ...adminState, officer_role_ids: ids })}
                  onRefresh={() => void refreshDiscordOptions()}
                />
                <small>Members with one of these are marked as officers in the roster.</small>
              </label>
            </div>
          </article>

          <article className="membershipPanel">
            <header>
              <span className="eyebrow">CUSTOM ROLES</span>
              <h2>Role Requests</h2>
              <p>
                Members can submit one pending role request at a time. Approval creates the role or updates
                the personal role already owned by that member.
              </p>
            </header>
            <div className="adminFormGrid">
              <SettingToggle
                label="Custom roles enabled"
                checked={Boolean(adminState.custom_roles_enabled)}
                onChange={(next) => setAdminState({ ...adminState, custom_roles_enabled: next })}
              />
              <label>
                Approval channel
                <DiscordOptionsSelect
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                  value={adminState.custom_role_approval_channel_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, custom_role_approval_channel_id: e.target.value || null })
                  }
                >
                  <option value="">Choose channel</option>
                  {discord.textChannels.map((c: any) => (
                    <option value={c.id} key={c.id}>
                      #{c.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
              </label>
              <label>
                Reviewer role
                <DiscordOptionsSelect
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                  value={adminState.custom_role_approval_role_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, custom_role_approval_role_id: e.target.value || null })
                  }
                >
                  <option value="">Admins only</option>
                  {discord.roles.map((r: any) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
              </label>
              <label>
                Role position anchor
                <DiscordOptionsSelect
                  onRefresh={() => void refreshDiscordOptions()}
                  refreshing={refreshingOptions}
                  value={adminState.custom_role_anchor_role_id ?? ""}
                  onChange={(e: any) =>
                    setAdminState({ ...adminState, custom_role_anchor_role_id: e.target.value || null })
                  }
                >
                  <option value="">No anchor</option>
                  {discord.roles.map((r: any) => (
                    <option value={r.id} key={r.id}>
                      {r.name}
                    </option>
                  ))}
                </DiscordOptionsSelect>
              </label>
            </div>
            <div className="approvalQueue">
              {requests
                .filter((r: any) => r.status === "PENDING")
                .map((r: any) => (
                  <div key={r.id}>
                    <span>
                      <b>{r.requested_name}</b>
                      <small>
                        {memberLabel(r.user_id)} · {hex(r.primary_color)}
                        {r.secondary_color != null ? ` → ${hex(r.secondary_color)}` : ""}
                      </small>
                    </span>
                    <span>
                      <button className="secondaryAction" onClick={() => void decide(r.id, false)}>
                        Decline
                      </button>
                      <button className="primaryAction" onClick={() => void decide(r.id, true)}>
                        Approve
                      </button>
                    </span>
                  </div>
                ))}
              {!requests.some((r: any) => r.status === "PENDING") && (
                <p className="uiEmpty">No requests waiting for review.</p>
              )}
            </div>
          </article>

          <AwayAdminPanel />
          <MediaRequestPanel />
          <SaveBar
            dirty={adminDirty}
            onSave={() => void saveSettings()}
            onReset={() => setAdminState(adminMeta?.settings ?? {})}
          />
      </section>
    </div>
  );
}
