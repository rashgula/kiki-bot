// KIKI Bot - Ready Event
const { ActivityType, REST, Routes, PermissionsBitField } = require('discord.js');
const chalk = require('chalk');
const KIKI = require('../utils/kiki.js');
const DashboardApi = require('../utils/dashboardApi.js');
const config = require('../config.js');

module.exports = {
  name: 'ready',
  once: true,
  async execute(client) {
    // Set KIKI aesthetic presence
    client.user.setPresence({
      activities: [{
        name: `✦ &help • kiki-bot-dashboard.pages.dev`,
        type: ActivityType.Watching,
      }],
      status: 'dnd',
    });

    // ── Configure Application Install Settings & Bio (Dashboard Link) ──
    try {
      const bioRes = await DashboardApi.syncBotProfileBio(client);
      if (bioRes?.updated) {
        console.log(chalk.cyan(`  🌐 [APPLICATION BIO] Synced Dashboard link (${bioRes.dashboardUrl || 'fallback &dashboard'})`));
      } else if (bioRes?.error) {
        console.log(chalk.gray(`  ℹ️ [APPLICATION PROFILE] Install settings note: ${bioRes.error}`));
      }
    } catch (e) {
      console.log(chalk.gray(`  ℹ️ [APPLICATION PROFILE] ${e.message}`));
    }

    // Print KIKI banner
    console.log('\n');
    console.log(chalk.magenta.bold(config.BANNER));
    console.log(chalk.magenta('═'.repeat(55)));
    console.log(chalk.bold.white(`  BOT NAME   : `) + chalk.magenta.bold(client.user.tag));
    console.log(chalk.bold.white(`  BOT ID     : `) + chalk.gray(client.user.id));
    console.log(chalk.bold.white(`  SERVERS    : `) + chalk.magenta(client.guilds.cache.size));
    console.log(chalk.bold.white(`  COMMANDS   : `) + chalk.magenta.bold(`${client.totalCommands || 1114}+ (Catalog Loaded)`));
    console.log(chalk.bold.white(`  PREFIX     : `) + chalk.magenta(config.PREFIX));
    console.log(chalk.bold.white(`  VERSION    : `) + chalk.magenta(`v${config.BOT_VERSION}`));
    console.log(chalk.magenta('═'.repeat(55)));
    console.log(chalk.italic.magenta(`\n  ${KIKI.randomQuote()}\n`));
    console.log(chalk.bold.green('  ✅ KIKI is ONLINE and ready to serve!\n'));

    // ── 0. Restore Cloud State Snapshot before tickers & managers start ──
    try {
      const CloudSync = require('../utils/cloudSync.js');
      await CloudSync.restoreFromDiscord(client);
      if (!client._cloudSyncInterval) {
        client._cloudSyncInterval = setInterval(() => {
          CloudSync.pushToDiscord(client).catch(() => {});
        }, 4 * 60 * 1000);
        if (typeof client._cloudSyncInterval.unref === 'function') client._cloudSyncInterval.unref();
      }
    } catch (e) {
      console.error(chalk.red('[CLOUD SYNC RESTORE ERROR]'), e.message);
    }

    // ── 1. Start Voice XP Ticker IMMEDIATELY on boot ────────────
    try {
      require('../utils/leveling.js').initVoiceTicker(client);
    } catch (e) {
      console.error(chalk.red('[LEVELING INIT ERROR]'), e.message);
    }

    // ── 2. Start Deaf AFK Mover Ticker ──────────────────────────
    try {
      require('../utils/deafMover.js').init(client);
    } catch (e) {
      console.error(chalk.red('[DEAF MOVER INIT ERROR]'), e.message);
    }

    // ── 3. Start Voice Master Temporary Channels Engine ─────────
    try {
      require('../utils/voiceMaster.js').init(client);
    } catch (e) {
      console.error(chalk.red('[VOICE MASTER INIT ERROR]'), e.message);
    }

    // ── 3B. Auto-Join Locked 24/7 Music Voice Channels ───────────
    try {
      await require('../utils/musicEngine.js').init247(client);
    } catch (e) {
      console.error(chalk.red('[MUSIC 24/7 INIT ERROR]'), e.message);
    }

    // ── 4. Initialize Invite Tracker Engine ──────────────────────
    try {
      await require('../utils/inviteTracker.js').init(client);
    } catch (e) {
      console.error(chalk.red('[INVITE TRACKER INIT ERROR]'), e.message);
    }

    // ── 5. Run Auto-Boot Restorer & Self-Healing Engine ──────────
    try {
      const bootRestorer = require('../utils/bootRestorer.js');
      await bootRestorer.restoreAndVerify(client);
    } catch (e) {
      console.error(chalk.red('[BOOT RESTORER ERROR]'), e.message);
    }

    // ── 5. Run Command Auto-Execution Engine (Replay all saved commands) ──
    try {
      const CommandAutoExec = require('../utils/commandAutoExec.js');
      await CommandAutoExec.replayOnStartup(client);
    } catch (e) {
      console.error(chalk.red('[COMMAND AUTO-EXEC ERROR]'), e.message);
    }

    // ── 4. Non-blocking background slash command registration ────
    (async () => {
      try {
        const slashCmds = [];
        for (const [, cmd] of client.commands) {
          if (slashCmds.length >= 100) break;
          if (cmd.data) slashCmds.push(cmd.data.toJSON());
        }
        if (slashCmds.length > 0) {
          for (const [, guild] of client.guilds.cache) {
            await guild.commands.set(slashCmds).catch(() => {});
          }
        }
      } catch (e) {}
    })();
  }
};
