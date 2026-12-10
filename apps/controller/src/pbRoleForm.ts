// Port battle signup by role, in one Discord pop-up for up to four battles at once.
//
// Discord allows five questions per pop-up, so: one role dropdown per open battle (the one you clicked first, then the
// soonest others, up to four), and a last question for Horn and the Gold Flare, which apply to every battle you join.
// Each dropdown takes up to three roles. Leaving one empty skips that battle, or leaves it if you were
// signed up. Your status (attending, running late, standby…) is kept as it was; new signups are Attending.
import {
  CheckboxGroupBuilder,
  CheckboxGroupOptionBuilder,
  LabelBuilder,
  ModalBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
} from "discord.js";
import { PB_ROLES, PB_MAX_ROLES, cleanPbRoles } from "@bom/shared";

export const ROLE_FORM_BATTLES = 4;

export type RoleFormBattle = { id: string; port_name: string; rate?: number | null; starts_at?: string | null };
export type RoleFormMine = { roles: string[]; signedUp: boolean };

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const rateText = (rate?: number | null) => (rate ? `${rate}${["st", "nd", "rd"][rate - 1] ?? "th"} rate` : "");

/** Which battles go in the pop-up: the one clicked, then the soonest other open battles, four at most. */
export function roleFormBattles(all: RoleFormBattle[], focusId: string) {
  const focus = all.find((b) => b.id === focusId);
  const rest = all
    .filter((b) => b.id !== focusId)
    .sort((a, b) => String(a.starts_at ?? "").localeCompare(String(b.starts_at ?? "")));
  return [...(focus ? [focus] : []), ...rest].slice(0, ROLE_FORM_BATTLES);
}

export function buildRoleModal(
  battles: RoleFormBattle[],
  mine: Record<string, RoleFormMine>,
  duties: { horn: boolean; flare: boolean },
  when: (iso?: string | null) => string,
) {
  const title = battles.length > 1 ? "Sign up for port battles" : `Sign up · ${battles[0]?.port_name ?? "Port Battle"}`;
  const modal = new ModalBuilder().setCustomId(`pb:rolesubmit:${battles[0]?.id ?? "none"}`).setTitle(clip(title, 45));
  const labels = battles.map((b, i) => {
    const m = mine[b.id] ?? { roles: [], signedUp: false };
    const chosen = new Set(cleanPbRoles(m.roles));
    const bits = [rateText(b.rate), when(b.starts_at)].filter(Boolean).join(" · ");
    return new LabelBuilder()
      .setLabel(clip(`${b.port_name}${bits ? ` · ${bits}` : ""}`, 45))
      .setDescription(
        clip(
          m.signedUp
            ? "Up to three roles. Clear it to leave this battle."
            : i === 0
              ? "Pick up to three roles."
              : "Up to three roles, or leave empty to skip this battle.",
          100,
        ),
      )
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId(`r_${b.id}`)
          .setRequired(false)
          .setMinValues(0)
          .setMaxValues(PB_MAX_ROLES)
          .setPlaceholder(i === 0 ? "Choose your roles" : "Skip this battle")
          .addOptions(
            ...PB_ROLES.map((r) =>
              new StringSelectMenuOptionBuilder().setLabel(r).setValue(r).setDefault(chosen.has(r)),
            ),
          ),
      );
  });
  labels.push(
    new LabelBuilder()
      .setLabel("For every battle you join")
      .setDescription("Officers make the final assignments.")
      .setCheckboxGroupComponent(
        new CheckboxGroupBuilder()
          .setCustomId("duties")
          .setRequired(false)
          .setMinValues(0)
          .setMaxValues(2)
          .addOptions(
            new CheckboxGroupOptionBuilder().setLabel("I can play Horn").setValue("HORN").setDefault(duties.horn),
            new CheckboxGroupOptionBuilder().setLabel("I can carry the Gold Flare").setValue("FLARE").setDefault(duties.flare),
          ),
      ),
  );
  return modal.addLabelComponents(...labels);
}

type Fields = { getStringSelectValues(id: string): readonly string[]; getCheckboxGroup(id: string): readonly string[] };

/**
 * Read the submitted pop-up. A battle that was in the pop-up gets `roles` (possibly empty); battles that were not in
 * it are left out. Roles come back in the standard order (Heavy, Combat, Siege…).
 */
export function parseRoleForm(fields: Fields, battleIds: string[]) {
  const picks: Record<string, string[]> = {};
  for (const id of battleIds) {
    let raw: readonly string[] | null = null;
    try {
      raw = fields.getStringSelectValues(`r_${id}`);
    } catch {
      raw = null;
    }
    if (raw) picks[id] = cleanPbRoles([...raw].sort((a, b) => PB_ROLES.indexOf(a as any) - PB_ROLES.indexOf(b as any)));
  }
  let duties: readonly string[] = [];
  try {
    duties = fields.getCheckboxGroup("duties");
  } catch {
    duties = [];
  }
  return { picks, horn: duties.includes("HORN"), flare: duties.includes("FLARE") };
}
