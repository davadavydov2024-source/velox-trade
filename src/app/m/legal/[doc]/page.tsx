import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { LEGAL, LEGAL_DOCS, getLegalDoc } from "@/lib/messenger/legal";
import { CookieSettingsButton } from "@/components/CookieConsent";
import "@/components/messenger/auth-slasher.css";
import "@/components/messenger/auth-notify.css";
import { NxGem } from "@/components/messenger/NotifyParts";

type Props = { params: Promise<{ doc: string }> };

export function generateStaticParams() {
  return LEGAL_DOCS.map((d) => ({ doc: d.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { doc } = await params;
  const d = getLegalDoc(doc);
  return { title: d ? `${d.title} — ${LEGAL.product}` : LEGAL.product, robots: { index: true, follow: true } };
}

export default async function LegalPage({ params }: Props) {
  const { doc } = await params;
  const d = getLegalDoc(doc);
  if (!d) notFound();

  return (
    <div className="sl-auth nx-auth">
      <NxGem className="corner always" />
      <div className="nx-col nx-legal">
        <div className="nx-top">
          <Link href="/m" className="nx-back" aria-label="Назад"><ArrowLeft size={18} /></Link>
          <span className="nx-brand-sm">{LEGAL.product}</span>
        </div>
        <h1 className="nx-h1">{d.title}</h1>
        <p className="nx-p">Действует с {LEGAL.updated}</p>

        <div className="nx-doc">
          {d.sections.map((s) => (
            <section key={s.h}>
              <h2>{s.h}</h2>
              {s.p.map((t, i) => <p key={i}>{t}</p>)}
            </section>
          ))}
          {d.slug === "cookies" && <CookieSettingsButton className="nx-btn nx-btn-ghost-solid">Настройки cookie</CookieSettingsButton>}
        </div>

        <nav className="nx-doc-nav" aria-label="Другие документы">
          {LEGAL_DOCS.filter((x) => x.slug !== d.slug).map((x) => (
            <Link key={x.slug} href={`/m/legal/${x.slug}`}>{x.title}</Link>
          ))}
        </nav>
      </div>
    </div>
  );
}
