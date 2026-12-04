import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Gabarito — o caminhão certo na rua certa",
  description:
    "Roteirização de cargas pesadas com a dimensão real do conjunto, restrições urbanas brasileiras e validação diária do dimensionamento.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
