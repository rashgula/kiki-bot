// KIKI Bot - Global & Server No-Prefix Permission & Time-Limit Command
const { SlashCommandBuilder, PermissionFlagsBits } = require('discord.js');
const KikiEmbed = require('../../utils/embed.js');
const KIKI = require('../../utils/kiki.js');
const NoPrefix = require('../../utils/noPrefix.js');
const CloudSync = require('../../utils/cloudSync.js');

function canManageServerNoPrefix(guild, member, userId) {
  if (KIKI.isGlobalAdmin(userId)) return true;
  if (KIKI.isServerOrBotOwner(guild, userId)) return true;
  return Boolean(
    member?.permissions?.has?.(PermissionFlagsBits.Administrator) ||
    member?.permissions?.has?.(PermissionFlagsBits.ManageGuild)
  );
}

function extractUserId(token) {
  const clean = String(token || '').replace(/[<@!>]/g, '').trim();
  return /^\d{17,20}$/.test(clean) ? clean : null;
}

function buildListEmbed(guild) {
  const sum = NoPrefix.getSummary(guild?.id);
  const globalStatus = sum.globalAll
    ? `✅ **ON** (${NoPrefix.formatExpiry(sum.globalAll.expiresAt)})`
    : '❌ **OFF**';
  const serverStatus = sum.serverAll
    ? `✅ **ON** (${NoPrefix.formatExpiry(sum.serverAll.expiresAt)})`
    : '❌ **OFF**';

  const gUsersText = sum.globalUsers.length
    ? sum.globalUsers.slice(0, 15).map(u => `• <@${u.userId}> — ${NoPrefix.formatExpiry(u.expiresAt)}`).join('\n')
    : '*Koi global user added nahi hai.*';

  const sUsersText = sum.serverUsers.length
    ? sum.serverUsers.slice(0, 15).map(u => `• <@${u.userId}> — ${NoPrefix.formatExpiry(u.expiresAt)}`).join('\n')
    : '*Is server me koi no-prefix user added nahi hai.*';

  return KikiEmbed.purple(
    '⚡ No-Prefix Permissions & Time Limits',
    `**🌍 Bot-Wide Global Mode:** ${globalStatus}\n` +
    `**🏠 Server-Wide Mode (${guild?.name || 'Server'}):** ${serverStatus}\n\n` +
    `**👑 Global No-Prefix Users (${sum.globalUsers.length}):**\n${gUsersText}\n\n` +
    `**🛡️ Server No-Prefix Users (${sum.serverUsers.length}):**\n${sUsersText}\n\n` +
    '**Commands Guide (`&noprefix` or `&np`):**\n' +
    '• `&np add @user [time] [global]` — User ko no-prefix do *(e.g. `10m`, `2h`, `7d`, `perm`)*\n' +
    '• `&np time <@user|server|global> <duration>` — Time limit set/change karo *(ya `off`)*\n' +
    '• `&np remove @user [global]` — User ka no-prefix hatao\n' +
    '• `&np server <on|off> [time]` — Poore server ke liye on/off karo *(Admin)*\n' +
    '• `&np global <on|off> [time]` — Poore bot ke liye globally on/off *(Global Admin / Owner)*\n' +
    '• `&np status [@user]` — Apna ya kisi user ka active status/time dekho'
  );
}

async function executeNoPrefixAction({ guild, member, author, action, targetUserId, durationRaw, scopeRaw, client }) {
  const act = String(action || 'list').toLowerCase().trim();
  const canManageGlobal = KIKI.isGlobalAdmin(author.id);
  const isAdmin = canManageServerNoPrefix(guild, member, author.id);

  if (act === 'list' || act === 'help') {
    return { embeds: [buildListEmbed(guild)] };
  }

  if (act === 'status' || act === 'check') {
    const uid = targetUserId || author.id;
    const access = NoPrefix.checkUserAccess(guild?.id, uid);
    if (!access.allowed) {
      return {
        embeds: [KikiEmbed.warn('⚡ No-Prefix Status', `<@${uid}> ke paas abhi koi active No-Prefix permission nahi hai.`)]
      };
    }
    const scopeNames = {
      'global-all': '🌍 Global Bot-Wide (All Servers)',
      'global-user': '👑 Global User Grant (All Servers)',
      'server-all': `🏠 Server-Wide (${guild?.name || 'This Server'})`,
      'server-user': `🛡️ Server User Grant (${guild?.name || 'This Server'})`
    };
    return {
      embeds: [
        KikiEmbed.success(
          '⚡ No-Prefix Active',
          `**User:** <@${uid}>\n` +
          `**Scope:** ${scopeNames[access.scope] || access.scope}\n` +
          `**Time Limit:** ${NoPrefix.formatExpiry(access.expiresAt)}`
        )
      ]
    };
  }

  if (act === 'global') {
    if (!canManageGlobal) {
      return { embeds: [KikiEmbed.error('Global Admin / Owner Only 👑', 'Global Bot-Wide No-Prefix sirf **Bot Owner** ya **Global Administrator** hi on/off kar sakte hain!')] };
    }
    const mode = String(scopeRaw || durationRaw || 'on').toLowerCase();
    const enable = !['off', 'disable', 'false', '0'].includes(mode);
    const durInput = ['on', 'enable', 'true', 'off', 'disable', 'false'].includes(mode) ? durationRaw : mode;
    const parsed = enable ? NoPrefix.parseDurationInput(durInput) : { ok: true, durationMs: null, label: 'Disabled' };
    if (!parsed.ok) return { embeds: [KikiEmbed.error('Invalid Duration ⏱️', parsed.error)] };

    const out = NoPrefix.setWideNoPrefix({
      scope: 'global',
      enabled: enable && !parsed.disable,
      grantedBy: author.id,
      durationMs: parsed.durationMs
    });
    CloudSync.schedulePush(client, 3000);
    return {
      embeds: [
        KikiEmbed.success(
          out.enabled ? '🌍 Global No-Prefix Enabled' : '🌍 Global No-Prefix Disabled',
          out.enabled
            ? `Ab sabhi servers me sabhi users bina prefix ke commands chala sakte hain!\n**Time Limit:** ${NoPrefix.formatExpiry(out.expiresAt)}`
            : 'Bot-wide Global No-Prefix band kar diya gaya hai.'
        )
      ]
    };
  }

  if (act === 'server') {
    if (!guild) return { embeds: [KikiEmbed.error('Server Only', 'Use this inside a server.')] };
    if (!isAdmin) {
      return { embeds: [KikiEmbed.error('Admin Required 🛡️', 'Server No-Prefix toggle karne ke liye **Administrator / Manage Server** permission zaroori hai!')] };
    }
    const mode = String(scopeRaw || durationRaw || 'on').toLowerCase();
    const enable = !['off', 'disable', 'false', '0'].includes(mode);
    const durInput = ['on', 'enable', 'true', 'off', 'disable', 'false'].includes(mode) ? durationRaw : mode;
    const parsed = enable ? NoPrefix.parseDurationInput(durInput) : { ok: true, durationMs: null, label: 'Disabled' };
    if (!parsed.ok) return { embeds: [KikiEmbed.error('Invalid Duration ⏱️', parsed.error)] };

    const out = NoPrefix.setWideNoPrefix({
      guildId: guild.id,
      scope: 'server',
      enabled: enable && !parsed.disable,
      grantedBy: author.id,
      durationMs: parsed.durationMs
    });
    CloudSync.schedulePush(client, 3000);
    return {
      embeds: [
        KikiEmbed.success(
          out.enabled ? '🏠 Server No-Prefix Enabled' : '🏠 Server No-Prefix Disabled',
          out.enabled
            ? `**${guild.name}** me sabhi members bina prefix commands use kar sakte hain!\n**Time Limit:** ${NoPrefix.formatExpiry(out.expiresAt)}`
            : `**${guild.name}** ke liye server-wide No-Prefix band kar diya gaya hai.`
        )
      ]
    };
  }

  if (act === 'add' || act === 'grant' || act === 'allow') {
    const scope = String(scopeRaw || 'server').toLowerCase() === 'global' ? 'global' : 'server';
    if (scope === 'global' && !canManageGlobal) {
      return { embeds: [KikiEmbed.error('Global Admin / Owner Only 👑', 'Global user No-Prefix sirf **Bot Owner** ya **Global Administrator** de sakte hain! Server ke liye `global` hata kar run karein.')] };
    }
    if (scope === 'server' && !isAdmin) {
      return { embeds: [KikiEmbed.error('Admin Required 🛡️', 'User ko No-Prefix permission dene ke liye **Administrator / Manage Server** permission zaroori hai!')] };
    }
    if (!targetUserId) {
      return { embeds: [KikiEmbed.warn('User Required', 'Usage: `&noprefix add @user [duration] [global]`\nExample: `&noprefix add @User 2h` ya `&noprefix add @User 7d global`')] };
    }
    const parsed = NoPrefix.parseDurationInput(durationRaw);
    if (!parsed.ok) return { embeds: [KikiEmbed.error('Invalid Duration ⏱️', parsed.error)] };
    if (parsed.disable) {
      NoPrefix.revokeUserAccess({ guildId: guild?.id, targetUserId, scope });
      CloudSync.schedulePush(client, 3000);
      return { embeds: [KikiEmbed.success('⚡ No-Prefix Removed', `<@${targetUserId}> ka No-Prefix hata diya gaya hai.`)] };
    }

    const out = NoPrefix.grantUserAccess({
      guildId: guild?.id,
      targetUserId,
      grantedBy: author.id,
      scope,
      durationMs: parsed.durationMs
    });
    CloudSync.schedulePush(client, 3000);
    return {
      embeds: [
        KikiEmbed.success(
          '⚡ No-Prefix Permission Granted',
          `**User:** <@${targetUserId}>\n` +
          `**Scope:** ${out.scope === 'global' ? '🌍 Global (All Servers)' : `🏠 Server (${guild?.name || 'This Server'})`}\n` +
          `**Time Limit:** ${NoPrefix.formatExpiry(out.expiresAt)}`
        )
      ]
    };
  }

  if (act === 'remove' || act === 'del' || act === 'delete' || act === 'rm' || act === 'revoke') {
    const scope = String(scopeRaw || 'server').toLowerCase() === 'global' ? 'global' : 'server';
    if (scope === 'global' && !canManageGlobal) {
      return { embeds: [KikiEmbed.error('Global Admin / Owner Only 👑', 'Global user No-Prefix sirf **Bot Owner** ya **Global Administrator** revoke kar sakte hain!')] };
    }
    if (scope === 'server' && !isAdmin) {
      return { embeds: [KikiEmbed.error('Admin Required 🛡️', 'User ka No-Prefix hatane ke liye **Administrator / Manage Server** permission zaroori hai!')] };
    }
    if (!targetUserId) {
      return { embeds: [KikiEmbed.warn('User Required', 'Usage: `&noprefix remove @user [global]`')] };
    }
    const removed = NoPrefix.revokeUserAccess({
      guildId: guild?.id,
      targetUserId,
      scope: canManageGlobal && scope === 'global' ? 'both' : scope
    });
    CloudSync.schedulePush(client, 3000);
    if (!removed) {
      return { embeds: [KikiEmbed.warn('Not Found', `<@${targetUserId}> ke paas is scope me koi No-Prefix entry nahi mili.`)] };
    }
    return { embeds: [KikiEmbed.success('⚡ No-Prefix Revoked', `<@${targetUserId}> ki No-Prefix permission hata di gayi hai.`)] };
  }

  if (act === 'time' || act === 'timer' || act === 'limit' || act === 'settime' || act === 'extend') {
    const scopeArg = String(scopeRaw || 'auto').toLowerCase();
    if (scopeArg === 'global-wide' || (scopeArg === 'global' && !targetUserId)) {
      if (!canManageGlobal) {
        return { embeds: [KikiEmbed.error('Global Admin / Owner Only 👑', 'Global No-Prefix time limit sirf **Bot Owner** ya **Global Administrator** set kar sakte hain!')] };
      }
      const parsed = NoPrefix.parseDurationInput(durationRaw);
      if (!parsed.ok) return { embeds: [KikiEmbed.error('Invalid Duration ⏱️', parsed.error)] };
      const out = NoPrefix.setWideNoPrefix({
        scope: 'global',
        enabled: !parsed.disable,
        grantedBy: author.id,
        durationMs: parsed.durationMs
      });
      CloudSync.schedulePush(client, 3000);
      return {
        embeds: [
          KikiEmbed.success(
            '⏱️ Global No-Prefix Time Limit Updated',
            out.enabled
              ? `Bot-Wide Global No-Prefix ab active hai!\n**Time Limit:** ${NoPrefix.formatExpiry(out.expiresAt)}`
              : 'Global No-Prefix band kar diya gaya hai.'
          )
        ]
      };
    }

    if (scopeArg === 'server-wide' || (scopeArg === 'server' && !targetUserId)) {
      if (!guild) return { embeds: [KikiEmbed.error('Server Only', 'Use this inside a server.')] };
      if (!isAdmin) {
        return { embeds: [KikiEmbed.error('Admin Required 🛡️', 'Server No-Prefix time limit set karne ke liye **Admin** permission chahiye!')] };
      }
      const parsed = NoPrefix.parseDurationInput(durationRaw);
      if (!parsed.ok) return { embeds: [KikiEmbed.error('Invalid Duration ⏱️', parsed.error)] };
      const out = NoPrefix.setWideNoPrefix({
        guildId: guild.id,
        scope: 'server',
        enabled: !parsed.disable,
        grantedBy: author.id,
        durationMs: parsed.durationMs
      });
      CloudSync.schedulePush(client, 3000);
      return {
        embeds: [
          KikiEmbed.success(
            '⏱️ Server No-Prefix Time Limit Updated',
            out.enabled
              ? `**${guild.name}** Server No-Prefix active hai!\n**Time Limit:** ${NoPrefix.formatExpiry(out.expiresAt)}`
              : `**${guild.name}** Server No-Prefix band kar diya gaya hai.`
          )
        ]
      };
    }

    if (!targetUserId) {
      return {
        embeds: [
          KikiEmbed.warn(
            'Usage: `&noprefix time`',
            '• `&noprefix time @user 2h` *(User time limit)*\n' +
            '• `&noprefix time @user 7d global` *(Bot Owner global user limit)*\n' +
            '• `&noprefix time server 1h` *(Admin server-wide limit)*\n' +
            '• `&noprefix time global 12h` *(Bot Owner global limit)*\n' +
            '• Duration me `perm` (unlimited) ya `off` (band) bhi likh sakte ho.'
          )
        ]
      };
    }

    const reqScope = scopeArg === 'global' ? 'global' : (scopeArg === 'server' ? 'server' : 'auto');
    if (reqScope === 'global' && !canManageGlobal) {
      return { embeds: [KikiEmbed.error('Global Admin / Owner Only 👑', 'Global user time limit sirf **Bot Owner** ya **Global Administrator** set kar sakte hain!')] };
    }
    if (!isAdmin) {
      return { embeds: [KikiEmbed.error('Admin Required 🛡️', 'Time limit set karne ke liye **Administrator / Manage Server** permission zaroori hai!')] };
    }

    const parsed = NoPrefix.parseDurationInput(durationRaw);
    if (!parsed.ok) return { embeds: [KikiEmbed.error('Invalid Duration ⏱️', parsed.error)] };

    const out = NoPrefix.setUserTimeLimit({
      guildId: guild?.id,
      targetUserId,
      grantedBy: author.id,
      scope: canManageGlobal ? reqScope : 'server',
      durationMs: parsed.durationMs
    });
    CloudSync.schedulePush(client, 3000);
    return {
      embeds: [
        KikiEmbed.success(
          out.removed ? '⚡ No-Prefix Expired / Removed' : '⏱️ No-Prefix Time Limit Set',
          out.removed
            ? `<@${targetUserId}> ka No-Prefix band kar diya gaya hai.`
            : `**User:** <@${targetUserId}>\n**Scope:** ${out.scope === 'global' ? '🌍 Global (All Servers)' : `🏠 Server (${guild?.name || 'Server'})`}\n**Time Limit:** ${NoPrefix.formatExpiry(out.expiresAt)}`
        )
      ]
    };
  }

  return { embeds: [buildListEmbed(guild)] };
}

function parsePrefixArgs(message, args) {
  const rawAction = (args[0] || 'list').toLowerCase();
  const rest = args.slice(1);

  let targetUserId = null;
  let scope = null;
  let duration = null;
  let toggleMode = null;

  for (const tok of rest) {
    const low = tok.toLowerCase();
    const uid = extractUserId(tok);
    if (uid && !targetUserId) {
      targetUserId = uid;
      continue;
    }
    if (low === 'global' || low === 'server') {
      if (!scope) scope = low;
      continue;
    }
    if (['on', 'off', 'enable', 'disable', 'true', 'false'].includes(low) && !toggleMode && (rawAction === 'global' || rawAction === 'server')) {
      toggleMode = low;
      continue;
    }
    if (!duration) {
      duration = tok;
    }
  }

  if (!targetUserId && message.mentions?.users?.first?.()) {
    targetUserId = message.mentions.users.first().id;
  }

  // Handle `&noprefix time server 2h` / `&noprefix time global 1d`
  if ((rawAction === 'time' || rawAction === 'timer' || rawAction === 'limit' || rawAction === 'settime') && !targetUserId && (scope === 'server' || scope === 'global')) {
    scope = scope === 'global' ? 'global-wide' : 'server-wide';
  }
  if ((rawAction === 'global' || rawAction === 'server') && toggleMode) {
    scope = toggleMode;
  }

  return { action: rawAction, targetUserId, durationRaw: duration, scopeRaw: scope };
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('noprefix')
    .setDescription('⚡ Manage global & server No-Prefix permissions and time limits')
    .addStringOption(o => o.setName('action').setDescription('Action: add, remove, time, global, server, status, list').setRequired(false))
    .addUserOption(o => o.setName('user').setDescription('Target member for user permission or time limit').setRequired(false))
    .addStringOption(o => o.setName('duration').setDescription('Time limit (e.g. 10m, 2h, 1d, 7d, perm, off)').setRequired(false))
    .addStringOption(o => o.setName('scope').setDescription('Scope: server (this server) or global (Bot Owner only) / on|off').setRequired(false)),

  category: 'admin',

  async execute(interaction, client) {
    const parsed = {
      guild: interaction.guild,
      member: interaction.member,
      author: interaction.user,
      action: interaction.options.getString('action') || 'list',
      targetUserId: interaction.options.getUser('user')?.id || null,
      durationRaw: interaction.options.getString('duration') || null,
      scopeRaw: interaction.options.getString('scope') || null,
      client
    };
    const out = await executeNoPrefixAction(parsed);
    await interaction.reply(out);
  },

  name: 'noprefix',
  aliases: ['np', 'npx', 'npaccess'],
  async run(message, args, client) {
    const parsed = parsePrefixArgs(message, args);
    const out = await executeNoPrefixAction({
      guild: message.guild,
      member: message.member,
      author: message.author,
      ...parsed,
      client
    });
    return message.reply(out);
  }
};
