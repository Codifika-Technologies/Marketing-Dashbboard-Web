import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import './workspace.css';

const inter = localFont({
  src: '../public/fonts/inter.woff2',
  variable: '--font-inter',
  display: 'swap',
});
const manrope = localFont({
  src: '../public/fonts/manrope.woff2',
  variable: '--font-display',
  display: 'swap',
});
export const metadata: Metadata = {
  title: { default: 'Codifika · Espacio comercial', template: '%s · Codifika Marketing' },
  description: 'Espacio privado para el equipo comercial de Codifika.',
  robots: { index: false, follow: false },
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body className={`${inter.variable} ${manrope.variable}`}>{children}</body>
    </html>
  );
}
