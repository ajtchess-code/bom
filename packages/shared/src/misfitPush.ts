export const pushCopy = {
  en: ["Port Battle", "Tap to sign up"],
  es: ["Batalla portuaria", "Toca para inscribirte"],
  ko: ["항구전", "눌러서 참가 신청"],
  zh: ["港口战", "点击报名"],
  fr: ["Bataille de port", "Appuyez pour vous inscrire"],
  de: ["Hafenschlacht", "Zum Anmelden tippen"],
  ru: ["Бой за порт", "Нажмите, чтобы записаться"],
};

export function invitePreview(
  battle: { port_name: string; starts_at: Date | string; attacker: string; defender: string },
  language: string,
  timeZone: string,
) {
  const code = language.split("-")[0].toLowerCase();
  const locale = Object.hasOwn(pushCopy, code) ? (code as keyof typeof pushCopy) : "en";
  const [title, action] = pushCopy[locale];
  const time = new Intl.DateTimeFormat(locale, {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(battle.starts_at));
  return {
    title: title + " · " + battle.port_name,
    body: [battle.attacker + " vs " + battle.defender, time, action].join(" · "),
  };
}
