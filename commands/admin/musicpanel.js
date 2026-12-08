// KIKI Bot - Unified Interactive Music Control Panel, Auto Lyrics & Server Settings
const {
  SlashCommandBuilder,
  PermissionFlagsBits,
  ActionRowBuilder,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType
} = require('discord.js');
const { getVoiceConnection } = require('@discordjs/voice');
const KikiEmbed = require('../../utils/embed.js');
const KIKI = require('../../utils/kiki.js');
const MusicEngine = require('../../utils/musicEngine.js');
const MusicSources = require('../../utils/musicSources.js');
const AutoLyrics = require('../../utils/autoLyrics.js');
const CloudSync = require('../../utils/cloudSync.js');
const config = require('../../config.js');
const KikiEmojis = require('../../utils/emojis.js');

const stagedChannels = new Map(); // guildId -> vcChannelId

function buildNavRow(activeView = 'player') {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('mp_view_player').setLabel('Player').setEmoji('🎛️').setStyle(activeView === 'player' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('mp_view_queue').setLabel('Queue').setEmoji('📜').setStyle(activeView === 'queue' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('mp_view_lyrics').setLabel('Auto Lyrics').setEmoji('🎤').setStyle(activeView === 'lyrics' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('mp_view_settings').setLabel('Settings').setEmoji('⚙️').setStyle(activeView === 'settings' ? ButtonStyle.Primary : ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId('mp_view_247').setLabel('24/7 VC').setEmoji('🔒').setStyle(activeView === '247' ? ButtonStyle.Primary : ButtonStyle.Secondary)
  );
}

function buildProgressLine(posSec, totalSec) {
  const pos = MusicSources.formatTrackDuration(posSec);
  if (!totalSec || totalSec <= 0) return `\`${pos}\` \`🔘─────────────\` \`Live\``;
  const tot = MusicSources.formatTrackDuration(totalSec);
  const w = 14;
  const idx = Math.min(w - 1, Math.round(Math.max(0, Math.min(1, posSec / totalSec)) * (w - 1)));
  return `\`${pos}\` \`${'━'.repeat(idx)}🔘${'─'.repeat(w - 1 - idx)}\` \`${tot}\``;
}

function buildPanelEmbed(guild, view = 'player', stagedChannelId = null, notice = null) {
  const safeView = ['player', 'queue', 'lyrics', 'settings', '247'].includes(view) ? view : 'player';
  const mCfg = MusicEngine.getGuildMusicConfig(guild.id);
  const st = MusicEngine.getGuildPlayerState(guild.id);
  const cur = st.current;

  const conn = getVoiceConnection(guild.id);
  const botVcId = guild.members.me?.voice?.channelId || conn?.joinConfig?.channelId || null;
  const botVc = botVcId ? guild.channels.cache.get(botVcId) : null;
  const lockedChannel = mCfg.lockedChannelId ? guild.channels.cache.get(mCfg.lockedChannelId) : null;
  const stagedChannel = stagedChannelId ? guild.channels.cache.get(stagedChannelId) : null;

  let body = '';
  let title = `${KikiEmojis.SPARKLE} KIKI • Complete Music Control Panel`;
  let thumb = cur?.thumbnail || config.EMBED.THUMBNAIL;

  if (safeView === 'player') {
    const progress = cur ? buildProgressLine(st.positionSec, st.durationSec) : '`0:00` `──────────────` `0:00`';
    body =
      `**🎛️ Live Music Control Center**\n\n` +
      (cur
        ? `🎶 **Now Playing:** [${cur.title}](${cur.url})\n` +
          `👤 **Artist:** \`${cur.author || 'Unknown'}\` • ⏱️ **Duration:** \`${cur.durationText}\`\n` +
          `${progress}\n` +
          `🎧 **Requested By:** ${cur.requestedByTag || 'Member'}\n`
        : `🎶 **Now Playing:** \`Idle — Use &play <song / Spotify / YouTube link>\`\n`) +
      `\n📊 **Live Player Status:**\n` +
      `• 📡 **Voice Channel:** ${botVc ? botVc.toString() : '`Not Connected`'}${mCfg.stay247Enabled ? ' *(🔒 24/7 Locked)*' : ''}\n` +
      `• 🔊 **Volume:** \`${st.volume}%\` *(Max: \`${mCfg.maxVolume}%\`)* • 🔁 **Loop:** \`${String(st.loop || 'off').toUpperCase()}\`\n` +
      `• ✨ **Autoplay:** ${st.autoplay ? '🟢 `ON`' : '⚪ `OFF`'} • 🛡️ **DJ Mode:** ${mCfg.djMode ? '🟢 `ON`' : '⚪ `OFF`'}\n` +
      `• 🎤 **Auto Lyrics:** ${mCfg.lyricsEnabled ? `🟢 <#${mCfg.lyricsChannelId}>` : '⚪ `OFF`'} • 📜 **Queue:** \`${st.queue.length} upcoming\``;
  } else if (safeView === 'queue') {
    title = `${KikiEmojis.SPARKLE} KIKI • Music Queue Manager`;
    const listText = st.queue.length
      ? st.queue.slice(0, 15).map((t, i) => `**${i + 1}.** [${t.title}](${t.url}) \`[${t.durationText}]\` — *${t.requestedByTag || 'Member'}*`).join('\n')
      : '*Queue khali hai! `&play <song / Spotify link>` se songs add karein.*';
    body =
      `**📜 Upcoming Tracks (${st.queue.length})**\n\n` +
      (cur ? `▶️ **Now Playing:** [${cur.title}](${cur.url}) \`[${cur.durationText}]\`\n\n` : '') +
      listText +
      (st.queue.length > 15 ? `\n\n*...and ${st.queue.length - 15} more tracks*` : '');
  } else if (safeView === 'lyrics') {
    title = `${KikiEmojis.SPARKLE} KIKI • Automatic Lyrics System`;
    const lyrCh = mCfg.lyricsChannelId ? guild.channels.cache.get(mCfg.lyricsChannelId) : null;
    body =
      `**🎤 Automatic & Live Synced Lyrics Setup**\n` +
      `Jab bhi KIKI koi song play karega, selected channel me automatically lyrics send ho jayengi aur song change hone par purani lyrics replace ho jayengi.\n\n` +
      `• 🎤 **Auto Lyrics Status:** ${mCfg.lyricsEnabled ? '🟢 `ENABLED`' : '🔴 `DISABLED`'}\n` +
      `• 📢 **Lyrics Channel:** ${lyrCh ? `${lyrCh.toString()} (\`#${lyrCh.name}\`)` : (mCfg.lyricsChannelId ? `\`⚠️ Missing (${mCfg.lyricsChannelId})\`` : '`Not Selected`')}\n` +
      `• ⚡ **Live Synced Mode:** ${mCfg.lyricsSynced ? '🟢 `ON (Highlights active line)`' : '⚪ `OFF (Complete text)`'}\n\n` +
      `*Niche Text Channel Dropdown se Lyrics Channel select karein aur toggles use karein.*`;
  } else if (safeView === 'settings') {
    title = `${KikiEmojis.SPARKLE} KIKI • Per-Server Music Settings`;
    const djDisplay = mCfg.djRoles.length ? mCfg.djRoles.map(id => `<@&${id}>`).join(', ') : '`None (Admin/Owner)`';
    const chDisplay = mCfg.allowedChannels.length ? mCfg.allowedChannels.map(id => `<#${id}>`).join(', ') : '`All Text Channels`';
    body =
      `**⚙️ Server-Isolated Music Configuration**\n\n` +
      `• 🎵 **Music Commands:** ${mCfg.enabled ? '🟢 `ENABLED`' : '🔴 `DISABLED`'}\n` +
      `• 🔊 **Default Volume:** \`${mCfg.defaultVolume}%\` • **Max Volume:** \`${mCfg.maxVolume}%\`\n` +
      `• 🔁 **Default Loop Mode:** \`${mCfg.defaultLoop.toUpperCase()}\`\n` +
      `• ✨ **Autoplay Default:** ${mCfg.autoplay ? '🟢 `ON`' : '⚪ `OFF`'}\n` +
      `• 🛡️ **DJ Mode:** ${mCfg.djMode ? '🟢 `ON`' : '⚪ `OFF`'}\n` +
      `• 🎧 **Allowed DJ Roles:** ${djDisplay}\n` +
      `• 💬 **Allowed Music Channels:** ${chDisplay}\n` +
      `• 🎤 **Default Lyrics Channel:** ${mCfg.lyricsChannelId ? `<#${mCfg.lyricsChannelId}> (${mCfg.lyricsEnabled ? 'ON' : 'OFF'})` : '`Not Set`'}`;
  } else if (safeView === '247') {
    title = `${KikiEmojis.SPARKLE} KIKI • 24/7 Music VC Lock`;
    const vcDisplay = lockedChannel
      ? `${lockedChannel.toString()} (\`${lockedChannel.name}\` • ID: \`${lockedChannel.id}\`)`
      : mCfg.lockedChannelId
        ? `\`⚠️ Channel ID (${mCfg.lockedChannelId}) not found\``
        : '`🔴 Not Configured`';
    body =
      `**🔒 24/7 Music Voice Channel Lock**\n` +
      `Bot hamesha selected VC me baitha rahega aur dusre VC me baithkar commands chalane walon ko isi VC me aane ko bolega.\n\n` +
      `• 🔒 **24/7 Lock Mode:** ${mCfg.stay247Enabled ? '🟢 `ACTIVE`' : '⚪ `OFF`'}\n` +
      `• 🎙️ **Locked VC:** ${vcDisplay}\n` +
      `• 📡 **Live Bot VC:** ${botVc ? `🟢 Connected in ${botVc.toString()}` : '⚪ Disconnected'}\n` +
      (stagedChannel ? `• 🟡 **Selected Staged VC:** ${stagedChannel.toString()} *(Click "Lock & Join 24/7 VC")*\n` : '');
  }

  if (notice) body = `${notice}\n\n${body}`;

  return KikiEmbed.build({
    title,
    description: `${KikiEmojis.header()}\n\n${body}`,
    thumbnail: thumb,
    color: config.COLORS.PRIMARY || 0x9B59B6,
    footer: { text: `KIKI Unified Music Panel • View: ${safeView.toUpperCase()} • v${config.BOT_VERSION}` },
    timestamp: true
  });
}

function buildPanelComponents(guild, view = 'player') {
  const gid = guild?.id || '0';
  const mCfg = MusicEngine.getGuildMusicConfig(gid);
  const st = MusicEngine.getGuildPlayerState(gid);
  const hasCur = Boolean(st.current);
  const navRow = buildNavRow(view);

  if (view === 'player') {
    const r1 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('mp_act_prev').setLabel('Prev').setEmoji('⏮️').setStyle(ButtonStyle.Secondary).setDisabled((st.historyCount || 0) === 0),
      new ButtonBuilder().setCustomId('mp_act_toggle').setLabel(st.paused || !hasCur ? 'Play / Resume' : 'Pause').setEmoji(st.paused || !hasCur ? '▶️' : '⏸️').setStyle(st.paused ? ButtonStyle.Success : ButtonStyle.Primary).setDisabled(!hasCur),
      new ButtonBuilder().setCustomId('mp_act_skip').setLabel('Skip').setEmoji('⏭️').setStyle(ButtonStyle.Primary).setDisabled(!hasCur && st.queue.length === 0),
      new ButtonBuilder().setCustomId('mp_act_stop').setLabel('Stop').setEmoji('⏹️').setStyle(ButtonStyle.Danger).setDisabled(!hasCur),
      new ButtonBuilder().setCustomId('mp_act_dc').setLabel('Disconnect').setEmoji('🔌').setStyle(ButtonStyle.Danger)
    );
    const r2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('mp_act_loop_track').setLabel('Loop Track').setEmoji('🔁').setStyle(st.loop === 'track' ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(!hasCur),
      new ButtonBuilder().setCustomId('mp_act_loop_queue').setLabel('Loop Queue').setEmoji('🔂').setStyle(st.loop === 'queue' ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(!hasCur),
      new ButtonBuilder().setCustomId('mp_act_shuffle').setLabel('Shuffle').setEmoji('🔀').setStyle(ButtonStyle.Secondary).setDisabled(st.queue.length < 2),
      new ButtonBuilder().setCustomId('mp_act_autoplay').setLabel(st.autoplay ? 'Autoplay: ON' : 'Autoplay: OFF').setEmoji('✨').setStyle(st.autoplay ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('mp_act_clearq').setLabel('Clear Queue').setEmoji('🧹').setStyle(ButtonStyle.Secondary).setDisabled(st.queue.length === 0)
    );
    const r3 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('mp_act_seekback').setLabel('-15s').setEmoji('⏪').setStyle(ButtonStyle.Secondary).setDisabled(!hasCur),
      new ButtonBuilder().setCustomId('mp_act_seekfwd').setLabel('+15s').setEmoji('⏩').setStyle(ButtonStyle.Secondary).setDisabled(!hasCur),
      new ButtonBuilder().setCustomId('mp_act_voldown').setLabel('Vol -10%').setEmoji('🔉').setStyle(ButtonStyle.Secondary).setDisabled(!hasCur),
      new ButtonBuilder().setCustomId('mp_act_volup').setLabel('Vol +10%').setEmoji('🔊').setStyle(ButtonStyle.Secondary).setDisabled(!hasCur),
      new ButtonBuilder().setCustomId('mp_act_refresh').setLabel('Refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary)
    );
    const volOpts = [0, 25, 50, 80, 100, 125, 150, 200]
      .filter(v => v <= mCfg.maxVolume)
      .map(v => ({ label: `Set Volume ${v}%${v === 0 ? ' (Mute)' : ''}`, value: String(v) }));
    const r4 = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('mp_vol_select')
        .setPlaceholder(`🔊 Custom Volume Slider Preset (Current: ${st.volume}% / Max ${mCfg.maxVolume}%)`)
        .addOptions(volOpts)
    );
    return [r1, r2, r3, r4, navRow];
  }

  if (view === 'queue') {
    const rows = [];
    if (st.queue.length > 0) {
      const opts = st.queue.slice(0, 25).map((t, idx) => ({
        label: `${idx + 1}. ${String(t.title || 'Song').slice(0, 85)}`,
        description: `${String(t.author || 'Artist').slice(0, 40)} • ${t.durationText || 'Auto'}`,
        value: String(idx)
      }));
      rows.push(new ActionRowBuilder().addComponents(
        new StringSelectMenuBuilder()
          .setCustomId('mp_remove_select')
          .setPlaceholder('🗑️ Select a song to remove from queue...')
          .addOptions(opts)
      ));
    }
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('mp_q_shuffle').setLabel('Shuffle').setEmoji('🔀').setStyle(ButtonStyle.Primary).setDisabled(st.queue.length < 2),
      new ButtonBuilder().setCustomId('mp_q_clear').setLabel('Clear Queue').setEmoji('🧹').setStyle(ButtonStyle.Danger).setDisabled(st.queue.length === 0),
      new ButtonBuilder().setCustomId('mp_q_prev').setLabel('Prev').setEmoji('⏮️').setStyle(ButtonStyle.Secondary).setDisabled((st.historyCount || 0) === 0),
      new ButtonBuilder().setCustomId('mp_q_skip').setLabel('Skip').setEmoji('⏭️').setStyle(ButtonStyle.Secondary).setDisabled(!hasCur && st.queue.length === 0),
      new ButtonBuilder().setCustomId('mp_q_refresh').setLabel('Refresh').setEmoji('🔄').setStyle(ButtonStyle.Secondary)
    ));
    rows.push(navRow);
    return rows;
  }

  if (view === 'lyrics') {
    const r1 = new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('mp_lyrics_channel_select')
        .setPlaceholder('🎤 Select Automatic Lyrics Text Channel...')
        .setChannelTypes([ChannelType.GuildText, ChannelType.GuildAnnouncement])
    );
    const r2 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('mp_btn_toggle_lyrics').setLabel(mCfg.lyricsEnabled ? 'Lyrics: ON' : 'Lyrics: OFF').setEmoji('🎤').setStyle(mCfg.lyricsEnabled ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('mp_btn_toggle_synced').setLabel(mCfg.lyricsSynced ? 'Synced: ON' : 'Synced: OFF').setEmoji('⚡').setStyle(mCfg.lyricsSynced ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('mp_btn_post_lyrics').setLabel('Post Current Lyrics').setEmoji('📤').setStyle(ButtonStyle.Primary).setDisabled(!hasCur),
      new ButtonBuilder().setCustomId('mp_btn_clear_lyrics').setLabel('Clear Channel').setEmoji('🗑️').setStyle(ButtonStyle.Danger)
    );
    return [r1, r2, navRow];
  }

  if (view === 'settings') {
    const r1 = new ActionRowBuilder().addComponents(
      new RoleSelectMenuBuilder()
        .setCustomId('mp_dj_role_select')
        .setPlaceholder('🎧 Select Allowed DJ Role(s)...')
        .setMinValues(1)
        .setMaxValues(5)
    );
    const r2 = new ActionRowBuilder().addComponents(
      new ChannelSelectMenuBuilder()
        .setCustomId('mp_allowed_channels_select')
        .setPlaceholder('💬 Select Allowed Music Command Text Channel(s)...')
        .setChannelTypes([ChannelType.GuildText, ChannelType.GuildAnnouncement])
        .setMinValues(1)
        .setMaxValues(5)
    );
    const r3 = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId('mp_settings_preset_select')
        .setPlaceholder('⚙️ Change Default Volume / Max Volume / Default Loop...')
        .addOptions([
          { label: 'Default Volume: 50%', value: 'defvol:50' },
          { label: 'Default Volume: 80%', value: 'defvol:80' },
          { label: 'Default Volume: 100%', value: 'defvol:100' },
          { label: 'Max Volume: 100%', value: 'maxvol:100' },
          { label: 'Max Volume: 150%', value: 'maxvol:150' },
          { label: 'Max Volume: 200%', value: 'maxvol:200' },
          { label: 'Default Loop: OFF', value: 'defloop:off' },
          { label: 'Default Loop: TRACK', value: 'defloop:track' },
          { label: 'Default Loop: QUEUE', value: 'defloop:queue' }
        ])
    );
    const r4 = new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('mp_btn_toggle_dj').setLabel(mCfg.djMode ? 'DJ Mode: ON' : 'DJ Mode: OFF').setEmoji('🛡️').setStyle(mCfg.djMode ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('mp_btn_toggle_autoplay').setLabel(mCfg.autoplay ? 'Autoplay: ON' : 'Autoplay: OFF').setEmoji('✨').setStyle(mCfg.autoplay ? ButtonStyle.Success : ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('mp_btn_toggle_music').setLabel(mCfg.enabled ? 'Music: ON' : 'Music: OFF').setEmoji('🎵').setStyle(mCfg.enabled ? ButtonStyle.Success : ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('mp_btn_clear_dj').setLabel('Clear DJ Roles').setEmoji('🧹').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('mp_btn_clear_channels').setLabel('All Channels').setEmoji('💬').setStyle(ButtonStyle.Secondary)
    );
    return [r1, r2, r3, r4, navRow];
  }

  // '247' view
  const r1 = new ActionRowBuilder().addComponents(
    new ChannelSelectMenuBuilder()
      .setCustomId('mp_channel_select')
      .setPlaceholder('🎙️ Select 24/7 Locked Music Voice Channel...')
      .setChannelTypes([ChannelType.GuildVoice, ChannelType.GuildStageVoice])
  );
  const r2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('mp_btn_lock247').setLabel('Lock & Join 24/7 VC').setStyle(ButtonStyle.Success).setEmoji(KikiEmojis.btn('check')),
    new ButtonBuilder().setCustomId('mp_btn_unlock247').setLabel('Disable 24/7 & Leave').setStyle(ButtonStyle.Danger).setEmoji(KikiEmojis.btn('cross')),
    new ButtonBuilder().setCustomId('mp_btn_refresh247').setLabel('Refresh').setStyle(ButtonStyle.Secondary).setEmoji(KikiEmojis.btn('loading'))
  );
  return [r1, r2, navRow];
}

module.exports = {
  buildPanelEmbed,
  buildPanelComponents,

  data: new SlashCommandBuilder()
    .setName('musicpanel')
    .setDescription('🎵 Open Complete Music Control Panel, Auto Lyrics & 24/7 VC Settings')
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  category: 'admin',

  async execute(interaction, client) {
    if (!KIKI.isSafe(interaction.guild, interaction.user.id, client)) {
      return interaction.reply({
        embeds: [KikiEmbed.error('Access Denied 🔒', 'Sirf **Server Owner** ya **Whitelisted members** is panel ko use kar sakte hain!')],
        ephemeral: true
      });
    }
    const embed = buildPanelEmbed(interaction.guild, 'player', stagedChannels.get(interaction.guild.id));
    await interaction.reply({ embeds: [embed], components: buildPanelComponents(interaction.guild, 'player') });
  },

  name: 'musicpanel',
  aliases: ['mpanel', 'music247', '247panel', 'vc247'],
  async run(message, args, client) {
    if (!KIKI.isSafe(message.guild, message.author.id, client)) {
      return message.reply({
        embeds: [KikiEmbed.error('Access Denied 🔒', 'Sirf **Server Owner** ya **Whitelisted members** is panel ko use kar sakte hain!')]
      });
    }
    const embed = buildPanelEmbed(message.guild, 'player', stagedChannels.get(message.guild.id));
    await message.reply({ embeds: [embed], components: buildPanelComponents(message.guild, 'player') });
  },

  async handleInteraction(interaction, client) {
    const guild = interaction.guild;
    if (!guild) return;

    const { customId } = interaction;
    const isAdminTabOrConfig =
      customId.startsWith('mp_view_lyrics') ||
      customId.startsWith('mp_view_settings') ||
      customId.startsWith('mp_view_247') ||
      customId.startsWith('mp_lyrics_') ||
      customId.startsWith('mp_dj_') ||
      customId.startsWith('mp_allowed_') ||
      customId.startsWith('mp_settings_') ||
      customId.startsWith('mp_btn_') ||
      customId === 'mp_channel_select';

    if (isAdminTabOrConfig && !KIKI.isSafe(guild, interaction.user.id, client)) {
      return interaction.reply({
        embeds: [KikiEmbed.error('Access Denied 🔒', 'Sirf **Server Owner** ya **Whitelisted members** hi Music Settings / Auto Lyrics / 24/7 VC badal sakte hain!')],
        ephemeral: true
      });
    }

    // View switches
    if (customId.startsWith('mp_view_')) {
      const view = customId.replace('mp_view_', '');
      return interaction.update({
        embeds: [buildPanelEmbed(guild, view, stagedChannels.get(guild.id))],
        components: buildPanelComponents(guild, view)
      });
    }

    // Playback & Queue controls (require VC + DJ permission)
    if (customId.startsWith('mp_act_') || customId.startsWith('mp_q_') || customId === 'mp_vol_select' || customId === 'mp_remove_select') {
      const isRefresh = customId === 'mp_act_refresh' || customId === 'mp_q_refresh';
      const returnView = customId.startsWith('mp_q_') || customId === 'mp_remove_select' ? 'queue' : 'player';

      if (!isRefresh) {
        const vcAccess = MusicEngine.checkVoiceAccess(guild, interaction.member);
        if (!vcAccess.ok) {
          return interaction.reply({ embeds: [KikiEmbed.error('Voice Channel Required 🔊', vcAccess.message)], ephemeral: true });
        }
        const djPerm = MusicEngine.checkDjPermission(guild, interaction.member);
        if (!djPerm.ok) {
          return interaction.reply({ embeds: [KikiEmbed.error('DJ Role Required 🎧', djPerm.message)], ephemeral: true });
        }
      }

      let notice = null;
      if (customId === 'mp_act_toggle') {
        const paused = MusicEngine.togglePause(guild.id);
        notice = paused ? '⏸️ Playback paused.' : '▶️ Playback resumed.';
      } else if (customId === 'mp_act_skip' || customId === 'mp_q_skip') {
        const sk = MusicEngine.skip(guild.id);
        notice = sk ? `⏭️ Skipped **${sk.title}**.` : '⏭️ Skipped track.';
      } else if (customId === 'mp_act_prev' || customId === 'mp_q_prev') {
        const prev = await MusicEngine.previous(guild.id).catch(() => null);
        notice = prev ? `⏮️ Playing previous: **${prev.title}**.` : '⚠️ No previous track in history.';
      } else if (customId === 'mp_act_stop') {
        MusicEngine.destroyQueue(guild.id);
        notice = '⏹️ Stopped playback and cleared queue.';
      } else if (customId === 'mp_act_dc') {
        const isSafeOwner = KIKI.isSafe(guild, interaction.user.id, client);
        const dc = MusicEngine.disconnect(guild.id, { disable247: isSafeOwner });
        if (!dc.disconnected) {
          return interaction.reply({
            embeds: [KikiEmbed.warn('24/7 Lock Active 🔒', `Bot <#${dc.lockedChannelId}> me 24/7 locked hai. Admin **24/7 VC** tab se disable kar sakte hain.`)],
            ephemeral: true
          });
        }
        notice = '🔌 Disconnected from Voice Channel.';
      } else if (customId === 'mp_act_loop_track') {
        const q = MusicEngine.getQueue(guild.id);
        const next = MusicEngine.setLoop(guild.id, q?.loop === 'track' ? 'off' : 'track');
        notice = `🔁 Loop mode: **${String(next || 'off').toUpperCase()}**.`;
      } else if (customId === 'mp_act_loop_queue') {
        const q = MusicEngine.getQueue(guild.id);
        const next = MusicEngine.setLoop(guild.id, q?.loop === 'queue' ? 'off' : 'queue');
        notice = `🔂 Loop mode: **${String(next || 'off').toUpperCase()}**.`;
      } else if (customId === 'mp_act_shuffle' || customId === 'mp_q_shuffle') {
        const cnt = MusicEngine.shuffle(guild.id);
        notice = `🔀 Shuffled **${cnt}** upcoming songs.`;
      } else if (customId === 'mp_act_autoplay') {
        const next = MusicEngine.setAutoplay(guild.id);
        CloudSync.schedulePush(client, 2000);
        notice = next ? '✨ Autoplay **ON**!' : '✨ Autoplay **OFF**.';
      } else if (customId === 'mp_act_clearq' || customId === 'mp_q_clear') {
        const cleared = MusicEngine.clearQueue(guild.id);
        notice = `🧹 Cleared **${cleared}** songs from queue.`;
      } else if (customId === 'mp_act_seekback' || customId === 'mp_act_seekfwd') {
        const delta = customId === 'mp_act_seekfwd' ? 15 : -15;
        const pos = await MusicEngine.seekRelative(guild.id, delta).catch(() => null);
        notice = pos !== null ? `${delta > 0 ? '⏩' : '⏪'} Jumped to \`${MusicSources.formatTrackDuration(pos)}\`.` : '⚠️ Seek failed.';
      } else if (customId === 'mp_act_voldown' || customId === 'mp_act_volup') {
        const q = MusicEngine.getQueue(guild.id);
        const delta = customId === 'mp_act_volup' ? 10 : -10;
        const newVol = MusicEngine.setVolume(guild.id, (q?.volume ?? 80) + delta);
        notice = `🔊 Volume set to **${newVol}%**.`;
      } else if (customId === 'mp_vol_select' && interaction.isStringSelectMenu()) {
        const newVol = MusicEngine.setVolume(guild.id, Number(interaction.values[0]));
        notice = newVol !== null ? `🔊 Volume set to **${newVol}%**.` : '⚠️ Start playing a song first.';
      } else if (customId === 'mp_remove_select' && interaction.isStringSelectMenu()) {
        const rem = MusicEngine.removeTrack(guild.id, Number(interaction.values[0]));
        notice = rem ? `🗑️ Removed **${rem.title}** from queue.` : '⚠️ Song not found.';
      } else if (isRefresh) {
        notice = '🔄 Panel refreshed!';
      }

      return interaction.update({
        embeds: [buildPanelEmbed(guild, returnView, stagedChannels.get(guild.id), notice)],
        components: buildPanelComponents(guild, returnView)
      });
    }

    // Auto Lyrics configuration
    if (interaction.isChannelSelectMenu() && customId === 'mp_lyrics_channel_select') {
      const chId = interaction.values[0];
      const ch = guild.channels.cache.get(chId);
      if (!ch || !ch.isTextBased?.()) {
        return interaction.reply({ embeds: [KikiEmbed.error('Invalid Channel', 'Valid Text Channel select karein!')], ephemeral: true });
      }
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      cfg.guilds[guild.id].music_lyrics_channel_id = ch.id;
      cfg.guilds[guild.id].music_lyrics_enabled = true;
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);

      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'lyrics', null, `✅ **Auto Lyrics Channel set to ${ch.toString()} & ENABLED!**`)],
        components: buildPanelComponents(guild, 'lyrics')
      });
    }

    if (customId === 'mp_btn_toggle_lyrics') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      if (!cfg.guilds[guild.id].music_lyrics_channel_id) {
        return interaction.reply({ embeds: [KikiEmbed.warn('Select Lyrics Channel First 🎤', 'Pehle dropdown se Lyrics Channel chunein!')], ephemeral: true });
      }
      const next = !Boolean(cfg.guilds[guild.id].music_lyrics_enabled);
      cfg.guilds[guild.id].music_lyrics_enabled = next;
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      if (!next) AutoLyrics.cleanupMessages(guild.id).catch(() => {});
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'lyrics', null, next ? '🎤 **Auto Lyrics ENABLED!**' : '🔴 **Auto Lyrics DISABLED.**')],
        components: buildPanelComponents(guild, 'lyrics')
      });
    }

    if (customId === 'mp_btn_toggle_synced') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      const cur = cfg.guilds[guild.id].music_lyrics_synced !== undefined ? Boolean(cfg.guilds[guild.id].music_lyrics_synced) : true;
      cfg.guilds[guild.id].music_lyrics_synced = !cur;
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'lyrics', null, !cur ? '⚡ **Live Synced Lyrics ON!**' : '📄 **Synced mode OFF** (Complete plain lyrics will post).')],
        components: buildPanelComponents(guild, 'lyrics')
      });
    }

    if (customId === 'mp_btn_post_lyrics') {
      const q = MusicEngine.getQueue(guild.id);
      if (!q?.current) {
        return interaction.reply({ embeds: [KikiEmbed.warn('Nothing Playing', 'Abhi koi song chal nahi raha!')], ephemeral: true });
      }
      await interaction.deferUpdate().catch(() => {});
      const out = await AutoLyrics.onTrackStart(guild, q.current, () => MusicEngine.getPositionSeconds(q), { force: true });
      const msg = out.posted ? '📤 **Lyrics posted to configured Lyrics Channel!**' : `⚠️ ${out.reason || 'Could not post lyrics.'}`;
      return interaction.editReply({
        embeds: [buildPanelEmbed(guild, 'lyrics', null, msg)],
        components: buildPanelComponents(guild, 'lyrics')
      });
    }

    if (customId === 'mp_btn_clear_lyrics') {
      const cfg = KIKI.loadConfig();
      if (cfg.guilds?.[guild.id]) {
        cfg.guilds[guild.id].music_lyrics_channel_id = null;
        cfg.guilds[guild.id].music_lyrics_enabled = false;
        KIKI.saveConfig(cfg);
        CloudSync.schedulePush(client, 2000);
      }
      AutoLyrics.cleanupMessages(guild.id).catch(() => {});
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'lyrics', null, '🗑️ **Lyrics Channel cleared and Auto Lyrics disabled.**')],
        components: buildPanelComponents(guild, 'lyrics')
      });
    }

    // Server Music Settings
    if (interaction.isRoleSelectMenu() && customId === 'mp_dj_role_select') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      cfg.guilds[guild.id].music_dj_roles = interaction.values;
      cfg.guilds[guild.id].music_dj_role_id = interaction.values[0] || '';
      cfg.guilds[guild.id].music_dj_mode = true;
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'settings', null, `🎧 **Allowed DJ Roles Updated:** ${interaction.values.map(id => `<@&${id}>`).join(', ')} (DJ Mode ON)`)],
        components: buildPanelComponents(guild, 'settings')
      });
    }

    if (interaction.isChannelSelectMenu() && customId === 'mp_allowed_channels_select') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      cfg.guilds[guild.id].music_allowed_channels = interaction.values;
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'settings', null, `💬 **Allowed Music Channels Updated:** ${interaction.values.map(id => `<#${id}>`).join(', ')}`)],
        components: buildPanelComponents(guild, 'settings')
      });
    }

    if (interaction.isStringSelectMenu() && customId === 'mp_settings_preset_select') {
      const [kind, val] = String(interaction.values[0] || '').split(':');
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      let notice = '⚙️ Settings updated!';
      if (kind === 'defvol') {
        cfg.guilds[guild.id].music_default_volume = Number(val);
        notice = `🔊 **Default Volume set to \`${val}%\`!**`;
      } else if (kind === 'maxvol') {
        cfg.guilds[guild.id].music_max_volume = Number(val);
        notice = `📈 **Maximum Volume capped at \`${val}%\`!**`;
      } else if (kind === 'defloop') {
        cfg.guilds[guild.id].music_default_loop = val;
        notice = `🔁 **Default Loop Mode set to \`${val.toUpperCase()}\`!**`;
      }
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'settings', null, notice)],
        components: buildPanelComponents(guild, 'settings')
      });
    }

    if (customId === 'mp_btn_toggle_dj') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      const mCfg = MusicEngine.getGuildMusicConfig(guild.id);
      const next = !mCfg.djMode;
      cfg.guilds[guild.id].music_dj_mode = next;
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'settings', null, next ? '🛡️ **DJ Mode ENABLED!**' : '⚪ **DJ Mode DISABLED** (All VC listeners can control).')],
        components: buildPanelComponents(guild, 'settings')
      });
    }

    if (customId === 'mp_btn_toggle_autoplay') {
      const next = MusicEngine.setAutoplay(guild.id);
      CloudSync.schedulePush(client, 2000);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'settings', null, next ? '✨ **Autoplay ENABLED!**' : '⚪ **Autoplay DISABLED.**')],
        components: buildPanelComponents(guild, 'settings')
      });
    }

    if (customId === 'mp_btn_toggle_music') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      const current = cfg.guilds[guild.id].music_enabled !== undefined ? Boolean(cfg.guilds[guild.id].music_enabled) : true;
      cfg.guilds[guild.id].music_enabled = !current;
      if (!cfg.guilds[guild.id].music_enabled) MusicEngine.destroyQueue(guild.id, { forceLeave: false });
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'settings', null, cfg.guilds[guild.id].music_enabled ? '🟢 **Music Commands ENABLED!**' : '🔴 **Music Commands DISABLED.**')],
        components: buildPanelComponents(guild, 'settings')
      });
    }

    if (customId === 'mp_btn_clear_dj') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      cfg.guilds[guild.id].music_dj_roles = [];
      cfg.guilds[guild.id].music_dj_role_id = '';
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'settings', null, '🧹 **DJ Roles Cleared!**')],
        components: buildPanelComponents(guild, 'settings')
      });
    }

    if (customId === 'mp_btn_clear_channels') {
      const cfg = KIKI.loadConfig();
      if (!cfg.guilds) cfg.guilds = {};
      if (!cfg.guilds[guild.id]) cfg.guilds[guild.id] = {};
      cfg.guilds[guild.id].music_allowed_channels = [];
      KIKI.saveConfig(cfg);
      CloudSync.schedulePush(client, 2000);
      return interaction.update({
        embeds: [buildPanelEmbed(guild, 'settings', null, '💬 **Allowed Music Channels Reset** (Now allowed in all text channels).')],
        components: buildPanelComponents(guild, 'settings')
      });
    }

    // 24/7 VC Lock view controls
    if (interaction.isChannelSelectMenu() && customId === 'mp_channel_select') {
      const selectedChannelId = interaction.values[0];
      stagedChannels.set(guild.id, selectedChannelId);
      const notice = `🟡 **Voice Channel Selected:** <#${selectedChannelId}>\nAb **"Lock & Join 24/7 VC"** button par click karein!`;
      return interaction.update({
        embeds: [buildPanelEmbed(guild, '247', selectedChannelId, notice)],
        components: buildPanelComponents(guild, '247')
      });
    }

    if (customId === 'mp_btn_lock247') {
      const cfg = KIKI.loadConfig();
      const gData = cfg.guilds?.[guild.id] || {};
      const targetChannelId = stagedChannels.get(guild.id) || gData.music_247_channel_id;
      if (!targetChannelId) {
        return interaction.reply({ embeds: [KikiEmbed.warn('Select Voice Channel First 🎙️', 'Pehle dropdown me se 24/7 Voice Channel chunein!')], ephemeral: true });
      }
      const targetChannel = guild.channels.cache.get(targetChannelId) || await guild.channels.fetch(targetChannelId).catch(() => null);
      if (!targetChannel || (targetChannel.type !== ChannelType.GuildVoice && targetChannel.type !== ChannelType.GuildStageVoice)) {
        stagedChannels.delete(guild.id);
        return interaction.reply({ embeds: [KikiEmbed.error('Invalid Channel ❌', 'Selected channel valid Voice Channel nahi hai!')], ephemeral: true });
      }
      const perms = guild.members.me ? targetChannel.permissionsFor(guild.members.me) : null;
      if (perms && (!perms.has(PermissionFlagsBits.Connect) || !perms.has(PermissionFlagsBits.Speak))) {
        return interaction.reply({ embeds: [KikiEmbed.error('Missing Permissions ⚠️', `${targetChannel.toString()} me **Connect** aur **Speak** permissions dein!`)], ephemeral: true });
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
        joinNote = `\n📡 KIKI turant ${targetChannel.toString()} me join ho gaya hai!`;
      } catch (err) {
        joinNote = `\n⚠️ Setting save ho gayi, par join error: \`${err.message}\``;
      }
      return interaction.update({
        embeds: [buildPanelEmbed(guild, '247', null, `✅ **24/7 Music VC Lock ACTIVATED!**${joinNote}`)],
        components: buildPanelComponents(guild, '247')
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
      return interaction.update({
        embeds: [buildPanelEmbed(guild, '247', null, '🔓 **24/7 VC Lock Disabled!** KIKI ne voice channel chhod diya hai.')],
        components: buildPanelComponents(guild, '247')
      });
    }

    if (customId === 'mp_btn_refresh247') {
      const mCfg = MusicEngine.getGuildMusicConfig(guild.id);
      if (mCfg.stay247Enabled && mCfg.lockedChannelId) {
        await MusicEngine.join247Channel(guild).catch(() => {});
      }
      return interaction.update({
        embeds: [buildPanelEmbed(guild, '247', stagedChannels.get(guild.id), '🔄 24/7 VC connection verified!')],
        components: buildPanelComponents(guild, '247')
      });
    }
  }
};
