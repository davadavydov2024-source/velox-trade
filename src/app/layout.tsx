import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Onest, Unbounded } from "next/font/google";
import { Providers } from "./providers";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { MobileTabBar } from "@/components/MobileTabBar";
import { CookieConsent } from "@/components/CookieConsent";

const onest = Onest({ subsets: ["latin", "cyrillic"], variable: "--font-onest", display: "swap" });
const unbounded = Unbounded({ subsets: ["latin", "cyrillic"], variable: "--font-unbounded", display: "swap" });

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Не запрещаем зум полностью (userScalable: false вредит доступности — люди со слабым
  // зрением не смогут увеличить текст) — просто не даём растянуть страницу больше чем в 2 раза,
  // чтобы при случайном пинче интерфейс не разъезжался.
  maximumScale: 2,
};

export const metadata: Metadata = {
  title: "Velox Trade — Лучший магазин игровых предметов",
  description: "Маркетплейс игровых предметов для Roblox: Grow a Garden, Adopt Me, Blox Fruits, MM2, Blade Ball и другие.",
  applicationName: "Mili Gram",
  manifest: "/api/site-manifest",
  icons: {
    icon: [
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Mili Gram",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body className={`${onest.variable} ${unbounded.variable} bg-bg text-white min-h-screen flex flex-col`}>
        <Providers>
          <Header />
          <main className="flex-1 pb-28 lg:pb-0">{children}</main>
          <Footer />
          <MobileTabBar />
          <CookieConsent />
        </Providers>
      </body>
    </html>
  );
}
