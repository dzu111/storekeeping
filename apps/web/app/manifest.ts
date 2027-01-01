import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Sistem Stor · Majlis Daerah Raub',
    short_name: 'Stor MDR',
    description: 'Sistem Pengurusan Stor & Inventori KEW.PS-3 / KEW.PS-8 Majlis Daerah Raub',
    start_url: '/staf',
    scope: '/',
    display: 'standalone',
    background_color: '#f5f3ff',
    theme_color: '#5138a1',
    icons: [
      {
        src: '/icon-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
