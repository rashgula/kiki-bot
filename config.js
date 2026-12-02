// KIKI Bot - Gothic Purple Theme Config
module.exports = {
  // ═══════════════════════════════════════
  //   KIKI IDENTITY
  // ═══════════════════════════════════════
  BOT_NAME: 'KIKI',
  BOT_VERSION: '2.2',
  BOT_TAGLINE: '🔮 Gothic Utility | Dark Arts Discord Engine',
  PUBLIC_DASHBOARD_URL: process.env.DASHBOARD_BASE_URL || 'https://kiki-bot-dashboard.pages.dev',
  AVATAR_URL: 'https://cdn.discordapp.com/avatars/1571080458404503684/1b7adc30ec0832f0d9d49e091c56344e.webp?size=1024',
  BANNER_URL: 'https://cdn.discordapp.com/banners/1571080458404503684/8891ea481996887e95f36d668f12fcdb.webp?size=1024',

  // ═══════════════════════════════════════
  //   GOTHIC PURPLE THEME COLORS
  // ═══════════════════════════════════════
  COLORS: {
    PRIMARY: 0x9B59B6,       // Gothic Purple
    DARK: 0x6C3483,          // Dark Purple
    LIGHT: 0xBB8FCE,         // Light Lavender
    BLACK: 0x1A0A2E,         // Dark Background
    RED: 0xC0392B,           // Error Red
    GREEN: 0x27AE60,         // Success Green
    GOLD: 0xF39C12,          // Warning Gold
    TEAL: 0x1ABC9C,          // Info Teal
    NUKE: 0xFF0000,          // Nuke Red
  },

  // ═══════════════════════════════════════
  //   EMBED DEFAULTS
  // ═══════════════════════════════════════
  EMBED: {
    FOOTER: '「 KIKI 」• All-in-One Utility v2.2',
    FOOTER_ICON: 'https://cdn.discordapp.com/avatars/1571080458404503684/1b7adc30ec0832f0d9d49e091c56344e.webp?size=128',
    THUMBNAIL: 'https://cdn.discordapp.com/avatars/1571080458404503684/1b7adc30ec0832f0d9d49e091c56344e.webp?size=128',
  },

  // ═══════════════════════════════════════
  //   BOT SETTINGS
  // ═══════════════════════════════════════
  PREFIX: process.env.PREFIX || '&',
  OWNER_IDS: (process.env.OWNER_IDS || '989411027798089778').split(',').map(id => id.trim()).filter(Boolean),

  // ═══════════════════════════════════════
  //   KIKI ASCII BANNER
  // ═══════════════════════════════════════
  BANNER: `
  ██╗  ██╗██╗██╗  ██╗██╗
  ██║ ██╔╝██║██║ ██╔╝██║
  █████╔╝ ██║█████╔╝ ██║
  ██╔═██╗ ██║██╔═██╗ ██║
  ██║  ██╗██║██║  ██╗██║
  ╚═╝  ╚═╝╚═╝╚═╝  ╚═╝╚═╝
  `,
};
