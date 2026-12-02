const { SlashCommandBuilder } = require('discord.js');
const KIKI = require('../../utils/kiki.js');
const CloudSync = require('../../utils/cloudSync.js');
const KikiEmbed = require('../../utils/embed.js');

const RESET_TOKENS = new Set(['reset', 'default', 'clear']);

function updateLeaveMessage(guild, client, rawInput) {
  const text = (rawInput || '').trim();
  const cfg = KIKI.loadConfig();
  if (!cfg.guilds) cfg.guilds = {};
  if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};

  if (!text) {
    const current = KIKI.getGuildConfig(guild.id, 'leave_message', null);
    return { mode: 'view', current };
  }

  if (RESET_TOKENS.has(text.toLowerCase())) {
    delete cfg.guilds[guild.id].leave_message;
    KIKI.saveConfig(cfg);
    CloudSync.schedulePush(client, 3000);
    return { mode: 'reset' };
  }

  const sanitized = text.slice(0, 500);
  cfg.guilds[guild.id].leave_message = sanitized;
  KIKI.saveConfig(cfg);
  CloudSync.schedulePush(client, 3000);
  return { mode: 'set', value: sanitized };
}

function formatMessageResult(res, guild, user) {
  if (res.mode === 'view') {
    return KikiEmbed.purple('📝 Leave Farewell Message',
      `**Current Template:** ${res.current ? `\`${res.current}\`` : '`Default KIKI Farewell`'}\n\n` +
      '**Available Placeholders:**\n' +
      '• `{user}` — Mentions or displays the leaving user\n' +
      '• `{username}` — Username of the leaving member\n' +
      '• `{server}` — Server name\n\n' +
      'Pass `reset` or `default` to restore the default message.'
    );
  }
  if (res.mode === 'reset') {
    return KikiEmbed.success('📝 Leave Message Reset',
      'Custom farewell text has been cleared. KIKI will use the default farewell message.'
    );
  }
  const preview = res.value
    .replace(/\{user\}/gi, user ? `<@${user.id}>` : '@User')
    .replace(/\{username\}/gi, user?.username || 'User')
    .replace(/\{server\}/gi, guild?.name || 'Server');
  return KikiEmbed.success('📝 Leave Message Updated',
    `**Saved Template:**\n\`${res.value}\`\n\n` +
    `**Preview:**\n${preview}`
  );
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('leave-message-text')
    .setDescription('📝 Set custom farewell text template')
    .addStringOption(o => o.setName('text').setDescription('Custom text ({user}, {username}, {server}) or "reset"').setRequired(false))
    .addStringOption(o => o.setName('query').setDescription('Alias for farewell text').setRequired(false)),

  async execute(interaction, client) {
    if (!interaction.guild) {
      return interaction.reply({ embeds: [KikiEmbed.error('Server Only', 'This command can only be used inside a server.')], ephemeral: true });
    }
    if (!KIKI.isSafe(interaction.guild, interaction.user.id, client)) {
      return interaction.reply({ embeds: [KikiEmbed.error('Access Denied', 'You do not have permission to configure leave settings.')], ephemeral: true });
    }

    const input = interaction.options.getString('text') || interaction.options.getString('query') || '';
    const res = updateLeaveMessage(interaction.guild, client, input);
    const embed = formatMessageResult(res, interaction.guild, interaction.user);
    await interaction.reply({ embeds: [embed] });
  },

  name: 'leave-message-text',
  aliases: ['k-leave-message-text', 'leavemessagetext'],
  async run(message, args, client) {
    if (!message.guild) return;
    if (!KIKI.isSafe(message.guild, message.author.id, client)) {
      return message.reply({ embeds: [KikiEmbed.error('Access Denied', 'You do not have permission to configure leave settings.')] });
    }

    const res = updateLeaveMessage(message.guild, client, args.join(' '));
    const embed = formatMessageResult(res, message.guild, message.author);
    return message.reply({ embeds: [embed] });
  }
};
