import type { Metadata } from 'next';
import './globals.css';
import { AppearanceProvider } from './context/AppearanceContext';
import { UserProvider } from './context/UserContext';
import { Inter } from 'next/font/google';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

export const metadata: Metadata = {
  title: 'KoboToolbox Admin',
  description: 'KoboToolbox AI Knowledge Base Admin',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className={inter.className}>
        <AppearanceProvider>
          <UserProvider>
            {children}
          </UserProvider>
        </AppearanceProvider>
      </body>
    </html>
  );
}
