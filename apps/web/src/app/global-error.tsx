'use client';

/** Last resort when the root layout itself fails, so no app styles can be assumed. */
export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          textAlign: 'center',
          fontFamily: 'system-ui, sans-serif',
          colorScheme: 'light dark',
        }}
      >
        <title>Something went wrong · Zevora</title>
        <main style={{ padding: 24 }}>
          <h1>Something went wrong</h1>
          <p>Zevora couldn&apos;t load this page.</p>
          <button type="button" onClick={() => retry()} style={{ padding: '10px 20px' }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
