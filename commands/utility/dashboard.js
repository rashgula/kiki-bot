// KIKI Bot - Web Dashboard & Website Link Command
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const KIKI = require('../../utils/kiki.js');
const DashboardApi = require('../../utils/dashboardApi.js');
const config = require('../../config.js');

function buildDashboardResponse(client) {
  const stats = DashboardApi.getPublicStats(client);
  const dashUrl = stats.dashboardUrl;
  const baseUrl = dashUrl.replace(/\/dashboard$/, '');
  const cmdsUrl = `${baseUrl}/commands`;
  const inviteUrl = stats.inviteUrl;

  const embed = KikiEmbed.build({
    title: '🌐 KIKI Bot Dashboard & Command Portal',
    description:
      `**Apne Discord server ko visually web dashboard se manage karein!**\n\n` +
      `• 🏠 **Website:** [KIKI Bot Website](${baseUrl})\n` +
      `• 🌐 **Dashboard:** [KIKI Bot Dashboard](${dashUrl})\n` +
      `• ⚡ **Commands:** [Browse ${client.totalCommands || '1,143+'} Commands](${cmdsUrl})\n\n` +
      `*(Dashboard me login karne ke liye **Login with User ID (OTP)** ya **Verify Discord Account** + Human Verification complete karein!)*`,
    color: config.COLORS.PRIMARY || 0x9B59B6,
    footer: { text: `KIKI v${config.BOT_VERSION} • KIKI Bot Dashboard` },
    timestamp: true
  });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setLabel('🌐 KIKI Bot Dashboard').setStyle(ButtonStyle.Link).setURL(dashUrl),
    new ButtonBuilder().setLabel('⚡ All Commands').setStyle(ButtonStyle.Link).setURL(cmdsUrl),
    new ButtonBuilder().setLabel('➕ Add Bot').setStyle(ButtonStyle.Link).setURL(inviteUrl)
  );

  return { embeds: [embed], components: [row] };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('dashboard')
    .setDescription('🌐 Get KIKI Bot Web Dashboard & Website link'),

  category: 'utility',

  async execute(interaction, client) {
    await interaction.reply(buildDashboardResponse(client));
  },

  name: 'dashboard',
  aliases: ['dash', 'website', 'web'],
  async run(message, args, client) {
    await message.reply(buildDashboardResponse(client));
  }
};
