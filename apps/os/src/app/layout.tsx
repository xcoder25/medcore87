import type { Metadata, Viewport } from 'next';
import { SpeedInsights } from '../components/common/SpeedInsights';
import { PwaManager } from '../components/pwa/PwaManager';
import { OfflineBanner } from '../components/common/OfflineBanner';
import { GlobalFormValidator } from '../components/common/GlobalFormValidator';
import '../styles/os.css';

export const metadata: Metadata = {
  title: 'MedCore OS • Intelligent Hospital Command Centre',
  description:
    'Enterprise operational command centre unifying bed management, patient flow telemetry, hospital staffing, and Celestia predictive AI insights.',
  manifest: '/manifest.json',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'MedCore OS',
  },
  icons: {
    icon: [{ url: '/medcore-logo.png', type: 'image/png' }],
    shortcut: '/medcore-logo.png',
    apple: '/medcore-logo.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#0284C7',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Zero-flash dark theme bootstrap before React hydration */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('medcore_os_theme_v1');if(t==='dark'){var r=document.documentElement;r.setAttribute('data-theme','dark');r.classList.add('os-theme-dark');}}catch(e){}})();`,
          }}
        />
        <link rel="icon" href="/medcore-logo.png" type="image/png" />
        <link rel="shortcut icon" href="/favicon.ico" />
        <link rel="manifest" href="/manifest.json" />
        <link rel="apple-touch-icon" href="/medcore-logo.png" />
        <meta name="mobile-web-app-capable" content="yes" />

        {/* Non-blocking web fonts with instant system-ui fallback */}
        <link rel="preconnect" href="https://fonts.googleapis.com" crossOrigin="anonymous" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link
          rel="preload"
          as="style"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Outfit:wght@600;700;800&family=Plus+Jakarta+Sans:wght@500;600;700;800&family=JetBrains+Mono:wght@500;600&display=swap"
        />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Outfit:wght@600;700;800&family=Plus+Jakarta+Sans:wght@500;600;700;800&family=JetBrains+Mono:wght@500;600&display=swap"
          media="print"
          // @ts-ignore
          onLoad="this.media='all'"
        />
        <noscript>
          <link
            rel="stylesheet"
            href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Outfit:wght@600;700;800&family=Plus+Jakarta+Sans:wght@500;600;700;800&family=JetBrains+Mono:wght@500;600&display=swap"
          />
        </noscript>
      </head>
      <body>
        <PwaManager />
        <SpeedInsights />
        <OfflineBanner />
        <GlobalFormValidator />
        {children}
      </body>
    </html>
  );
}

