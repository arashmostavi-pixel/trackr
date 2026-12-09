import type { Health } from "@/lib/debt";
import { sayer } from "@/lib/i18n";

export function HealthLabel({ h, locale, none = false }: { h: Health; locale: "en" | "ro"; none?: boolean }) {
  const say = sayer(locale);
  const text = { good: say("All good", "În regulă"), warn: say("Close to the limit", "Aproape de limită"), bad: say("Limit broken", "Limită depășită"), flat: none ? say("No conditions set", "Fără condiții") : say("Not measurable yet", "Încă nu se poate calcula") }[h];
  return <span className={`status ${h}`}>{text}</span>;
}

