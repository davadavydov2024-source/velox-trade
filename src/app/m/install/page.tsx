import type { Metadata } from "next";
import "@/components/messenger/auth-slasher.css";
import "@/components/messenger/auth-notify.css";
import { InstallGuide } from "@/components/messenger/InstallGuide";

export const metadata: Metadata = {
  title: "Как установить MiliGram и пользоваться — MiliGram",
  description: "Установка MiliGram на Android, iPhone и Windows и короткая инструкция: регистрация, чаты, отложенная отправка, безопасность.",
  robots: { index: true, follow: true },
};

export default function InstallPage() {
  return <InstallGuide />;
}
