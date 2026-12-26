// Stock channel posting: channels.json config, /api/channels routes, posting
// cycle, and the shared clock scheduler (Node-only).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  DEFAULT_SCHEDULE,
  DEFAULT_TEMPLATE,
  buildProductPost,
  channelTitle,
  dueChannelSlot,
  formatChannelDate,
  inStockProducts,
  normaliseChannelSchedule,
} from './channelPosting.js';
import { checkTelegramChannel, sendTelegramProduct } from './telegramClient.js';
import { createWhatsAppWorker } from './whatsappWorker.js';
import { PDF_CLIP_MAX, cleanShareTmp, isPdfBytes, sanitizePdfName } from './pdfClipboard.js';

// PC WhatsApp share PDFs wait here until the linked session sends them.
const SHARE_TMP = path.join(os.tmpdir(), 'v-bill-share');

const defaultChannels = () => ({
  version: 1,
  title: '',
  template: DEFAULT_TEMPLATE,
  telegramToken: '',
  telegramChannelId: '',
  telegramEnabled: false,
  whatsappEnabled: false,
  whatsappRiskAccepted: false,
  whatsappTarget: null,
  whatsappTargets: [],
  whatsappLinked: false,
  schedule: { ...DEFAULT_SCHEDULE, dailyTimes: [...DEFAULT_SCHEDULE.dailyTimes] },
  lastSlotAt: '',
  status: {
    running: false,
    trigger: null,
    startedAt: '',
    finishedAt: '',
    total: 0,
    processed: 0,
    sent: { telegram: 0, whatsapp: 0 },
    failed: { telegram: 0, whatsapp: 0 },
    skipped: [],
    skippedEmpty: false,
    lastError: '',
    skippedOfflineAt: '',
  },
});

const publicConfig = (config) => {
  const { telegramToken, ...rest } = config;
  return { ...rest, telegramTokenSet: !!telegramToken };
};

const hasTelegramDestination = (config) =>
  !!(config.telegramEnabled && config.telegramToken && config.telegramChannelId);
const hasWhatsAppDestination = (config) =>
  !!(config.whatsappEnabled && config.whatsappTarget?.id && config.whatsappLinked);
const hasDestination = (config) =>
  hasTelegramDestination(config) || hasWhatsAppDestination(config);

const gapMs = () => {
  const override = Number(process.env.VBILL_CHANNEL_GAP_MS);
  if (Number.isInteger(override) && override > 0) return override;
  return 3000 + Math.floor(Math.random() * 3001);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const runtimes = new WeakMap();

function createRuntime(ctx) {
  const channelsFile = `${ctx.APP_HOME}/channels.json`;
  const worker = createWhatsAppWorker({ appHome: ctx.APP_HOME });
  let cyclePromise = null;

  const loadConfig = () => {
    const base = defaultChannels();
    const raw = ctx.readJSON(channelsFile, null);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
    const status = raw.status && typeof raw.status === 'object' ? raw.status : {};
    const schedule = raw.schedule && typeof raw.schedule === 'object' ? raw.schedule : {};
    return {
      ...base,
      ...raw,
      template:
        typeof raw.template === 'string' && raw.template.trim()
          ? raw.template
          : DEFAULT_TEMPLATE,
      whatsappTargets: Array.isArray(raw.whatsappTargets) ? raw.whatsappTargets : [],
      whatsappTarget:
        raw.whatsappTarget && typeof raw.whatsappTarget === 'object' && raw.whatsappTarget.id
          ? { id: String(raw.whatsappTarget.id), name: String(raw.whatsappTarget.name || '') }
          : null,
      schedule: {
        ...base.schedule,
        ...schedule,
        dailyTimes: Array.isArray(schedule.dailyTimes)
          ? schedule.dailyTimes
          : base.schedule.dailyTimes,
      },
      status: {
        ...base.status,
        ...status,
        sent: { ...base.status.sent, ...(status.sent || {}) },
        failed: { ...base.status.failed, ...(status.failed || {}) },
        skipped: Array.isArray(status.skipped) ? status.skipped : [],
      },
    };
  };

  const saveConfig = (config) => ctx.writeJSON(channelsFile, config);

  const persistStatus = (status) => {
    const fresh = loadConfig();
    fresh.status = status;
    saveConfig(fresh);
  };

  const stale = loadConfig();
  if (stale.status?.running) {
    stale.status = { ...stale.status, running: false };
    saveConfig(stale);
  }

  const runCycle = async (trigger) => {
    const config = loadConfig();
    const products = inStockProducts(ctx.readAllFromDir('products'));
    const selected = trigger === 'test' ? products.slice(0, 1) : products;
    const profile = ctx.readJSON(ctx.PROFILE_PATH, {}) || {};
    const title = channelTitle(config.title, profile.businessName);
    const date = formatChannelDate(new Date());
    const telegramOn = hasTelegramDestination(config);
    const whatsappOn = hasWhatsAppDestination(config);
    const status = {
      running: true,
      trigger,
      startedAt: new Date().toISOString(),
      finishedAt: '',
      total: selected.length,
      processed: 0,
      sent: { telegram: 0, whatsapp: 0 },
      failed: { telegram: 0, whatsapp: 0 },
      skipped: [],
      skippedEmpty: selected.length === 0,
      lastError: '',
    };
    persistStatus(status);
    try {
      for (let i = 0; i < selected.length; i += 1) {
        const product = selected[i];
        const imagePath = ctx.imagePathFor ? ctx.imagePathFor(product) : null;
        const post = buildProductPost(product, {
          title,
          date,
          template: config.template,
          hasImage: !!imagePath,
        });
        if (post.skipped) {
          status.skipped.push(product.name || product.id || '');
          ctx.logFatal(
            new Error(
              `Skipped product "${product.name}": message is longer than 4096 characters`,
            ),
            'channels',
          );
        } else {
          if (telegramOn) {
            try {
              await sendTelegramProduct({
                token: config.telegramToken,
                chatId: config.telegramChannelId,
                post,
                imagePath,
              });
              status.sent.telegram += 1;
            } catch (err) {
              status.failed.telegram += 1;
              status.lastError = err?.message || String(err);
            }
          }
          if (whatsappOn) {
            try {
              await worker.sendProduct({
                targetId: config.whatsappTarget.id,
                post,
                imagePath,
              });
              status.sent.whatsapp += 1;
            } catch (err) {
              status.failed.whatsapp += 1;
              status.lastError = err?.message || String(err);
            }
          }
        }
        status.processed += 1;
        persistStatus(status);
        if (i < selected.length - 1) await sleep(gapMs());
      }
    } finally {
      status.running = false;
      status.finishedAt = new Date().toISOString();
      persistStatus(status);
    }
  };

  const startCycle = (trigger) => {
    if (cyclePromise) return cyclePromise;
    cyclePromise = runCycle(trigger)
      .catch((err) => {
        try {
          ctx.logFatal(err, 'channels');
        } catch {
          /* ignore */
        }
      })
      .finally(() => {
        cyclePromise = null;
      });
    return cyclePromise;
  };

  const syncLinked = () => {
    const config = loadConfig();
    const state = worker.getState();
    if (state.linkState === 'done' && !config.whatsappLinked) {
      config.whatsappLinked = true;
      config.whatsappTargets = state.targets;
      saveConfig(config);
    }
    return config;
  };

  return {
    ctx,
    worker,
    loadConfig,
    saveConfig,
    startCycle,
    isRunning: () => !!cyclePromise,
    syncLinked,
  };
}

function getRuntime(ctx) {
  let runtime = runtimes.get(ctx);
  if (!runtime) {
    runtime = createRuntime(ctx);
    runtimes.set(ctx, runtime);
  }
  return runtime;
}

export function installChannelPosting(app, ctx) {
  const runtime = getRuntime(ctx);
  const fail = (res, err) => res.status(500).json({ error: err?.message || 'Server error' });

  app.get('/api/channels', (req, res) => {
    try {
      const config = runtime.syncLinked();
      res.json({
        config: publicConfig(config),
        status: config.status,
        whatsapp: runtime.worker.getState(),
      });
    } catch (err) {
      fail(res, err);
    }
  });

  app.post('/api/channels', (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const next = runtime.loadConfig();
      if ('title' in body) next.title = String(body.title ?? '');
      if ('template' in body) {
        next.template = String(body.template ?? '').trim()
          ? String(body.template)
          : DEFAULT_TEMPLATE;
      }
      if ('telegramChannelId' in body) {
        next.telegramChannelId = String(body.telegramChannelId ?? '').trim();
      }
      if (body.clearTelegramToken) next.telegramToken = '';
      else if (typeof body.telegramToken === 'string' && body.telegramToken.trim()) {
        next.telegramToken = body.telegramToken.trim();
      }
      if ('telegramEnabled' in body) next.telegramEnabled = !!body.telegramEnabled;
      if ('whatsappEnabled' in body) next.whatsappEnabled = !!body.whatsappEnabled;
      if ('whatsappRiskAccepted' in body) {
        next.whatsappRiskAccepted = !!body.whatsappRiskAccepted;
      }
      if ('whatsappTarget' in body) {
        const target = body.whatsappTarget;
        if (target && typeof target === 'object' && target.id) {
          const known = next.whatsappTargets.find((x) => x.id === String(target.id));
          next.whatsappTarget = {
            id: String(target.id),
            name: String(target.name ?? known?.name ?? ''),
          };
        } else if (typeof target === 'string' && target) {
          const known = next.whatsappTargets.find((x) => x.id === target);
          next.whatsappTarget = { id: target, name: String(known?.name || '') };
        } else {
          next.whatsappTarget = null;
        }
      }
      if (body.schedule !== undefined) {
        const result = normaliseChannelSchedule(body.schedule);
        if (result.error) return res.status(400).json({ error: result.error });
        next.schedule = result.schedule;
      }
      runtime.saveConfig(next);
      res.json(publicConfig(next));
    } catch (err) {
      fail(res, err);
    }
  });

  app.post('/api/channels/telegram/check', async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const config = runtime.loadConfig();
      const token =
        typeof body.token === 'string' && body.token.trim()
          ? body.token.trim()
          : config.telegramToken;
      const chatId = String(body.chatId ?? config.telegramChannelId ?? '').trim();
      if (!token) {
        return res.status(400).json({ ok: false, error: 'Telegram bot token is missing' });
      }
      if (!chatId) {
        return res.status(400).json({ ok: false, error: 'Telegram channel is missing' });
      }
      try {
        const out = await checkTelegramChannel({ token, chatId });
        res.json({ ok: true, title: out.title, username: out.username });
      } catch (err) {
        const msg = err?.message || 'Telegram check failed';
        const badRequest =
          /^That chat is not a Telegram channel|^Bad Request|^Unauthorized|^Forbidden|^Not Found|chat not found|not enough rights/i.test(
            msg,
          );
        res.status(badRequest ? 400 : 502).json({ ok: false, error: msg });
      }
    } catch (err) {
      res.status(500).json({ ok: false, error: err?.message || 'Server error' });
    }
  });

  app.post('/api/channels/whatsapp/link', (req, res) => {
    try {
      const config = runtime.loadConfig();
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (!config.whatsappRiskAccepted && !body.riskAccepted) {
        return res.status(400).json({ error: 'Tick the acknowledgement first' });
      }
      if (body.riskAccepted && !config.whatsappRiskAccepted) {
        config.whatsappRiskAccepted = true;
        runtime.saveConfig(config);
      }
      const state = runtime.worker.startLink();
      res.status(202).json({ state });
    } catch (err) {
      fail(res, err);
    }
  });

  app.post('/api/channels/whatsapp/unlink', async (req, res) => {
    try {
      await runtime.worker.unlink();
      const config = runtime.loadConfig();
      config.whatsappTarget = null;
      config.whatsappTargets = [];
      config.whatsappLinked = false;
      runtime.saveConfig(config);
      res.json(publicConfig(config));
    } catch (err) {
      fail(res, err);
    }
  });

  app.post(
    '/api/channels/whatsapp/pdf',
    express.raw({ type: 'application/pdf', limit: PDF_CLIP_MAX }),
    (req, res) => {
      try {
        if (!isPdfBytes(req.body)) {
          return res.status(400).json({ ok: false, error: 'not-a-pdf' });
        }
        fs.mkdirSync(SHARE_TMP, { recursive: true });
        cleanShareTmp(SHARE_TMP);
        const fileName = sanitizePdfName(String(req.query.name || ''));
        fs.writeFileSync(path.join(SHARE_TMP, fileName), req.body);
        res.json({ ok: true, fileName });
      } catch (err) {
        fail(res, err);
      }
    },
  );

  app.post('/api/channels/whatsapp/send', async (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const digits = String(body.phone || '').replace(/\D/g, '');
      if (!digits) return res.status(400).json({ error: 'no phone' });
      let pdfPath = null;
      if (body.fileName) {
        pdfPath = path.join(SHARE_TMP, sanitizePdfName(String(body.fileName)));
        if (!fs.existsSync(pdfPath)) return res.status(400).json({ error: 'no pdf' });
      }
      await runtime.worker.sendDirect({
        chatId: `${digits}@c.us`,
        text: String(body.caption || ''),
        pdfPath,
      });
      res.json({ ok: true });
    } catch (err) {
      const msg = err?.message || 'Server error';
      if (/not linked/i.test(msg)) return res.status(409).json({ error: msg });
      fail(res, err);
    }
  });

  app.post('/api/channels/test', (req, res) => {
    try {
      const config = runtime.loadConfig();
      if (!hasDestination(config)) {
        return res.status(400).json({ error: 'No destination configured' });
      }
      if (!inStockProducts(ctx.readAllFromDir('products')).length) {
        return res.status(400).json({ error: 'Nothing in stock to post' });
      }
      if (runtime.isRunning()) {
        return res.status(409).json({ error: 'A post cycle is already running' });
      }
      void runtime.startCycle('test');
      res.status(202).json({ started: true });
    } catch (err) {
      fail(res, err);
    }
  });

  app.get('/api/channels/status', (req, res) => {
    try {
      const config = runtime.syncLinked();
      res.json({ status: config.status, whatsapp: runtime.worker.getState() });
    } catch (err) {
      fail(res, err);
    }
  });
}

export function startChannelScheduler(ctx, { intervalMs = 30000, now = () => Date.now() } = {}) {
  const runtime = getRuntime(ctx);
  const startedAtMs = Number(now());
  let busy = false;

  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      if (runtime.isRunning()) return;
      const config = runtime.loadConfig();
      if (config.schedule?.mode === 'off') return;
      if (config.status?.running) return;
      const slot = dueChannelSlot({
        schedule: config.schedule,
        lastSlotAt: config.lastSlotAt,
        startedAt: startedAtMs,
        now: now(),
      });
      if (!slot) return;
      const fresh = runtime.loadConfig();
      fresh.lastSlotAt = slot;
      runtime.saveConfig(fresh);
      if (ctx.offlineMode()) {
        fresh.status = {
          ...fresh.status,
          lastError: 'Skipped scheduled post: Offline mode is on',
          skippedOfflineAt: slot,
        };
        runtime.saveConfig(fresh);
        return;
      }
      await runtime.startCycle('schedule');
    } catch (err) {
      try {
        ctx.logFatal(err, 'channels');
      } catch {
        /* ignore */
      }
    } finally {
      busy = false;
    }
  };

  let firstTimer = null;
  let repeatTimer = null;
  if (intervalMs > 0) {
    firstTimer = setTimeout(() => {
      void tick();
      repeatTimer = setInterval(() => {
        void tick();
      }, intervalMs);
      repeatTimer.unref?.();
    }, 5000);
    firstTimer.unref?.();
  }

  return {
    tick,
    stop() {
      if (firstTimer) clearTimeout(firstTimer);
      if (repeatTimer) clearInterval(repeatTimer);
      firstTimer = null;
      repeatTimer = null;
    },
  };
}
