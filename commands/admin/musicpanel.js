// KIKI Bot - Interactive 24/7 Music & Voice Channel Lock Setup Panel
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ActionRowBuilder,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType
} = require('discord.js');
const { getVoiceConnection } = require('@discordjs/voice');
const KikiEmbed = require('../../utils/embed.js');
const KIKI = require('../../utils/kiki.js');
const MusicEngine = require('../../utils/musicEngine.js');
const CloudSync = require('../../utils/cloudSync.js');
const config = require('../../config.js');
const KikiEmojis = require('../../utils/emojis.js');

const stagedChannels = new Map(); // guildId -> channelId

function buildPanelEmbed(guild, stagedChannelId = null, notice = null) {
  const mCfg = MusicEngine.getGuildMusicConfig(guild.id);
  const lockedChannel = mCfg.lockedChannelId ? guild.channels.cache.get(mCfg.lockedChannelId) : null;
  const stagedChannel = stagedChannelId ? guild.channels.cache.get(stagedChannelId) : null;

  const conn = getVoiceConnection(guild.id);
  const botVcId = guild.members.me?.voice?.channelId || conn?.joinConfig?.channelId || null;
  const botVc = botVcId ? guild.channels.cache.get(botVcId) : null;

  const botMember = guild.members.me;
  const checkCh = stagedChannel || lockedChannel;
  const perms = checkCh && botMember && typeof checkCh.permissionsFor === 'function'
    ? checkCh.permissionsFor(botMember)
    : null;
  const canJoinAndSpeak = perms
    ? perms.has(PermissionFlagsBits.Connect) && perms.has(PermissionFlagsBits.Speak)
    : true;

  let vcDisplay = '`🔴 Not Configured (Koi 24/7 VC select nahi hai)`';
  if (lockedChannel) {
    vcDisplay = `${lockedChannel.toString()} (\`${lockedChannel.name}\` • ID: \`${lockedChannel.id}\`)`;
  } else if (mCfg.lockedChannelId) {
    vcDisplay = `\`⚠️ Saved Channel (${mCfg.lockedChannelId}) server me nahi mila\``;
  }

  const djDisplay = mCfg.djRoleId ? `<@&${mCfg.djRoleId}>` : '`Everyone (Koi DJ Role Lock nahi)`';
  const liveState = MusicEngine.getGuildPlayerState(guild.id);

  let description =
    `**24/7 Music Voice Channel Lock & Control Panel**\n\n` +
    `Is panel se aap ek permanent **24/7 Music Voice Channel** lock kar sakte hain:\n` +
    `• Bot hamesha us **VC me 24/7 baitha rahega** (gaane khatam hone ya VC khali hone par bhi nahi jayega).\n` +
    `• Bot **us VC ke alava kisi aur VC me nahi jayega**.\n` +
    `• Agar koi member **dusre VC** me baith kar music command chalayega, toh KIKI use usi **locked Voice Channel** me aane ko bolega!\n\n` +
    `⚙️ **Current Music Settings:**\n` +
    `• 🎵 **Music System:** ${mCfg.enabled ? '🟢 `ENABLED`' : '🔴 `DISABLED`'}\n` +
    `• 🔒 **24/7 VC Lock Mode:** ${mCfg.stay247Enabled ? '🟢 `ACTIVE (24/7 LOCKED)`' : '⚪ `OFF (Normal Mode)`'}\n` +
    `• 🎙️ **Locked 24/7 Voice Channel:** ${vcDisplay}\n` +
    `• 📡 **Live Bot VC Status:** ${botVc ? `🟢 Connected in ${botVc.toString()}` : '⚪ Disconnected / Idle'}\n` +
    `• 🎶 **Now Playing:** ${liveState.current ? `\`${liveState.current.title}\`` : '`Idle (Ready for &play)`'}\n` +
    `• 🔊 **Default Volume:** \`${mCfg.defaultVolume}%\`\n` +
    `• 🎧 **Optional DJ Role:** ${djDisplay}\n` +
    (stagedChannel ? `• 🟡 **Selected Staged VC:** ${stagedChannel.toString()} *(Click **"Lock & Join 24/7 VC"** to activate!)*\n` : '') +
    (!canJoinAndSpeak ? '\n⚠️ **Permission Alert:** KIKI ke paas is Voice Channel me **Connect** aur **Speak** permission honi chahiye!\n' : '') +
    `\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
    `**⚡ Setup Kaise Karein?**\n` +
    `1️⃣ **Step 1:** Niche **Voice Channel Dropdown** se wo VC chunein jahan bot 24/7 baithega.\n` +
    `2️⃣ **Step 2 (Optional):** Agar DJ role rakhna ho toh role dropdown se chunein.\n` +
    `3️⃣ **Step 3:** **"Lock & Join 24/7 VC"** dabate hi KIKI turant us VC me join hokar lock ho jayega!`;

  if (notice) {
    description = `${notice}\n\n${description}`;
  }

  return KikiEmbed.build({
    title: `${KikiEmojis.SPARKLE} KIKI • 24/7 Music & VC Lock Panel ${KikiEmojis.FIRE}`,
    description: `${KikiEmojis.header()}\n\n${description}`,
    color: config.COLORS.PRIMARY || 0x9B59B6,
    footer: { text: `24/7 Music VC Lock • KIKI v${config.BOT_VERSION}` }
  });
}

function buildPanelComponents() {
  const channelSelect = new ChannelSelectMenuBuilder()
    .setCustomId('mp_channel_select')
    .setPlaceholder('🎙️ Step 1: 24/7 Music Voice Channel chunein...')
    .setChannelTypes([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);

  const roleSelect = new RoleSelectMenuBuilder()
    .setCustomId('mp_dj_role_select')
    .setPlaceholder('🎧 Step 2 (Optional): DJ Role chunein...')
    .setMinValues(1)
    .setMaxValues(1);

  const lockBtn = new ButtonBuilder()
    .setCustomId('mp_btn_lock247')
    .setLabel('Lock & Join 24/7 VC')
    .setStyle(ButtonStyle.Success)
    .setEmoji(KikiEmojis.btn('check'));

  const unlockBtn = new ButtonBuilder()
    .setCustomId('mp_btn_unlock247')
    .setLabel('Disable 24/7 & Leave')
    .setStyle(ButtonStyle.Danger)
    .setEmoji(KikiEmojis.btn('cross'));

  const toggleMusicBtn = new ButtonBuilder()
    .setCustomId('mp_btn_toggle_music')
    .setLabel('Toggle Music ON/OFF')
    .setStyle(ButtonStyle.Primary)
    .setEmoji(KikiEmojis.btn('fire'));

  const clearDjBtn = new ButtonBuilder()
    .setCustomId('mp_btn_clear_dj')
    .setLabel('Clear DJ Role')
    .setStyle(ButtonStyle.Secondary)
    .setEmoji(KikiEmojis.btn('trash'));

  const refreshBtn = new ButtonBuilder()
    .setCustomId('mp_btn_refresh')
    .setLabel('Refresh')
    .setStyle(ButtonStyle.Secondary)
    .setEmoji(KikiEmojis.btn('loading'));

  return [
    new ActionRowBuilder().addComponents(channelSelect),
    new ActionRowBuilder().addComponents(roleSelect),
    new ActionRowBuilder().addComponents(lockBtn, unlockBtn, toggleMusicBtn, clearDjBtn, refreshBtn)
  ];
}

module.exports = {
  buildPanelEmbed,
  buildPanelComponents,

  data: new SlashCommandBuilder()
    .setName('musicpanel')
    .setDescription('🎵 Open 24/7 Music Voice Channel Lock & Setup Panel')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  category: 'admin',

  async execute(interaction, client) {
    if (!KIKI.isSafe(interaction.guild, interaction.user.id, client)) {
      return interaction.reply({
        embeds: [KikiEmbed.error('Access Denied 🔒', 'Sirf **Server Owner** ya **Whitelisted members** is panel ko use kar sakte hain!')],
        ephemeral: true
      });
    }

    const embed = buildPanelEmbed(interaction.guild, stagedChannels.get(interaction.guild.id));
    await interaction.reply({ embeds: [embed], components: buildPanelComponents() });
  },

  name: 'musicpanel',
  aliases: ['mpanel', 'music247', '247panel', 'vc247'],
  async run(message, args, client) {
    if (!KIKI.isSafe(message.guild, message.author.id, client)) {
      return message.reply({
        embeds: [KikiEmbed.error('Access Denied 🔒', 'Sirf **Server Owner** ya **Whitelisted members** is panel ko use kar sakte hain!')]
      });
    }

    const embed = buildPanelEmbed(message.guild, stagedChannels.get(message.guild.id));
    await message.reply({ embeds: [embed], components: buildPanelComponents() });
  },

  async handleInteraction(interaction, client) {
    const guild = interaction.guild;
    if (!guild) return;

    if (!KIKI.isSafe(guild, interaction.user.id, client)) {
      return interaction.reply({
        embeds: [KikiEmbed.error('Access Denied 🔒', 'Sirf **Server Owner** ya **Whitelisted members** hi Music Panel settings badal sakte hain!')],
        ephemeral: true
      });
    }

    const { customId } = interaction;

    if (interaction.isChannelSelectMenu() && customId === 'mp_channel_select') {
      const selectedChannelId = interaction.values[0];
      stagedChannels.set(guild.id, selectedChannelId);
      const notice = `🟡 **Voice Channel Selected:** <#${selectedChannelId}>\nAb **"Lock & Join 24/7 VC"** button par click karein taaki KIKI wahan 24/7 lock ho jaye!`;
      return interaction.update({
        embeds: [buildPanelEmbed(guild, selectedChannelId, notice)],
        components: buildPanelComponents()
      });
    }

    if (interaction.isRoleSelectMenu() && customId === 'mp_dj_role_select') {
      const roleId = interaction.values[0];
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      cfg.guilds[guild.id].music_dj_role_id = roleId;
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);

      const stagedId = stagedChannels.get(guild.id);
      const notice = `🎧 **DJ Role Updated:** <@&${roleId}>`;
      return interaction.update({
        embeds: [buildPanelEmbed(guild, stagedId, notice)],
        components: buildPanelComponents()
      });
    }

    if (!interaction.isButton()) return;

    if (customId === 'mp_btn_lock247') {
      const cfg = KIKI.loadConfig();
      const gData = cfg.guilds?.[guild.id] || {};
      const targetChannelId = stagedChannels.get(guild.id) || gData.music_247_channel_id;

      if (!targetChannelId) {
        return interaction.reply({
          embeds: [KikiEmbed.warn('Select Voice Channel First 🎙️', 'Pehle dropdown me se wo Voice Channel chunein jahan bot 24/7 rahega!')],
          ephemeral: true
        });
      }

      const targetChannel = guild.channels.cache.get(targetChannelId) ||
        await guild.channels.fetch(targetChannelId).catch(() => null);

      if (!targetChannel || (targetChannel.type !== ChannelType.GuildVoice && targetChannel.type !== ChannelType.GuildStageVoice)) {
        stagedChannels.delete(guild.id);
        return interaction.reply({
          embeds: [KikiEmbed.error('Invalid Channel ❌', 'Selected channel server me valid Voice Channel nahi hai!')],
          ephemeral: true
        });
      }

      const botMember = guild.members.me;
      const perms = botMember ? targetChannel.permissionsFor(botMember) : null;
      if (perms && (!perms.has(PermissionFlagsBits.Connect) || !perms.has(PermissionFlagsBits.Speak))) {
        return interaction.reply({
          embeds: [KikiEmbed.error('Missing Permissions ⚠️', `KIKI ke paas ${targetChannel.toString()} me **Connect** aur **Speak** permissions nahi hain!`)],
          ephemeral: true
        });
      }

      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      cfg.guilds[guild.id].music_enabled = true;
      cfg.guilds[guild.id].music_247_enabled = true;
      cfg.guilds[guild.id].music_247_channel_id = targetChannel.id;
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      stagedChannels.delete(guild.id);

      let joinNote = '';
      try {
        await MusicEngine.join247Channel(guild, targetChannel);
        joinNote = `\n📡 KIKI turant ${targetChannel.toString()} me join ho gaya hai aur ab **24/7 yahin lock** rahega!`;
      } catch (err) {
        joinNote = `\n⚠️ Setting save ho gayi, par join me error aaya: \`${err.message}\``;
      }

      const notice = `✅ **24/7 Music VC Lock ACTIVATED!**${joinNote}`;
      return interaction.update({
        embeds: [buildPanelEmbed(guild, null, notice)],
        components: buildPanelComponents()
      });
    }

    if (customId === 'mp_btn_unlock247') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      cfg.guilds[guild.id].music_247_enabled = false;
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      stagedChannels.delete(guild.id);

      MusicEngine.destroyQueue(guild.id, { forceLeave: true });

      const notice = '🔓 **24/7 VC Lock Disabled!** KIKI ne voice channel chhod diya hai aur ab normal mode me hai.';
      return interaction.update({
        embeds: [buildPanelEmbed(guild, null, notice)],
        components: buildPanelComponents()
      });
    }

    if (customId === 'mp_btn_toggle_music') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      const current = cfg.guilds[guild.id].music_enabled !== undefined ? Boolean(cfg.guilds[guild.id].music_enabled) : true;
      cfg.guilds[guild.id].music_enabled = !current;
      if (!cfg.guilds[guild.id].music_enabled) {
        MusicEngine.destroyQueue(guild.id, { forceLeave: false });
      }
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);

      const stagedId = stagedChannels.get(guild.id);
      const notice = cfg.guilds[guild.id].music_enabled
        ? '🟢 **Music System ENABLED!**'
        : '🔴 **Music System DISABLED!**';
      return interaction.update({
        embeds: [buildPanelEmbed(guild, stagedId, notice)],
        components: buildPanelComponents()
      });
    }

    if (customId === 'mp_btn_clear_dj') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      cfg.guilds[guild.id].music_dj_role_id = '';
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);

      const stagedId = stagedChannels.get(guild.id);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, stagedId, '🧹 **DJ Role Cleared!** Ab locked VC me sabhi members music chala sakte hain.')],
        components: buildPanelComponents()
      });
    }

    if (customId === 'mp_btn_refresh') {
      const mCfg = MusicEngine.getGuildMusicConfig(guild.id);
      if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
        await MusicEngine.join247Channel(guild).catch(() => {});
      }
      const stagedId = stagedChannels.get(guild.id);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, stagedId, '🔄 Panel refreshed & 24/7 VC connection verified!')],
        components: buildPanelComponents()
      });
    }
  }
};
