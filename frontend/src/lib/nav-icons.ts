/** Komuta Merkezi tasarımının ikon seti: menü bölümü → 24x24 çizgi yolu. */
export const NAV_ICONS = {
  dashboard: 'M3 3h8v10H3zM13 3h8v6h-8zM13 11h8v10h-8zM3 15h8v6H3z',
  ai: 'M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z',
  operations: 'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4M12 11v10',
  invoices: 'M6 2h9l4 4v16H6zM9 11h7M9 15h7M9 7h3',
  customers: 'M4 4h16v12H9l-5 4zM8 9h8M8 12h5',
  products: 'M12 16V4M7 9l5-5 5 5M4 16v4h16v-4',
  stock: 'M3 9l9-5 9 5v11H3zM8 20v-7h8v7',
  sales: 'M3 17l6-6 4 4 8-9M15 6h6v6',
  profit: 'M12 3v18M4 7h16M4 7l-2 7h6zM20 7l-3 7h6zM8 21h8',
  integrations: 'M9 3v6M15 3v6M6 9h12v3a6 6 0 0 1-12 0zM12 18v3',
  system: 'M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4M14 4v4M6 10v4M12 16v4',
} as const;

export type NavIconName = keyof typeof NAV_ICONS;

export const isNavIcon = (name: string): name is NavIconName => Object.hasOwn(NAV_ICONS, name);
