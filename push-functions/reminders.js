'use strict';

const { createHash } = require('node:crypto');
const { isScheduled } = require('./schedule');

const RETRY_MINUTES = 5;
const MINUTE = 60_000;
const hosts = ['push.apple.com', 'fcm.googleapis.com', 'updates.push.services.mozilla.com', 'notify.windows.com'];

function validSubscription(subscription) {
  if (!subscription || !subscription.keys ||
      !/^[\w-]{87}$/.test(subscription.keys.p256dh) || !/^[\w-]{22}$/.test(subscription.keys.auth)) return false;
  try {
    const url = new URL(subscription.endpoint);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      hosts.some(host => url.hostname === host || url.hostname.endsWith('.' + host));
  } catch {
    return false;
  }
}

function dueReminders(state, device, scheduledTime, alertsStart = 0) {
  const reminders = new Map();
  if (!Array.isArray(state.items)) return [];
  let format;
  try {
    format = new Intl.DateTimeFormat('en-GB', {
      timeZone: device.timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
  } catch {
    return [];
  }

  const started = device.startedAt?.toMillis() ?? Infinity;
  const last = Math.floor(scheduledTime / MINUTE) * MINUTE;
  for (let time = last; time > last - RETRY_MINUTES * MINUTE; time -= MINUTE) {
    if (time + MINUTE <= started || time < alertsStart) break;
    const parts = Object.fromEntries(format.formatToParts(time).map(part => [part.type, part.value]));
    const date = `${parts.year}-${parts.month}-${parts.day}`;
    const minute = `${parts.hour}:${parts.minute}`;
    for (const item of state.items) {
      if (!item || typeof item.id !== 'string' || typeof item.title !== 'string' ||
          item.remindAt !== minute || !isScheduled(item, date) ||
          Object.hasOwn(state.done?.[date] || {}, item.id)) continue;
      const tag = createHash('sha256').update(JSON.stringify([date, minute, item.id])).digest('hex').slice(0, 32);
      reminders.set(tag, { tag, title: item.title.slice(0, 80) });
    }
  }
  return [...reminders.values()];
}

module.exports = { dueReminders, validSubscription };
