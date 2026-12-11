import { ImageResponse } from 'next/og';
import { SITE } from '@/lib/site';

export const alt = SITE.title;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** The card shown when a Zevora link is shared. Drawn at build time, no image file to keep. */
export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        padding: 90,
        color: 'white',
        background: 'linear-gradient(125deg, #0b1f66 0%, #1a4eda 55%, #2692e1 100%)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 28 }}>
        <svg width="112" height="112" viewBox="0 0 32 32">
          <path
            d="M6 3h20a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H15l-6 6v-6H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z"
            fill="white"
          />
          <path
            d="M10.5 9.5h11l-8.5 9h8.5"
            fill="none"
            stroke="#1a4eda"
            strokeWidth="2.4"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
        <div style={{ fontSize: 88, fontWeight: 700, letterSpacing: -2 }}>{SITE.name}</div>
      </div>
      <div style={{ display: 'flex', marginTop: 56, fontSize: 58, lineHeight: 1.2 }}>
        {SITE.tagline}
      </div>
      <div style={{ display: 'flex', marginTop: 28, fontSize: 30, opacity: 0.85 }}>
        Realtime chat · Voice and video calls · Screen sharing · AI help
      </div>
    </div>,
    size,
  );
}
