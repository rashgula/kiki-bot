// KIKI Bot - Volume Control Command
const { SlashCommandBuilder } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const MusicEngine = require('../../utils/musicEngine.js');

async function handleVolume(guild, channelId, member, val, replyFn) {
  const ctx = MusicEngine.checkCommandContext(guild, channelId, member, { checkVc: true, checkDj: true });
  if (!ctx.ok) return replyFn({ embeds: [KikiEmbed.error(ctx.title, ctx.message)], ephemeral: true });
  const maxVol = ctx.mCfg?.maxVolume ?? 200;
  if (val > maxVol) {
    return replyFn({ embeds: [KikiEmbed.warn('Volume Limit Exceeded', `Is server me Maximum Volume **${maxVol}%** par capped hai!`)], ephemeral: true });
  }
  const clean = MusicEngine.setVolume(guild.id, val);
  if (clean === null) return replyFn({ embeds: [KikiEmbed.warn('Not Playing', 'Abhi koi song play nahi ho raha!')], ephemeral: true });
  return replyFn({ embeds: [KikiEmbed.success('Volume Updated 🔊', `Player volume **${clean}%** par set ho gaya!`)] });
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('volume')
    .setDescription('🔊 Set the music playback volume (0-200)')
    .addIntegerOption(o => o.setName('level').setDescription('Volume 0-200').setRequired(true).setMinValue(0).setMaxValue(200)),

  category: 'music',

  async execute(interaction) {
    const val = interaction.options.getInteger('level');
    await handleVolume(interaction.guild, interaction.channelId, interaction.member, val, p => interaction.reply(p));
  },

  name: 'volume',
  aliases: ['vol'],
  async run(message, args) {
    const val = parseInt(args[0], 10);
    if (isNaN(val) || val < 0 || val > 200) {
      return message.reply({ embeds: [KikiEmbed.warn('Invalid Volume', 'Usage: `&volume <0-200>` (e.g. `&volume 80`)')] });
    }
    await handleVolume(message.guild, message.channel.id, message.member, val, p => message.reply(p));
  }
};
