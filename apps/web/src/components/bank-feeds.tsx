import { type Feed, feedEnv, listBanks } from "@trackr/domain/bank-feed";
import { date } from "@/lib/format";
import { type Locale, sayer } from "@/lib/i18n";
import { disconnectFeedAction } from "@/app/(app)/bank/actions";
import { FeedSync } from "./bank-inbox";
import { ConfirmButton } from "./client-bits";
import { Icon } from "./icons";

const ago = (iso: string | null, L: Locale) => {
  if (!iso) return null;
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  const f = new Intl.RelativeTimeFormat(L === "ro" ? "ro-RO" : "en-GB", { numeric: "auto" });
  return min < 60 ? f.format(-min, "minute") : min < 2880 ? f.format(-Math.round(min / 60), "hour") : f.format(-Math.round(min / 1440), "day");
};

/** The live connections: state, last update, when approval ends, and connecting another bank. */
export async function BankFeeds({ feeds, locale: L, canAdmin, canWrite }: { feeds: Feed[]; locale: Locale; canAdmin: boolean; canWrite: boolean }) {
  const say = sayer(L);
  const env = feedEnv();
  let banks: string[] = [];
  let problem = env.problem;
  if (env.configured && canAdmin) {
    try { banks = (await listBanks("RO", env)).map((b) => b.name); } catch (err) { problem = err instanceof Error ? err.message : String(err); }
  }
  const connect = (name?: string) => `/api/bank/connect${name ? `?${new URLSearchParams({ bank: name })}` : ""}`;
  return (
    <section className="bk-feeds">
      {feeds.map((f) => {
        const renew = f.status === "error" || f.daysLeft <= 14;
        return (
          <div key={f.id} className="bk-feed">
            <span className={`bk-dot ${f.status === "error" ? "bad" : renew || f.lastError ? "warn" : "good"}`} aria-hidden />
            <div className="bk-feed-t">
              <b>{f.bank}</b>
              <span>{f.lastError ?? [f.lastSyncAt ? `${say("updated", "actualizat")} ${ago(f.lastSyncAt, L)}` : say("first update", "prima actualizare"), say(`${f.accounts.length} account${f.accounts.length === 1 ? "" : "s"}`, f.accounts.length === 1 ? "1 cont" : `${f.accounts.length} conturi`), say(`approved until ${date(f.validUntil, L)}`, `aprobat până la ${date(f.validUntil, L)}`)].join(" · ")}</span>
            </div>
            <div className="bar">
              {canAdmin && renew && banks.includes(f.bank) && <a className="btn sm primary" href={connect(f.bank)}>{say("Renew approval", "Reînnoiește aprobarea")}</a>}
              {canWrite && <FeedSync id={f.id} auto={!f.lastTryAt} locale={L} disabled={f.status === "error"} />}
              {canAdmin && <form action={disconnectFeedAction}><input type="hidden" name="id" value={f.id} /><ConfirmButton className="btn sm" label={say("Disconnect", "Deconectează")} message={say("Stop reading this bank? Transactions already in Trackr stay.", "Oprești citirea acestei bănci? Tranzacțiile din Trackr rămân.")} /></form>}
            </div>
          </div>
        );
      })}
      {problem && canAdmin && <div className="notice err">{problem}</div>}
      {banks.length > 0 && (
        <form action="/api/bank/connect" method="get" className="bk-feed add">
          <Icon name="bank" size={18} />
          <div className="bk-feed-t"><b>{feeds.length ? say("Connect another bank", "Conectează altă bancă") : say("Connect your bank", "Conectează banca")}</b><span>{say("You approve at your own bank. Trackr can only read, never pay.", "Aprobi la banca ta. Trackr poate doar citi, niciodată plăti.")}</span></div>
          <div className="bar">
            <select name="bank" required defaultValue="" aria-label={say("Bank", "Banca")}><option value="" disabled>{say("Choose your bank", "Alege banca")}</option>{banks.map((b) => <option key={b}>{b}</option>)}</select>
            <button className={`btn sm${feeds.length ? "" : " primary"}`} type="submit">{say("Connect", "Conectează")}</button>
          </div>
        </form>
      )}
      {!env.configured && canAdmin && (
        <details className="bk-feed-setup">
          <summary><Icon name="bank" size={18} /><span><b>{say("Live bank connection: ready, waiting for its key", "Conexiune live la bancă: pregătită, așteaptă cheia")}</b> <span className="muted">{say("Until then, upload statements.", "Până atunci, încarcă extrase.")}</span></span></summary>
          <ol className="ef-guide">
            <li>{say("Create an account at enablebanking.com, the licensed provider that reads Banca Transilvania, BCR, ING, BRD, Raiffeisen, UniCredit and others.", "Creează un cont pe enablebanking.com, furnizorul autorizat care citește Banca Transilvania, BCR, ING, BRD, Raiffeisen, UniCredit și altele.")}</li>
            <li>{say("Register an application there with this redirect address:", "Înregistrează acolo o aplicație cu această adresă de redirecționare:")}<code className="ef-code">{env.redirectUri}</code></li>
            <li>{say("Put the application ID and its private key (.pem) in .env as ENABLEBANKING_APP_ID and ENABLEBANKING_PRIVATE_KEY, then restart Trackr.", "Pune ID-ul aplicației și cheia privată (.pem) în .env ca ENABLEBANKING_APP_ID și ENABLEBANKING_PRIVATE_KEY, apoi repornește Trackr.")}</li>
            <li>{say("Choose your bank here and approve in its app.", "Alege banca aici și aprobă în aplicația ei.")}</li>
          </ol>
        </details>
      )}
    </section>
  );
}
