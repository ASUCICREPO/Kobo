import type { Metadata } from 'next';
import './globals.css';
import { AppearanceProvider } from './context/AppearanceContext';
import { UserProvider } from './context/UserContext';
import { Inter } from 'next/font/google';
import Script from 'next/script';

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' });

export const metadata: Metadata = {
  title: 'KoboToolbox Admin',
  description: 'KoboToolbox AI Knowledge Base Admin',
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // suppressHydrationWarning: the init script below adds theme classes to <html> before React hydrates.
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <body className={inter.className}>
        {/* Applies the saved theme and text size before first paint so there is no light flash. */}
        <Script id="appearance-init" strategy="beforeInteractive">
          {`try{var d=document.documentElement,t=localStorage.getItem('kobo-theme'),s=localStorage.getItem('kobo-textsize');if(t==='dark')d.classList.add('dark');if(s==='small'||s==='medium'||s==='large')d.classList.add('text-size-'+s);}catch(e){}`}
        </Script>
        <AppearanceProvider>
          <UserProvider>
            {children}
          </UserProvider>
        </AppearanceProvider>
      </body>
    </html>
  );
}
