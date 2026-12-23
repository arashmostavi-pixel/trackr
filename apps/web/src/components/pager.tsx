import Link from "next/link";
import { sayer } from "@/lib/i18n";

/** Previous and next for long lists. */
export function Pager({ page, pages, href, locale }: { page: number; pages: number; href: (p: number) => string; locale: "en" | "ro" }) {
  const say = sayer(locale);
  return (
    <nav className="bar pager" aria-label={say("Pages", "Pagini")}>
      {page > 1 && <Link className="btn" href={href(page - 1)}>{say("Previous", "Înapoi")}</Link>}
      <span className="muted small">{say(`Page ${page} of ${pages}`, `Pagina ${page} din ${pages}`)}</span>
      {page < pages && <Link className="btn" href={href(page + 1)}>{say("Next", "Înainte")}</Link>}
    </nav>
  );
}
