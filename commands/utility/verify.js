// KIKI Bot - Discord Account Dashboard Verification Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const DashboardApi = require('../../utils/dashboardApi.js');

function buildUsageEmbed(client) {
  const stats = DashboardApi.getPublicStats(client);
  return KikiEmbed.purple(
    '🔗 Verify Discord Account for Dashboard',
    `Browser par **Verify Discord Account** flow complete karne ke liye:\n\n` +
    `1. [Open KIKI Dashboard](${stats.dashboardUrl}) aur **Verify Discord Account** tab kholein\n` +
    `2. **Human Verification** complete karke **Generate Verification Code** dabayein\n` +
    `3. Yahan ya KIKI ke DM me \`&verify KIKI-XXXXXX\` run karein!`
  );
}

async function handleVerify(user, rawCode, client) {
  const clean = String(rawCode || '').trim();
  if (!clean) {
    return { embeds: [buildUsageEmbed(client)], ephemeral: true };
  }

  const res = DashboardApi.completeDiscordVerifyCode(clean, user);
  if (!res.ok) {
    return {
      embeds: [KikiEmbed.error('❌ Verification Failed', res.error || 'Invalid or expired code.')],
      ephemeral: true
    };
  }

  return {
    embeds: [
      KikiEmbed.success(
        '✅ Discord Account Verified',
        `**${user.tag || user.username}** (\`${user.id}\`) ab KIKI Dashboard ke liye verified hai!\n\n` +
        `Wapas apne browser par jayein — aapka dashboard apne aap unlock ho jayega.`
      )
    ],
    ephemeral: true
  };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('verify')
    .setDescription('🔗 Verify your Discord account for the KIKI Web Dashboard')
    .addStringOption(o => o.setName('code').setDescription('Verification code shown on the dashboard (e.g. KIKI-123456)').setRequired(false)),

  category: 'utility',

  async execute(interaction, client) {
    const code = interaction.options.getString('code');
    const replyPayload = await handleVerify(interaction.user, code, client);
    await interaction.reply(replyPayload);
  },

  name: 'verify',
  aliases: ['dashverify', 'verifyaccount', 'linkdiscord'],
  async run(message, args, client) {
    const replyPayload = await handleVerify(message.author, args[0] || '', client);
    await message.reply({ embeds: replyPayload.embeds });
  }
};
