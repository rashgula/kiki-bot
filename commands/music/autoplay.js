// KIKI Bot - Autoplay Toggle Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handleAutoplay(guild, member, explicitMode, replyFn) {
  const access = MusicEngine.checkVoiceAccess(guild, member);
  if (!access.ok) return replyFn({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', access.message)], ephemeral: true });
  const djPerm = MusicEngine.checkDjPermission(guild, member);
  if (!djPerm.ok) return replyFn({ embeds: [KikiEmbed.error('DJ Role Required 🎧', djPerm.message)], ephemeral: true });

  const next = MusicEngine.setAutoplay(guild.id, explicitMode);
  return replyFn({
    embeds: [KikiEmbed.success('Autoplay Updated ✨', next ? 'Autoplay ab **ON** hai — queue khatam hone par related songs automatic chalenge!' : 'Autoplay ab **OFF** hai.')]
  });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('autoplay')
    .setDescription('✨ Toggle automatic related-song Autoplay mode')
    .addBooleanOption(o => o.setName('enabled').setDescription('Turn Autoplay ON or OFF')),
  category: 'music',

  async execute(interaction) {
    const val = interaction.options.getBoolean('enabled');
    await handleAutoplay(interaction.guild, interaction.member, val === null ? null : val, p => interaction.reply(p));
  },

  name: 'autoplay',
  aliases: ['ap'],
  async run(message, args) {
    const arg = (args[0] || '').toLowerCase();
    const explicit = arg === 'on' || arg === 'true' ? true : arg === 'off' || arg === 'false' ? false : null;
    await handleAutoplay(message.guild, message.member, explicit, p => message.reply(p));
  }
};
