'use strict';

const { createHmac, randomBytes } = require('node:crypto');

function settings(value = process.env.PLANNER_SOLAPI) {
  try {
    const config = typeof value === 'string' ? JSON.parse(value) : value;
    if (config && /^[a-z0-9_-]+$/i.test(config.apiKey || '') &&
        typeof config.apiSecret === 'string' && config.apiSecret && /^[a-z0-9_-]+$/i.test(config.pfId || '')) return config;
  } catch {}
  return null;
}

async function sendAlimtalk(config, to, templateId, variables, fetcher = fetch) {
  const date = new Date().toISOString();
  const salt = randomBytes(16).toString('hex');
  const signature = createHmac('sha256', config.apiSecret).update(date + salt).digest('hex');
  const response = await fetcher('https://api.solapi.com/messages/v4/send-many/detail', {
    method: 'POST',
    headers: {
      Authorization: `HMAC-SHA256 apiKey=${config.apiKey}, date=${date}, salt=${salt}, signature=${signature}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ showMessageList: true, messages: [{
      to, type: 'ATA', kakaoOptions: { pfId: config.pfId, templateId, disableSms: true, variables }
    }] }),
    signal: AbortSignal.timeout(8000)
  });
  const result = await response.json();
  const accepted = result.messageList?.[0];
  if (!response.ok || result.failedMessageList?.length || !accepted?.messageId ||
      (accepted.statusCode && String(accepted.statusCode) !== '2000')) {
    throw new Error('Alimtalk request was not accepted');
  }
  return accepted.messageId;
}

module.exports = { settings, sendAlimtalk };
