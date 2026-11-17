'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Sidebar from '../components/Sidebar';
import Header from '../components/Header';
import { getIdToken } from '../lib/auth';

export default function AuthenticatedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);

  // Route guard: render nothing until a stored token is confirmed.
  // Tokens live in localStorage, so this can only run on the client.
  useEffect(() => {
    if (getIdToken()) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
      setAuthorized(true);
    } else {
      router.replace('/login');
    }
  }, [router]);

  if (!authorized) return null;

  return (
    /*
      height: 100vh + overflow: hidden on the outer shell means the
      browser never gets a scrollbar — it has nothing to scroll.
      position: relative makes it the positioning anchor for <main>.
    */
    <div
      style={{
        position: 'relative',
        height: '100vh',
        overflow: 'hidden',
        background: 'var(--c-bg-page)',
        fontFamily: 'Inter, sans-serif',
      }}
    >
      {/* Fixed top nav — always on top */}
      <Header />
      {/* Fixed sidebar — always visible */}
      <Sidebar />
      {/*
        Main content area sits in the space right of the sidebar and below
        the header. overflow-y: auto gives it its OWN scrollbar when the
        page content is taller than the viewport — the browser never scrolls.
      */}
      <main
        style={{
          position: 'absolute',
          top: '73px',
          left: '265px',
          right: 0,
          bottom: 0,
          overflowY: 'auto',
          background: 'var(--c-bg-page)',
          boxSizing: 'border-box',
        }}
      >
        {children}
      </main>
    </div>
  );
}
