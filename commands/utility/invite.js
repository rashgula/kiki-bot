// KIKI Bot - Bot Invite & Add to Server Command
const { SlashCommandBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const KIKI = require('../../utils/kiki.js');
const DashboardApi = require('../../utils/dashboardApi.js');
const config = require('../../config.js');

function buildInviteResponse(client) {
  const stats = DashboardApi.getPublicStats(client);
  const inviteUrl = stats.inviteUrl;
  const dashUrl = stats.dashboardUrl;
  const baseUrl = dashUrl.replace(/\/dashboard$/, '');
  const cmdsUrl = `${baseUrl}/commands`;
  const serverCount = client.guilds.cache.size;
  const userCount = client.guilds.cache.reduce((acc, g) => acc + (g.memberCount || 0), 0);

  const embed = KikiEmbed.build({
    title: '🔮 Invite KIKI • All-in-One Discord Bot & Dashboard',
    description:
      `**KIKI ko apne kisi bhi Discord server me add karein ya Web Dashboard kholein!** 💜\n\n` +
      `✨ **Quick Links:**\n` +
      `• 🌐 **Dashboard:** [Open KIKI Dashboard](${dashUrl})\n` +
      `• ⚡ **Commands (${client.totalCommands || '1,143+'}):** [Browse All Commands](${cmdsUrl})\n` +
      `• ➕ **Direct Invite:** Niche **"Add KIKI to Server"** button dabayein!\n\n` +
      `🛡️ **Key Server Features Included:**\n` +
      `• **Master Anti-Nuke:** 16+ Live Defense Shields (Anti-Bot, Anti-Raid, Anti-Nuke)\n` +
      `• **Voice Master:** Temporary dynamic voice channels + Auto-Delete when empty\n` +
      `• **Deaf AFK Mover:** Auto-move deafened users with Member/Role bypass\n` +
      `• **Voice & Chat Leveling:** Active XP tracking aur 10 Level roles (5-50)\n\n` +
      `📊 **Active Network:** Serving **${serverCount}** servers & **${userCount.toLocaleString()}** users.`,
    color: config.COLORS.PRIMARY || 0x9B59B6,
    footer: { text: `KIKI v${config.BOT_VERSION} • Gothic Utility & Web Dashboard` },
    timestamp: true
  });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('➕ Add KIKI to Server')
      .setStyle(ButtonStyle.Link)
      .setURL(inviteUrl),
    new ButtonBuilder()
      .setLabel('🌐 Dashboard')
      .setStyle(ButtonStyle.Link)
      .setURL(dashUrl),
    new ButtonBuilder()
      .setLabel('⚡ All Commands')
      .setStyle(ButtonStyle.Link)
      .setURL(cmdsUrl)
  );

  return { embeds: [embed], components: [row] };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('invite')
    .setDescription('🔮 Get KIKI Bot invite link to add to any server'),

  category: 'utility',

  async execute(interaction, client) {
    const response = buildInviteResponse(client);
    await interaction.reply(response);
  },

  name: 'invite',
  aliases: ['botinvite', 'addbot', 'join', 'kikiinvite'],
  async run(message, args, client) {
    const response = buildInviteResponse(client);
    await message.reply(response);
  }
};
