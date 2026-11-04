import Sidebar from '../components/Sidebar';
import Header from '../components/Header';

export default function AuthenticatedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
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
