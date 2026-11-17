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

// Applies the saved theme and text size before first paint so there is no light flash.
// ADR: plain inline <script> in <head>, not next/script | in the App Router, beforeInteractive is queued and runs after first paint.
const APPEARANCE_INIT = `try{var d=document.documentElement,t=localStorage.getItem('kobo-theme'),s=localStorage.getItem('kobo-textsize');if(t==='dark')d.classList.add('dark');if(s==='small'||s==='medium'||s==='large')d.classList.add('text-size-'+s);}catch(e){}`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // suppressHydrationWarning: the init script adds theme classes to <html> before React hydrates.
    <html lang="en" className={inter.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: APPEARANCE_INIT }} />
      </head>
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
